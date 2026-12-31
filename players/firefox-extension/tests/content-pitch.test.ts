import { afterEach, expect, it, vi } from 'vitest';
import { installYouTubeContentScript } from '../src/content';

type Setup = {
    element: EventTarget & { dataset: Record<string, string>; dispatchEvent: (e: Event) => boolean; pause: () => unknown };
    send: ReturnType<typeof vi.fn>;
    message: (m: Record<string, unknown>) => Promise<unknown>;
    createdNodes: Array<EventTarget & { dataset: Record<string, string>; id: string }>;
    mutate: () => void;
    ad: (v: boolean) => void;
    document: unknown;
};

const identity = { commandId: 'play-1', roomId: 'r', itemId: 'one', videoId: 'dQw4w9WgXcQ', position: 0, presentation: true };
afterEach(() => vi.unstubAllGlobals());
function setup(overrides: { readyState?: number; play?: ReturnType<typeof vi.fn>; pitchSemitones?: number } = {}): Setup {
 const element = Object.assign(new EventTarget(), { dataset: {}, currentTime: 1, readyState: overrides.readyState ?? 1, ended: false, paused: false, volume: .75, error: null, duration: 100,
  play: overrides.play ?? vi.fn(async () => {}), pause: vi.fn(), getBoundingClientRect: () => ({ width: 1920, height: 1080, top: 0, left: 0 }) });
 let ad = false;
 const styleIds = new Set<string>();
 const classes = { add: vi.fn(), contains: vi.fn((value: string) => value === 'karaoke-video-presentation') };
 const createdNodes: Array<EventTarget & { dataset: Record<string, string>; id: string }> = [];
 const document = { body: { innerText: '', classList: classes }, head: { append: vi.fn((element: { id: string }) => styleIds.add(element.id)) }, getElementById: vi.fn((id: string) => styleIds.has(id) ? { id, textContent: '' } : null), querySelectorAll: vi.fn(() => []),
  querySelector: vi.fn((selector: string) => selector === 'video' || selector === 'video.html5-main-video' ? element : selector.includes('.ad-showing') && ad ? {} : null),
  documentElement: { appendChild: vi.fn(), classList: classes }, createElement: () => { const node = Object.assign(new EventTarget(), { dataset: {} as Record<string,string>, remove: vi.fn(), id: '', textContent: '' }); createdNodes.push(node); return node; } };
 const listener = vi.fn();
 vi.stubGlobal('document', document); vi.stubGlobal('history', { state: null, replaceState: vi.fn() }); vi.stubGlobal('location', { href: 'https://www.youtube.com/watch?v='+identity.videoId, hash: '#karaoke='+encodeURIComponent(JSON.stringify({ ...identity, pitchSemitones: overrides.pitchSemitones ?? 0 })) });
 let mutationCallback: () => void = () => undefined;
 vi.stubGlobal('MutationObserver', class { constructor(callback: () => void) { mutationCallback = callback; } observe() {} });
 vi.stubGlobal('browser', { runtime: { sendMessage: vi.fn(async () => ({})), getURL: (p:string)=>p, onMessage:{addListener:listener} } });
 const send=vi.fn(); installYouTubeContentScript(send as never);
 return { element, send, message: listener.mock.calls[0][0], ad: (value:boolean)=>ad=value, mutate: () => mutationCallback(), document, createdNodes };
}
function fakePitchBridge(nodes: Setup['createdNodes']) {
 const bridge=nodes.find(n=>n.id.startsWith('karaoke-bridge-'))!;
 const channel=bridge.id.slice('karaoke-bridge-'.length);
 const requests: Array<{requestId:string;semitones:number}> = [];
 bridge.addEventListener(`karaoke-pitch-request-${channel}`,()=>{
  const req=JSON.parse(bridge.dataset.karaokePitchRequest); requests.push(req);
  bridge.dataset.karaokePitchResponse=JSON.stringify({requestId:req.requestId,result:{status:req.semitones===0?'bypassed':'applied',semitones:req.semitones}});
  bridge.dispatchEvent(new Event(`karaoke-pitch-response-${channel}`));
 });
 bridge.addEventListener(`karaoke-pitchinspect-request-${channel}`,()=>{
  const req=JSON.parse(bridge.dataset.karaokePitchInspectRequest);
  bridge.dataset.karaokePitchInspectResponse=JSON.stringify({requestId:req.requestId,result:{status:'bypassed',semitones:0}});
  bridge.dispatchEvent(new Event(`karaoke-pitchinspect-response-${channel}`));
 });
 bridge.addEventListener(`karaoke-load-request-${channel}`,()=>{
  const req=JSON.parse(bridge.dataset.karaokeLoadRequest);
  bridge.dataset.karaokeLoadResponse=JSON.stringify({requestId:req.requestId,result:{ok:true,mode:'player-api',videoId:req.videoId,fullscreenRetained:false}});
  bridge.dispatchEvent(new Event(`karaoke-load-response-${channel}`));
 });
 nodes.find(n=>(n as { src?: string }).src==='page-bridge.js')!.dispatchEvent(new Event('load'));
 return requests;
}
it('applies a server-authorized pitchSet without the debug opt-in', async () => {
 const { message, createdNodes } = setup(); const requests = fakePitchBridge(createdNodes);
 await message({ type: 'loadVideo', ...identity, itemId: 'one' });
 const result = await message({ type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: -3 });
 expect(result).toEqual({ ok: true });
 expect(requests.at(-1)?.semitones).toBe(-3);
});
it('still rejects pitchDebug without the debug opt-in while pitchSet works', async () => {
 const { message, createdNodes } = setup(); fakePitchBridge(createdNodes);
 await message({ type: 'loadVideo', ...identity });
 expect(await message({ type: 'pitchDebug', semitones: 2 })).toMatchObject({ ok: false });
 expect(await message({ type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: 2 })).toMatchObject({ ok: true });
});
it('ignores a pitchSet for an old play generation', async () => {
 const { message, createdNodes } = setup(); const requests = fakePitchBridge(createdNodes);
 await message({ type: 'loadVideo', ...identity });
 const result = await message({ type: 'pitchSet', itemId: 'one', playCommandId: 'play-0', pitchSemitones: -2 });
 expect(result).toMatchObject({ ok: false });
 expect(requests.length).toBe(0);
});
it('retires server pitch on skip and load, same as the debug flow', async () => {
 const { message, createdNodes } = setup(); const requests = fakePitchBridge(createdNodes);
 await message({ type: 'loadVideo', ...identity });
 await message({ type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: 3 });
 await message({ type: 'skip' });
 expect(requests.at(-1)?.semitones).toBe(0);
 await message({ type: 'loadVideo', ...identity, commandId: 'play-2', itemId: 'two' });
 await message({ type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: 1 });
 expect(requests.at(-1)?.semitones).toBe(0);
});
it('applies the key of a song that was opened as a full page', async () => {
 const { message, createdNodes } = setup({ pitchSemitones: -3 }); const requests = fakePitchBridge(createdNodes);
 expect(requests.map(({ semitones }) => semitones)).toEqual([-3]);
 await message({ type: 'skip' });
 expect(requests.at(-1)?.semitones).toBe(0);
});
it('applies only the latest key when it changes before the page script is ready', async () => {
 const { message, createdNodes } = setup({ pitchSemitones: -3 });
 expect(await message({ type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: 2 })).toEqual({ ok: true });
 expect(fakePitchBridge(createdNodes).map(({ semitones }) => semitones)).toEqual([2]);
});
it('keeps a changed key in the document bootstrap', async () => {
 const { message, createdNodes } = setup(); fakePitchBridge(createdNodes);
 await message({ type: 'pitchSet', itemId: 'one', playCommandId: 'play-1', pitchSemitones: 4 });
 const url = String((history.replaceState as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[2]);
 expect(JSON.parse(decodeURIComponent(url.split('#karaoke=')[1])).pitchSemitones).toBe(4);
});
it('refuses a volume when it has no song, so that the next page gets it', async () => {
 const { message } = setup();
 await message({ type: 'skip' });
 await expect(message({ type: 'setVolume', volume: .2 })).rejects.toThrow('No song');
});
