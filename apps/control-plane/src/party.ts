import { randomUUID } from 'node:crypto';
import {
    playbackCommandSchema,
    type PlaybackCommand,
    type PlaybackEvent,
} from '../../../packages/playback-protocol/src/index.js';
import {
    chooseInsertionIndex,
    chooseNextIndex,
    normalizeSinger,
    playOrder,
    type Placement,
    type SchedulerState,
    type SchedulingItem,
} from './auto-kj.js';
import { songSeconds } from './song-duration.js';

/** The player polls about every second; silence this long means it is gone. */
const PLAYER_SILENCE_MS = 10_000;
/** A song still loading after this long needs somebody to look at the TV. */
const LOADING_TIMEOUT_MS = 30_000;
/** How long a song that cannot play stays up before the next one starts. */
const FAILED_SONG_DELAY_MS = 5_000;
/** Stop skipping after this many failures in a row: YouTube is then refusing
 * everything, and skipping on would burn through the whole queue. */
const MAX_FAILED_SONGS_IN_A_ROW = 3;
/** How often to look for the internet connection while a song is not playing. */
const ONLINE_CHECK_MS = 2_000;
/** Errors about the player itself, which the next song would hit as well. */
const PLAYER_ERROR_CODES = new Set(['AUTOPLAY', 'COMMAND_FAILED']);
const MAX_HISTORY = 100;
const MAX_ACCEPTED_EVENTS = 512;

export type QueueItem = {
    itemId: string;
    videoId: string;
    title?: string;
    channel?: string;
    duration?: string;
    thumbnail?: string;
    requestedBy?: string;
    pitchSemitones: number;
};

/** A song in the party plus the scheduling metadata that lives and dies with it. */
type Entry = SchedulingItem & { song: QueueItem };
type InterruptReason = 'skipped' | 'replaced' | 'failed';
type CompletionReason = 'ended' | InterruptReason;
type PlayedSong = QueueItem & { completedAt: number; reason: CompletionReason };
type CommandOf<Type extends PlaybackCommand['type']> = Extract<PlaybackCommand, { type: Type }>;

export type PartyOptions = {
    roomId: string;
    autoKjEnabled?: boolean;
    now?: () => number;
    /** Tells an internet outage from a broken song; without it the connection is assumed to work. */
    checkOnline?: () => Promise<boolean>;
};

/** An action that does not fit the current state of the party. */
export class PartyError extends Error {
    constructor(
        readonly reason: 'not-found' | 'conflict',
        message: string,
    ) {
        super(message);
    }
}

const serialize = ({ song, placement }: Entry) => ({ ...song, placement });

/** The songs, singers and playback of one party. Knows nothing about HTTP or
 * files, and has no timers: call `tick` often to let time-based changes happen. */
export class Party {
    private readonly roomId: string;
    private readonly now: () => number;
    private readonly checkOnline?: () => Promise<boolean>;

    private current: Entry | null = null;
    private readonly queue: Entry[] = [];
    private readonly history: PlayedSong[] = [];

    // Auto-KJ scheduling state (see AUTO-KJ-PLAN.md). Ephemeral with the queue.
    autoKjEnabled: boolean;
    private readonly singers: SchedulerState = { lastTurnBySinger: new Map() };
    private arrivals = 0;
    private turns = 0;

    private readonly instanceId = randomUUID();
    private readonly commands: Array<{ sequence: number; command: PlaybackCommand }> = [];
    private sequence = 0;
    private activeCommand: CommandOf<'play'> | null = null;

    private readonly playback: {
        state: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
        error: string | null;
        lastSeen: number | null;
        volume: number;
    } = { state: 'idle', error: null, lastSeen: null, volume: 0.75 };
    private desiredPaused = false;
    /** Last reported position in the current song; `at` is null while it is not moving. */
    private progress: { seconds: number; at: number | null } = { seconds: 0, at: null };
    private loadingDeadline: number | null = null;
    private lastEventSequence = 0;
    private readonly acceptedEvents = new Set<string>();

    private failedSong: { commandId: string; skipAt: number } | null = null;
    private failedSongsInARow = 0;
    private offline = false;
    /** The failed song's command, once the connection was seen working after the failure. */
    private onlineFor: string | null = null;
    private onlineCheckRunning = false;
    private nextOnlineCheckAt = 0;

    constructor(options: PartyOptions) {
        this.roomId = options.roomId;
        this.now = options.now ?? Date.now;
        this.checkOnline = options.checkOnline;
        this.autoKjEnabled = options.autoKjEnabled ?? true;
    }

    // Songs

    /** Adds a song where Auto-KJ wants it; null if it is already here. */
    add(song: QueueItem) {
        if (this.has(song.itemId)) return null;
        const entry = this.enter(song, this.autoKjEnabled ? 'auto' : 'off');
        const playing = !this.current;
        let position = 0;
        if (playing) {
            this.start(entry);
        } else {
            position = this.autoKjEnabled
                ? chooseInsertionIndex(entry, this.queue, this.singers, this.currentSinger())
                : this.queue.length;
            this.queue.splice(position, 0, entry);
        }
        return { item: serialize(entry), position, placement: entry.placement, playing };
    }

    /** Puts a song at the front of the queue; false if it is already here. */
    playNext(song: QueueItem): boolean {
        if (this.has(song.itemId)) return false;
        const entry = this.enter(song, 'manual');
        if (this.current) this.queue.unshift(entry);
        else this.start(entry);
        return true;
    }

    /** Replaces the current song with a new one; false if it is already here. */
    playNow(song: QueueItem): boolean {
        if (this.has(song.itemId)) return false;
        this.interrupt('replaced');
        this.start(this.enter(song, 'manual'));
        return true;
    }

    /** Replaces the current song with one from the queue. */
    playQueued(itemId: string): void {
        if (this.isCurrent(itemId)) throw new PartyError('conflict', 'item is already playing');
        const [entry] = this.queue.splice(this.indexInQueue(itemId), 1);
        this.interrupt('replaced');
        this.start(entry);
    }

    remove(itemId: string): void {
        if (this.isCurrent(itemId)) {
            throw new PartyError(
                'conflict',
                'cannot remove the currently playing item; skip instead',
            );
        }
        this.queue.splice(this.indexInQueue(itemId), 1);
    }

    move(itemId: string, position: number): void {
        if (this.isCurrent(itemId)) {
            throw new PartyError('conflict', 'cannot move the currently playing item');
        }
        const [entry] = this.queue.splice(this.indexInQueue(itemId), 1);
        const target = Math.max(0, Math.min(this.queue.length, Math.trunc(position)));
        this.queue.splice(target, 0, entry);
        entry.placement = 'manual';
    }

    clear(): void {
        this.queue.length = 0;
    }

    /** Skips the current song, or only `expectedItemId` so that two phones cannot skip twice. */
    skip(expectedItemId?: string): void {
        if (expectedItemId !== undefined && !this.isCurrent(expectedItemId)) {
            throw new PartyError('conflict', 'current item changed');
        }
        this.skipCurrent('skipped');
    }

    setPitch(itemId: string, pitchSemitones: number): void {
        const isCurrent = this.isCurrent(itemId);
        const entry = isCurrent
            ? this.current
            : this.queue.find((queued) => queued.itemId === itemId);
        if (!entry) throw new PartyError('not-found', 'item not found');
        entry.song.pitchSemitones = pitchSemitones;
        if (isCurrent && this.activeCommand) {
            // Also changes the logged play command, so a restarted player gets the new pitch.
            this.activeCommand.pitchSemitones = pitchSemitones;
            const playCommandId = this.activeCommand.commandId;
            this.issue('setPitch', { pitchSemitones, playCommandId, itemId });
        }
    }

    // Player controls

    pause(): void {
        this.issue('pause');
        this.desiredPaused = true;
    }

    resume(): void {
        this.issue('resume');
        this.desiredPaused = false;
    }

    /** Throws if the volume is not between 0 and 1. */
    setVolume(volume: number): void {
        this.playback.volume = this.issue('setVolume', { volume }).volume;
    }

    fullscreen(): void {
        this.issue('fullscreen');
    }

    // Reading the party

    songs() {
        return {
            current: this.current && serialize(this.current),
            queue: this.queue.map(serialize),
            history: [...this.history],
        };
    }

    snapshot() {
        const { current, queue, history } = this.songs();
        const { lastSeen } = this.playback;
        return {
            roomId: this.roomId,
            instanceId: this.instanceId,
            current,
            queue,
            upcoming: this.upcoming(),
            history,
            sequence: this.sequence,
            playback: {
                ...this.playback,
                // Decided here because phone clocks can be far off from this one.
                connected: lastSeen !== null && this.now() - lastSeen <= PLAYER_SILENCE_MS,
                skipping: this.isSkippingFailedSong() && !this.offline,
                offline: this.offline,
            },
            activeCommand: this.activeCommand,
            desiredPaused: this.desiredPaused,
            autoKj: { enabled: this.autoKjEnabled },
        };
    }

    // The player

    /** The player's poll for the first command after `sequence`, which also shows it is alive. */
    pollCommand(sequence: number) {
        this.playback.lastSeen = this.now();
        const next = this.commands.find((entry) => entry.sequence > sequence);
        return {
            ...(next ?? { command: null, sequence: this.sequence }),
            instanceId: this.instanceId,
        };
    }

    /** Applies a report from the player. Repeating an accepted event does nothing. */
    handleEvent(event: PlaybackEvent): void {
        const key = JSON.stringify(event);
        if (this.acceptedEvents.has(key)) return;
        const song = this.current?.song;
        if (
            !song ||
            event.roomId !== this.roomId ||
            event.itemId !== song.itemId ||
            event.videoId !== song.videoId ||
            event.commandId !== this.activeCommand?.commandId
        ) {
            throw new PartyError('conflict', 'stale playback identity');
        }
        if (event.sequence <= this.lastEventSequence) {
            throw new PartyError('conflict', 'stale event sequence');
        }
        this.lastEventSequence = event.sequence;
        this.acceptedEvents.add(key);
        if (this.acceptedEvents.size > MAX_ACCEPTED_EVENTS) {
            const [oldest] = this.acceptedEvents;
            this.acceptedEvents.delete(oldest);
        }

        this.playback.lastSeen = this.now();
        if (event.type !== 'ready') this.playback.state = event.type;
        switch (event.type) {
            case 'playing':
            case 'paused':
                this.progress = {
                    seconds: event.position ?? 0,
                    at: event.type === 'playing' ? this.now() : null,
                };
                this.playback.error = null;
                this.loadingDeadline = null;
                this.failedSong = null;
                this.failedSongsInARow = 0;
                break;
            case 'error':
                this.playback.error = event.message;
                this.loadingDeadline = null;
                this.planFailedSongSkip(event.commandId, event.code);
                break;
            case 'ended':
                this.remember(song, 'ended', event.timestamp);
                this.startNext();
                break;
        }
    }

    // Time

    /** Applies everything that is due. The player polls constantly, so calling
     * this on each request needs no timer. */
    tick(): void {
        this.expireLoading();
        void this.checkConnection();
        this.advancePastFailedSong();
    }

    private expireLoading(): void {
        if (this.playback.state !== 'loading' || this.loadingDeadline === null) return;
        if (this.now() < this.loadingDeadline) return;
        this.playback.state = 'error';
        this.playback.error = 'Still loading after 30 seconds — an ad may be playing on the TV.';
    }

    private async checkConnection(): Promise<void> {
        if (this.playback.state !== 'error') {
            this.offline = false;
            return;
        }
        if (!this.checkOnline || this.onlineCheckRunning) return;
        if (this.now() < this.nextOnlineCheckAt) return;
        const commandId = this.activeCommand?.commandId ?? null;
        this.onlineCheckRunning = true;
        this.nextOnlineCheckAt = this.now() + ONLINE_CHECK_MS;
        const online = await this.checkOnline().catch(() => false);
        this.onlineCheckRunning = false;
        if (this.playback.state !== 'error' || this.activeCommand?.commandId !== commandId) return;
        const cameBack = online && this.offline;
        this.offline = !online;
        if (online) this.onlineFor = commandId;
        // The outage broke this song, not the video, so play it again instead of skipping it.
        if (cameBack && this.current && this.isSkippingFailedSong()) {
            this.failedSong = null;
            this.play(this.current.song);
        }
    }

    private planFailedSongSkip(commandId: string, errorCode: string): void {
        if (PLAYER_ERROR_CODES.has(errorCode)) return;
        if (this.failedSongsInARow >= MAX_FAILED_SONGS_IN_A_ROW) return;
        if (this.failedSong?.commandId === commandId) return;
        this.failedSong = { commandId, skipAt: this.now() + FAILED_SONG_DELAY_MS };
    }

    private isSkippingFailedSong(): boolean {
        return (
            this.failedSong !== null &&
            this.playback.state === 'error' &&
            this.failedSong.commandId === this.activeCommand?.commandId
        );
    }

    private advancePastFailedSong(): void {
        if (!this.failedSong || !this.isSkippingFailedSong()) return;
        if (this.now() < this.failedSong.skipAt) return;
        const knownOnline = !this.offline && this.onlineFor === this.failedSong.commandId;
        if (this.checkOnline && !knownOnline) return;
        this.failedSong = null;
        this.failedSongsInARow++;
        this.skipCurrent('failed');
    }

    // Moving from song to song

    private skipCurrent(reason: InterruptReason): void {
        if (!this.current) return;
        this.interrupt(reason);
        this.playback.state = 'idle';
        this.playback.error = null;
        this.startNext();
    }

    /** Stops the current song, if any. The caller decides what plays instead. */
    private interrupt(reason: InterruptReason): void {
        if (!this.current) return;
        this.issue('skip');
        this.remember(this.current.song, reason, this.now());
    }

    private remember(song: QueueItem, reason: CompletionReason, completedAt: number): void {
        this.history.unshift({ ...song, completedAt, reason });
        if (this.history.length > MAX_HISTORY) this.history.length = MAX_HISTORY;
    }

    private startNext(): void {
        const index = this.autoKjEnabled
            ? chooseNextIndex(this.queue, this.currentSinger(), this.singers)
            : 0;
        const [next] = this.queue.splice(index, 1);
        if (next) {
            this.start(next);
        } else {
            this.current = null;
            this.activeCommand = null;
        }
    }

    /** The only way a song begins: it takes its singer's turn and goes to the player. */
    private start(entry: Entry): void {
        this.current = entry;
        this.singers.lastTurnBySinger.set(entry.singerKey, ++this.turns);
        this.play(entry.song);
    }

    private play({ itemId, videoId, pitchSemitones }: QueueItem): void {
        this.activeCommand = this.issue('play', { itemId, videoId, position: 0, pitchSemitones });
        this.playback.state = 'loading';
        this.playback.error = null;
        this.desiredPaused = false;
        this.progress = { seconds: 0, at: null };
        this.loadingDeadline = this.now() + LOADING_TIMEOUT_MS;
        this.lastEventSequence = 0;
    }

    /** Appends to the log the player polls; nothing else writes to it. */
    private issue<Type extends PlaybackCommand['type']>(
        type: Type,
        details: Record<string, unknown> = {},
    ): CommandOf<Type> {
        const command = playbackCommandSchema.parse({
            ...details,
            type,
            commandId: randomUUID(),
            roomId: this.roomId,
            issuedAt: this.now(),
        }) as CommandOf<Type>;
        this.commands.push({ sequence: ++this.sequence, command });
        return command;
    }

    // Looking things up

    private enter(song: QueueItem, placement: Placement): Entry {
        return {
            song: { ...song },
            itemId: song.itemId,
            singerKey: normalizeSinger(song.requestedBy),
            arrivalSequence: ++this.arrivals,
            placement,
        };
    }

    private isCurrent(itemId: string): boolean {
        return this.current?.itemId === itemId;
    }

    private has(itemId: string): boolean {
        return this.isCurrent(itemId) || this.queue.some((entry) => entry.itemId === itemId);
    }

    private indexInQueue(itemId: string): number {
        const index = this.queue.findIndex((entry) => entry.itemId === itemId);
        if (index === -1) throw new PartyError('not-found', 'item not found in queue');
        return index;
    }

    private currentSinger(): string | null {
        return this.current?.singerKey ?? null;
    }

    /** Waiting songs in the order they will play, with the estimated wait for each. */
    private upcoming() {
        const order = this.autoKjEnabled
            ? playOrder(this.queue, this.currentSinger(), this.singers)
            : this.queue;
        const { seconds, at } = this.progress;
        const elapsed = seconds + (at === null ? 0 : (this.now() - at) / 1000);
        let startsInSeconds = this.current
            ? Math.max(0, songSeconds(this.current.song.duration) - elapsed)
            : 0;
        return order.map(({ itemId, song }) => {
            const wait = { itemId, startsInSeconds: Math.round(startsInSeconds) };
            startsInSeconds += songSeconds(song.duration);
            return wait;
        });
    }
}
