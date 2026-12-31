import { afterEach, expect, it, vi } from 'vitest';
import { installYouTubeContentScript } from '../src/content';
import { serveBridge } from '../src/bridge';
import { enrichContentEvent } from '../src/events';
import { normalizedVolume, serveTrackLoudness } from '../src/loudness';
import { serveUnplayableReason } from '../src/playability';
const identity = { commandId: 'play-1', roomId: 'r', itemId: 'one', videoId: 'dQw4w9WgXcQ', position: 0, presentation: true };
afterEach(() => vi.unstubAllGlobals());
function setup(overrides: { readyState?: number; play?: ReturnType<typeof vi.fn> } = {}) {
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
 vi.stubGlobal('document', document); vi.stubGlobal('history', { state: null, replaceState: vi.fn() }); vi.stubGlobal('location', { href: 'https://www.youtube.com/watch?v='+identity.videoId, hash: '#karaoke='+encodeURIComponent(JSON.stringify(identity)) });
 let mutationCallback: () => void = () => undefined;
 vi.stubGlobal('MutationObserver', class { constructor(callback: () => void) { mutationCallback = callback; } observe() {} });
 vi.stubGlobal('browser', { runtime: { sendMessage: vi.fn(async () => ({})), getURL: (p:string)=>p, onMessage:{addListener:listener} } });
 const send=vi.fn(); installYouTubeContentScript(send);
 return { element, send, message: listener.mock.calls[0][0], ad: (value:boolean)=>ad=value, mutate: () => mutationCallback(), document, createdNodes };
}
function fakePitchBridge(nodes: Array<EventTarget & { dataset: Record<string,string>; id: string }>) {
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
 return requests;
}
it('a new queue entry with the same video resets and revokes pitch before loading',async()=>{
 const {message,createdNodes}=setup(); const requests=fakePitchBridge(createdNodes);
 await message({type:'pitchEnable',tabId:1});
 await message({type:'pitchDebug',semitones:4});
 await message({...identity,type:'loadVideo',itemId:'two',commandId:'play-2'});
 expect(requests.at(-1)?.semitones).toBe(0);
 expect(await message({type:'pitchDebug',semitones:2})).toMatchObject({ok:false});
});
it('SPA navigation revokes the experiment rather than carrying its pitch forward',async()=>{
 const {message,createdNodes,mutate}=setup(); const requests=fakePitchBridge(createdNodes);
 await message({type:'pitchEnable',tabId:1});
 await message({type:'pitchDebug',semitones:3});
 (location as unknown as {href:string}).href='https://www.youtube.com/watch?v=aqz-KE-bpKQ';
 mutate();
 expect(requests.at(-1)?.semitones).toBe(0);
 expect(await message({type:'pitchDebug',semitones:2})).toMatchObject({ok:false});
});
it('pitch inspection reports the actual active load generation and entry identity',async()=>{
 const {message,createdNodes}=setup();fakePitchBridge(createdNodes);
 await message({...identity,type:'loadVideo',itemId:'two',commandId:'play-2'});
 await message({type:'pitchEnable',tabId:1});
 expect(await message({type:'inspectPitch'})).toMatchObject({loadGeneration:1,itemId:'two',commandId:'play-2'});
});
it('disabling the pitch experiment resets the audio before rejecting further writes',async()=>{
 const {message,createdNodes}=setup(); const requests=fakePitchBridge(createdNodes);
 await message({type:'pitchEnable',tabId:1});
 await message({type:'pitchDebug',semitones:3});
 await message({type:'pitchDisable'});
 expect(requests.at(-1)?.semitones).toBe(0);
 expect(await message({type:'pitchDebug',semitones:2})).toMatchObject({ok:false});
});
it('skip resets pitch and revokes the old entry experiment',async()=>{
 const {message,createdNodes}=setup(); const requests=fakePitchBridge(createdNodes);
 await message({type:'pitchEnable',tabId:1});
 await message({type:'pitchDebug',semitones:-2});
 await message({type:'skip'});
 expect(requests.at(-1)?.semitones).toBe(0);
 expect(await message({type:'pitchDebug',semitones:2})).toMatchObject({ok:false});
});
it('natural song completion revokes the experiment and resets its key',async()=>{
 const {message,createdNodes,element}=setup(); const requests=fakePitchBridge(createdNodes);
 await message({type:'pitchEnable',tabId:1}); await message({type:'pitchDebug',semitones:2});
 element.dispatchEvent(new Event('playing')); element.ended=true; element.dispatchEvent(new Event('ended'));
 expect(requests.at(-1)?.semitones).toBe(0);
});
it('carries immutable generation and ignores ad and synthetic stale ends', () => {
 const { element, send, ad }=setup();
 element.dispatchEvent(new Event('playing'));
 expect(send).toHaveBeenLastCalledWith(expect.objectContaining({...identity,position:1,type:'playing'}));
 send.mockClear(); element.dispatchEvent(new Event('ended')); expect(send).not.toHaveBeenCalled();
 element.ended=true; ad(true); element.dispatchEvent(new Event('ended')); expect(send).not.toHaveBeenCalled();
 ad(false); element.dispatchEvent(new Event('ended'));
 expect(send).toHaveBeenLastCalledWith(expect.objectContaining({...identity,position:1,type:'ended'}));
});
it('reports a verified near-end boundary before YouTube can auto-route', () => {
 const { element, send }=setup();
 Object.assign(element,{duration:100,currentTime:99.5,paused:false});
 element.dispatchEvent(new Event('playing')); send.mockClear();
 element.dispatchEvent(new Event('timeupdate'));
 expect(send).toHaveBeenCalledWith(expect.objectContaining({type:'ended',commandId:identity.commandId,nearEnd:true}));
 expect(element.pause).toHaveBeenCalled();
});
it('skip pauses media, retires events and suppresses YouTube continuation', async () => {
 const { element, send, message }=setup();
 await message({type:'skip'}); expect(element.pause).toHaveBeenCalledTimes(1);
 element.dispatchEvent(new Event('playing')); expect(element.pause).toHaveBeenCalledTimes(2);
 element.ended=true; element.dispatchEvent(new Event('ended')); expect(send).not.toHaveBeenCalled();
 expect(await message({type:'inspectPlayback'})).toBeNull();
});
it('does not confirm pause or stop in a page that failed to load the song and is being replaced', async () => {
 const { element, message, createdNodes }=setup();
 const bridge=createdNodes.find(n=>n.id.startsWith('karaoke-bridge-'))!, channel=bridge.id.slice('karaoke-bridge-'.length);
 serveBridge(bridge,channel,'Load',({videoId})=>({ok:false,videoId,fullscreenRetained:false,error:'not verified'}));
 await message({...identity,type:'loadVideo',itemId:'two',commandId:'play-2'});
 await expect(message({type:'pause'})).rejects.toThrow('No song is loaded');
 await expect(message({type:'skip'})).rejects.toThrow('being replaced');
 expect(element.pause).toHaveBeenCalledTimes(2);
});
it('persists pause and volume in the token-free document bootstrap', async () => {
 const { element, message }=setup();
 const replaceState=history.replaceState as ReturnType<typeof vi.fn>;
 await message({type:'pause'}); await message({type:'setVolume',volume:.2});
 const url=String(replaceState.mock.calls.at(-1)?.[2]);
 const saved=JSON.parse(decodeURIComponent(url.split('#karaoke=')[1]));
 expect(saved).toMatchObject({paused:true,volume:.2,commandId:identity.commandId});
 expect(element.pause).toHaveBeenCalled();
});
it('retries an aborted startup play after metadata without reporting autoplay failure', async () => {
 vi.useFakeTimers();
 try {
  const abort = Object.assign(new Error('startup load replaced'), { name: 'AbortError' });
  const play = vi.fn().mockRejectedValueOnce(abort).mockResolvedValueOnce(undefined);
  const { element, send } = setup({ readyState: 0, play });
  element.dispatchEvent(new Event('loadedmetadata'));
  await vi.runAllTimersAsync();
  expect(play).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.some(([event]) => event.code === 'AUTOPLAY')).toBe(false);
 } finally { vi.useRealTimers(); }
});
it('reports an actionable autoplay error only after bounded readiness retries', async () => {
 vi.useFakeTimers();
 try {
  const denied = Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
  const play = vi.fn().mockRejectedValue(denied);
  const { element, send } = setup({ readyState: 0, play });
  element.dispatchEvent(new Event('loadedmetadata'));
  element.dispatchEvent(new Event('canplay'));
  await vi.runAllTimersAsync();
  expect(play.mock.calls.length).toBeGreaterThan(1);
  expect(play.mock.calls.length).toBeLessThanOrEqual(4);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', code: 'AUTOPLAY', message: expect.stringContaining('Allow autoplay') }));
 } finally { vi.useRealTimers(); }
});
it('reapplies presentation after a YouTube rerender without clicking theater repeatedly', () => {
 const { mutate, document } = setup();
 const initialPresentationCalls = document.documentElement.classList.add.mock.calls.length;
 mutate();
 mutate();
 expect(document.documentElement.classList.add).toHaveBeenCalledWith('karaoke-video-presentation');
 expect(document.documentElement.classList.add.mock.calls.length).toBe(initialPresentationCalls);
});
const VIDEO_A=identity.videoId, VIDEO_B='aqz-KE-bpKQ';
function fakeLoudness(nodes: Parameters<typeof fakePitchBridge>[0], lufs: Record<string, number>) {
 const bridge=nodes.find(n=>n.id.startsWith('karaoke-bridge-'))!;
 serveTrackLoudness(bridge,bridge.id.slice('karaoke-bridge-'.length),()=>{
  const videoId=bridge.dataset.karaokeLoudnessRequest;
  return {videoDetails:{videoId},playerConfig:{audioConfig:{trackAbsoluteLoudnessLkfs:lufs[videoId]}}};
 });
}
it('plays at the requested volume until the loudness is known, then levels the song',()=>{
 const {element,createdNodes}=setup();
 expect(element.volume).toBe(.75);
 fakeLoudness(createdNodes,{[VIDEO_A]:-6});
 element.dispatchEvent(new Event('timeupdate'));
 expect(element.volume).toBeCloseTo(normalizedVolume(.75,-6),5);
});
it('re-levels after YouTube writes its own volume',()=>{
 const {element,createdNodes}=setup(); fakeLoudness(createdNodes,{[VIDEO_A]:-6});
 element.volume=.408; element.dispatchEvent(new Event('volumechange'));
 expect(element.volume).toBeCloseTo(normalizedVolume(.75,-6),5);
});
it('scales the guest volume and stores it unscaled',async()=>{
 const {element,message,createdNodes}=setup(); fakeLoudness(createdNodes,{[VIDEO_A]:-6});
 await message({type:'setVolume',volume:.5});
 expect(element.volume).toBeCloseTo(normalizedVolume(.5,-6),5);
 const url=String((history.replaceState as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[2]);
 expect(JSON.parse(decodeURIComponent(url.split('#karaoke=')[1])).volume).toBe(.5);
});
it('uses the next song\'s loudness after a same-document load',async()=>{
 const {element,message,createdNodes}=setup(); fakePitchBridge(createdNodes); fakeLoudness(createdNodes,{[VIDEO_A]:-6,[VIDEO_B]:-15});
 element.dispatchEvent(new Event('timeupdate'));
 (location as unknown as {href:string}).href='https://www.youtube.com/watch?v='+VIDEO_B;
 await message({...identity,type:'loadVideo',videoId:VIDEO_B,itemId:'two',commandId:'play-2',volume:.75});
 expect(element.volume).toBeCloseTo(normalizedVolume(.75,-15),5);
});
it('leaves ads at YouTube\'s level, capped by the guest volume, and levels the song afterwards',async()=>{
 const {element,message,createdNodes,ad}=setup(); fakeLoudness(createdNodes,{[VIDEO_A]:-20});
 ad(true); element.volume=.4; element.dispatchEvent(new Event('volumechange'));
 expect(element.volume).toBe(.4);
 await message({type:'setVolume',volume:.2});
 expect(element.volume).toBe(.2);
 ad(false); element.dispatchEvent(new Event('timeupdate'));
 expect(element.volume).toBeCloseTo(normalizedVolume(.2,-20),5);
});
it('does not touch the volume of a video that is not the current song',async()=>{
 const {element,message,createdNodes}=setup(); fakeLoudness(createdNodes,{[VIDEO_A]:-6});
 (location as unknown as {href:string}).href='https://www.youtube.com/watch?v='+VIDEO_B;
 element.volume=.9; element.dispatchEvent(new Event('volumechange')); expect(element.volume).toBe(.9);
 (location as unknown as {href:string}).href='https://www.youtube.com/watch?v='+VIDEO_A;
 await message({type:'skip'});
 element.dispatchEvent(new Event('volumechange')); expect(element.volume).toBe(.9);
});
it.each([[false, 1], [true, 0]])('reports an unavailable video once unless it is already playing (%s)', async (playing, errors) => {
 vi.useFakeTimers();
 try {
  const { element, send, createdNodes } = setup({ readyState: 0 });
  const bridge = createdNodes.find(n => n.id.startsWith('karaoke-bridge-'))!;
  serveUnplayableReason(bridge, bridge.id.slice('karaoke-bridge-'.length), () => ({ response: { playabilityStatus: { status: 'ERROR', reason: 'This video is unavailable' } }, videoId: identity.videoId }));
  if (playing) element.dispatchEvent(new Event('playing'));
  await vi.advanceTimersByTimeAsync(1_500);
  expect(send.mock.calls.filter(([event]) => event.type === 'error')).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(30_000);
  const reported = send.mock.calls.filter(([event]) => event.type === 'error').map(([event]) => event);
  expect(reported).toHaveLength(errors);
  if (errors) expect(reported[0]).toMatchObject({ commandId: identity.commandId, itemId: identity.itemId, code: 'UNPLAYABLE', message: 'This video is unavailable' });
 } finally { vi.useRealTimers(); }
});
it.each([
 ['is still current', 1, () => {}],
 ['was skipped', 0, ({ message }: ReturnType<typeof setup>) => message({ type: 'skip' })],
 ['is no longer the one in the address bar', 0, () => { Object.assign(location, { href: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' }); }],
])('reports an unavailable video without a media element only if it %s', async (_case, errors, change) => {
 vi.useFakeTimers();
 try {
  const page = setup({ readyState: 0 });
  page.document.querySelector.mockReturnValue(null);
  const bridge = page.createdNodes.find(n => n.id.startsWith('karaoke-bridge-'))!;
  serveUnplayableReason(bridge, bridge.id.slice('karaoke-bridge-'.length), () => ({ response: { playabilityStatus: { status: 'ERROR', reason: 'Unavailable' } }, videoId: undefined }));
  await vi.advanceTimersByTimeAsync(1_500);
  await change(page);
  await vi.advanceTimersByTimeAsync(30_000);
  const reported = page.send.mock.calls.map(([event]) => event);
  expect(reported).toHaveLength(errors);
  if (errors) expect(enrichContentEvent(reported[0], identity, 0, 1)).toMatchObject({ type: 'error', code: 'UNPLAYABLE', message: 'Unavailable', commandId: identity.commandId });
 } finally { vi.useRealTimers(); }
});
it('waits for an ad to finish before reporting an unavailable video', async () => {
 vi.useFakeTimers();
 try {
  const { send, createdNodes, ad } = setup({ readyState: 0 });
  const bridge = createdNodes.find(n => n.id.startsWith('karaoke-bridge-'))!;
  serveUnplayableReason(bridge, bridge.id.slice('karaoke-bridge-'.length), () => ({ response: { playabilityStatus: { status: 'ERROR', reason: 'Unavailable' } }, videoId: undefined }));
  ad(true); await vi.advanceTimersByTimeAsync(5_000);
  expect(send).not.toHaveBeenCalled();
  ad(false); await vi.advanceTimersByTimeAsync(5_000);
  expect(send.mock.calls.map(([event]) => event.code)).toEqual(['UNPLAYABLE']);
 } finally { vi.useRealTimers(); }
});
// The tests above install the script themselves, so only this one notices if it stops doing that by itself.
it('starts by itself when Firefox loads it into a page', async () => {
 setup();
 const { addListener } = (globalThis as unknown as { browser: { runtime: { onMessage: { addListener: ReturnType<typeof vi.fn> } } } }).browser.runtime.onMessage;
 addListener.mockClear(); vi.resetModules();
 await import('../src/content');
 expect(addListener).toHaveBeenCalledOnce();
});

it('keeps the computer awake for the player tab but not for an ordinary YouTube tab',async()=>{
 const request=vi.fn(async()=>({released:false}));
 const page=(hash:string)=>{
  vi.stubGlobal('navigator',{wakeLock:{request}});
  Object.assign(document,{visibilityState:'visible',addEventListener:vi.fn()});
  Object.assign(location,{hash}); installYouTubeContentScript(vi.fn());
 };
 setup(); const {hash}=location;
 page(''); expect(request).not.toHaveBeenCalled();
 page(hash); expect(request).toHaveBeenCalledWith('screen');
});
