import { z } from 'zod';

const nonEmptyString = z.string().min(1).refine((value) => value === value.trim(), 'must be canonical');
export const itemIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const videoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
export const pitchSemitonesValueSchema = z.number().int().min(-6).max(6);
export const pitchSemitonesSchema = pitchSemitonesValueSchema.default(0);
const timestamp = z.number().finite().int().nonnegative();
const sequence = z.number().int().positive();
const requestCount = z.number().int().nonnegative();
export const volumeSchema = z.number().finite().min(0).max(1);

/** One performance of a song. Replaying a song gets a new commandId. */
export const playSchema = z.object({
    commandId: nonEmptyString,
    roomId: nonEmptyString,
    itemId: itemIdSchema,
    videoId: videoIdSchema,
    position: z.number().finite().nonnegative().default(0),
    pitchSemitones: pitchSemitonesSchema,
});

const overlaySongSchema = z.object({ title: z.string().optional(), requestedBy: z.string().optional() });

/** What the player should be doing now. It converges on this, so a missed poll loses nothing. */
export const desiredPlayerStateSchema = z.object({
    /** Changes when the controller restarts. */
    instanceId: nonEmptyString,
    play: playSchema.nullable(),
    paused: z.boolean(),
    /** Counts pause and resume requests, so that a repeated Resume retries blocked playback. */
    pauseRequests: requestCount,
    /** Counts fullscreen requests, which are one-off actions rather than a state. */
    fullscreenRequests: requestCount,
    volume: volumeSchema,
    overlay: z.object({
        current: overlaySongSchema.nullable(),
        next: overlaySongSchema.nullable(),
        playing: z.boolean(),
    }),
});

const eventBase = z.object({
    commandId: nonEmptyString,
    roomId: nonEmptyString,
    sequence,
    timestamp,
});

const itemEvent = eventBase.extend({
    itemId: itemIdSchema,
    videoId: videoIdSchema,
    position: z.number().finite().nonnegative().optional(),
});

export const playbackEventSchema = z.discriminatedUnion('type', [
    itemEvent.extend({ type: z.literal('ready') }),
    itemEvent.extend({ type: z.literal('loading') }),
    itemEvent.extend({ type: z.literal('playing') }),
    itemEvent.extend({ type: z.literal('paused') }),
    itemEvent.extend({ type: z.literal('ended') }),
    eventBase.extend({
        type: z.literal('error'),
        code: nonEmptyString,
        message: nonEmptyString,
        itemId: itemIdSchema,
        videoId: videoIdSchema,
    }),
]);

export type Play = z.infer<typeof playSchema>;
export type DesiredPlayerState = z.infer<typeof desiredPlayerStateSchema>;
export type PlaybackEvent = z.infer<typeof playbackEventSchema>;
