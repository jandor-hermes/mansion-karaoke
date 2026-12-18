import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { PitchEngine } from '../src/pitch/pitch-engine';
import { type PitchEngineStatus } from '../src/pitch/pitch-messages';

// ---------------------------------------------------------------------------
// Fake Web Audio graph — unavoidable for unit testing in Node.
// Covers graph lifecycle, source routing, identity guards, and error states.
// Does NOT verify real Firefox worklet/WASM behavior, latency, or audio quality.
// ---------------------------------------------------------------------------

type FakeAudioNode = {
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  _connections: FakeAudioNode[];
  _name: string;
  gain?: { value: number };
  threshold?: { value: number };
  knee?: { value: number };
  ratio?: { value: number };
  attack?: { value: number };
  release?: { value: number };
};

function fakeNode(name: string, extra?: { gain?: boolean; compressor?: boolean }): FakeAudioNode {
  const connections: FakeAudioNode[] = [];
  const node: FakeAudioNode = {
    _name: name,
    _connections: connections,
    connect: vi.fn((target: FakeAudioNode) => { connections.push(target); }),
    disconnect: vi.fn(() => { connections.length = 0; }),
  };
  if (extra?.gain) node.gain = { value: 1 };
  if (extra?.compressor) {
    node.threshold = { value: 0 };
    node.knee = { value: 0 };
    node.ratio = { value: 1 };
    node.attack = { value: 0 };
    node.release = { value: 0 };
  }
  return node;
}

type FakeAudioContext = {
  state: string;
  sampleRate: number;
  destination: FakeAudioNode;
  createGain: ReturnType<typeof vi.fn>;
  createDynamicsCompressor: ReturnType<typeof vi.fn>;
  createMediaElementSource: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  audioWorklet: { addModule: ReturnType<typeof vi.fn> };
  onstatechange: (() => void) | null;
  _bypassGain: FakeAudioNode;
  _activeGain: FakeAudioNode;
  _limiter: FakeAudioNode;
};

function createFakeContext(): FakeAudioContext {
  const dest = fakeNode('destination');
  const bypassGain = fakeNode('bypassGain', { gain: true });
  const activeGain = fakeNode('activeGain', { gain: true });
  const limiter = fakeNode('limiter', { compressor: true });
  let gainCallCount = 0;
  return {
    state: 'running',
    sampleRate: 48000,
    destination: dest,
    createGain: vi.fn(() => {
      gainCallCount++;
      return gainCallCount === 1 ? bypassGain : activeGain;
    }),
    createDynamicsCompressor: vi.fn(() => limiter),
    createMediaElementSource: vi.fn(() => fakeNode('source')),
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
    onstatechange: null,
    _bypassGain: bypassGain,
    _activeGain: activeGain,
    _limiter: limiter,
  };
}

function createFakeMedia(name: string): HTMLMediaElement {
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  return {
    _name: name,
    dataset: {} as DOMStringMap,
    addEventListener: (type: string, cb: EventListenerOrEventListenerObject) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener: (type: string, cb: EventListenerOrEventListenerObject) => {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent: (event: Event) => {
      listeners.get(event.type)?.forEach(cb => {
        if (typeof cb === 'function') cb(event);
        else cb.handleEvent(event);
      });
      return true;
    },
  } as unknown as HTMLMediaElement;
}

function findScheduleCalls(workletNode: any): any[][] {
  return workletNode.port.postMessage.mock.calls
    .filter((c: any[]) => {
      const data = c[0] as any[];
      return data && data[1] === 'schedule';
    })
    .map((c: any[]) => c[0] as any[]);
}

// Mock AudioContext globally
let mockContext: FakeAudioContext;
const OriginalAudioContext = globalThis.AudioContext;

// Track last created worklet node for inspection
let lastWorkletNode: any = null;

beforeEach(() => {
  mockContext = createFakeContext();
  lastWorkletNode = null;
  (globalThis as any).AudioContext = vi.fn(() => mockContext);
  (globalThis as any).AudioWorkletNode = vi.fn(() => {
    let portOnmessage: ((e: MessageEvent) => void) | null = null;
    let onprocessorerrorCb: ((e: Event) => void) | null = null;
    const port = {
      postMessage: vi.fn((data: unknown[]) => {
        if (Array.isArray(data) && data.length >= 2) {
          const id = data[0] as number;
          const method = data[1] as string;
          let result: unknown = undefined;
          if (method === 'latency') result = 0.145;
          if (portOnmessage) {
            portOnmessage({ data: [id, result] } as MessageEvent);
          }
        }
      }),
      set onmessage(cb: ((e: MessageEvent) => void) | null) {
        portOnmessage = cb;
        if (cb) {
          cb({ data: ['ready', { configure: 1, latency: 0, schedule: 1 }] } as unknown as MessageEvent);
        }
      },
      get onmessage() { return portOnmessage; },
    };
    const node = {
      port,
      connect: vi.fn(),
      disconnect: vi.fn(),
      set onprocessorerror(cb: ((e: Event) => void) | null) {
        onprocessorerrorCb = cb;
      },
      get onprocessorerror() { return onprocessorerrorCb; },
    };
    lastWorkletNode = node;
    return node;
  });
});

afterEach(() => {
  (globalThis as any).AudioContext = OriginalAudioContext;
  // Clean Symbol.for singleton
  const key = Symbol.for('@vkara/pitch-engine');
  const inst = (globalThis as any)[key] as PitchEngine | undefined;
  if (inst) inst.dispose();
  delete (globalThis as any)[key];
});

describe('PitchEngine', () => {
  it('creates singleton and reports bypassed status initially', () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    const status = engine.getStatus();
    expect(status.status).toBe('bypassed');
    expect(status.semitones).toBe(0);
    expect(status.requestedSemitones).toBe(0);
  });

  it('singleton persists across getOrCreate calls', () => {
    const a = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://a/processor.js', debug: false });
    const b = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://b/processor.js', debug: false });
    expect(a).toBe(b);
  });

  it('throws on non-extension URL in constructor', () => {
    expect(() => {
      PitchEngine.getOrCreate({ processorUrl: 'https://example.com/processor.js', debug: false });
    }).toThrow('must use extension protocol');
  });

  it('accepts chrome-extension:// and safari-web-extension:// URLs', () => {
    const a = PitchEngine.getOrCreate({ processorUrl: 'chrome-extension://abc/processor.js', debug: false });
    expect(a).toBeTruthy();
    a.dispose();
    const b = PitchEngine.getOrCreate({ processorUrl: 'safari-web-extension://abc/processor.js', debug: false });
    expect(b).toBeTruthy();
  });

  it('captureElement stores element and returns bypassed', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    const el = createFakeMedia('player');
    await engine.captureElement(el);
    expect(engine.capturedElement).toBe(el);
    expect(engine.getStatus().status).toBe('bypassed');
  });

  it('releaseElement clears captured element', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    engine.releaseElement();
    expect(engine.capturedElement).toBeNull();
    expect(engine.getStatus().status).toBe('bypassed');
  });

  it('setPitch(0) stays bypassed even after capture', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    const result = await engine.setPitch(0);
    expect(result.status).toBe('bypassed');
    expect(result.semitones).toBe(0);
  });

  it('setPitch with nonzero builds graph and reports applied', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    const el = createFakeMedia('player');
    await engine.captureElement(el);

    const result = await engine.setPitch(3);
    expect(result.semitones).toBe(3);
    expect(result.status).toBe('applied');
    expect(result.sampleRate).toBe(48000);
    expect(result.processorLatencyMs).toBe(145);
  });

  it('setPitch returns to bypassed on reset to 0', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(4);
    const result = await engine.setPitch(0);
    expect(result.status).toBe('bypassed');
    expect(result.semitones).toBe(0);
  });

  it('clamps out-of-range values', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    const result = await engine.setPitch(99);
    expect(result.requestedSemitones).toBe(6);
  });

  it('reports waiting-for-gesture when context is suspended', async () => {
    mockContext.state = 'suspended';
    mockContext.resume = vi.fn().mockRejectedValue(new Error('blocked'));

    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    const result = await engine.setPitch(3);
    expect(result.status).toBe('waiting-for-gesture');
  });

  it('reports error when processor setup fails', async () => {
    mockContext.audioWorklet.addModule = vi.fn().mockRejectedValue(new Error('CSP blocked'));

    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    const result = await engine.setPitch(3);
    expect(result.status).toBe('error');
    expect(result.semitones).toBe(0);
  });

  it('reports ad status when ad showing', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setAdShowing(true);
    const result = await engine.setPitch(3);
    expect(result.status).toBe('ad');
  });

  it('re-applies pitch after ad ends', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    await engine.setAdShowing(true);
    await engine.setAdShowing(false);
    const status = engine.getStatus();
    expect(status.status).toBe('applied');
  });

  it('identity guard: late response after new request is ignored', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));

    let slowResolve: () => void;
    const slowPromise = new Promise<void>((r) => { slowResolve = r; });
    const origAddModule = mockContext.audioWorklet.addModule;
    mockContext.audioWorklet.addModule = vi.fn().mockReturnValue(slowPromise);

    const firstPromise = engine.setPitch(3);
    mockContext.audioWorklet.addModule = origAddModule;
    await engine.setPitch(0);

    slowResolve!();
    await firstPromise;

    expect(engine.getStatus().status).toBe('bypassed');
  });

  it('setAdShowing with same value is no-op (no reapply)', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    await engine.setAdShowing(false);
    expect(engine.getStatus().status).toBe('applied');
    await engine.setAdShowing(true);
    expect(engine.getStatus().status).toBe('ad');
    await engine.setAdShowing(true);
    expect(engine.getStatus().status).toBe('ad');
  });

  it('dispose closes context and clears singleton', () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    engine.dispose();
    expect(PitchEngine.instance).toBeNull();
  });

  it('reports sampleRate from AudioContext', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    expect(engine.getStatus().sampleRate).toBe(48000);
  });

  it('captureElement A -> B -> A reuses old source', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    const elA = createFakeMedia('A');
    const elB = createFakeMedia('B');
    await engine.captureElement(elA);
    expect(engine.capturedElement).toBe(elA);
    await engine.captureElement(elB);
    expect(engine.capturedElement).toBe(elB);
    await engine.captureElement(elA);
    expect(engine.capturedElement).toBe(elA);
  });

  it('reports bypassed after releaseElement resets generation', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    engine.releaseElement();
    expect(engine.getStatus().status).toBe('bypassed');
    expect(engine.getStatus().semitones).toBe(0);
  });

  it('setSemitones call includes active:true via mock', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    const el = createFakeMedia('player');
    await engine.captureElement(el);
    await engine.setPitch(3);

    const workletNode = lastWorkletNode;
    const scheduleCalls = findScheduleCalls(workletNode);
    expect(scheduleCalls.length).toBeGreaterThanOrEqual(1);
    const lastScheduleData = scheduleCalls[scheduleCalls.length - 1];
    const options = lastScheduleData[2] as Record<string, unknown>;
    expect(options.active).toBe(true);
    expect(options.semitones).toBe(3);
  });

  // ---- RED→GREEN regression tests for Firefox initialization race ----

  it('RED: suspended ctx.resume sets running, onstatechange fires, first pitch applied', async () => {
    // Simulate Firefox: context starts suspended, resume succeeds and
    // transitions state to 'running' synchronously before resolving.
    mockContext.state = 'suspended';
    mockContext.resume = vi.fn().mockImplementation(async () => {
      // Real Firefox sets state before resolving the promise
      mockContext.state = 'running';
      // Fire onstatechange after state transitions
      if (mockContext.onstatechange) {
        // Schedule microtask so statechange fires after resume resolves
        await Promise.resolve();
        mockContext.onstatechange();
      }
    });

    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));

    const result = await engine.setPitch(3);
    expect(result.status).toBe('applied');
    expect(result.semitones).toBe(3);
  });

  it('RED: setPitch to nonzero during build waits on build promise, does not start second build', async () => {
    // First call triggers build; second call should await the same build promise
    let slowResolve: () => void;
    const slowPromise = new Promise<void>((r) => { slowResolve = r; });
    mockContext.audioWorklet.addModule = vi.fn().mockReturnValue(slowPromise);

    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));

    // First setPitch starts building
    const p1 = engine.setPitch(2);

    // Second setPitch should NOT start a second addModule
    const p2 = engine.setPitch(4);

    // Third setPitch — latest wins
    const p3 = engine.setPitch(6);

    slowResolve!();

    const results = await Promise.all([p1, p2, p3]);

    // Only one addModule call should have been made
    expect(mockContext.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    // Latest wins: 6
    expect(results[2].semitones).toBe(6);
    expect(results[2].status).toBe('applied');
  });

  it('releaseElement disconnects wet path (stretch output)', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    const stretchNode = lastWorkletNode;

    engine.releaseElement();

    // stretch node's disconnect should have been called (via disconnectOutput)
    expect(stretchNode.disconnect).toHaveBeenCalled();
  });

  it('setPitch(0) disconnects wet path to prevent old audio tail', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    const stretchNode = lastWorkletNode;

    await engine.setPitch(0);

    // stretch node's disconnect should have been called to prevent tail
    expect(stretchNode.disconnect).toHaveBeenCalled();
  });

  it('uses the explicitly experimental low-latency profile for the opt-in prototype',async()=>{
    const engine=PitchEngine.getOrCreate({processorUrl:'moz-extension://abc/processor.js'});
    await engine.captureElement(createFakeMedia('player'));await engine.setPitch(3);
    const calls=lastWorkletNode.port.postMessage.mock.calls.map((c:unknown[])=>c[0] as unknown[]);
    expect(calls.find((c:unknown[])=>c[1]==='configure')?.[2]).toEqual({blockMs:30,intervalMs:7.5,splitComputation:true});
  });
  it('resets the actual DSP configuration before reactivating after bypass', async () => {
    const engine=PitchEngine.getOrCreate({processorUrl:'moz-extension://abc/processor.js'});
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3); await engine.setPitch(0);
    lastWorkletNode.port.postMessage.mockClear();
    await engine.setPitch(-2);
    const calls=lastWorkletNode.port.postMessage.mock.calls.map((c:unknown[])=>c[0] as unknown[]);
    expect(calls.some((c:unknown[])=>c[1]==='configure')).toBe(true);
  });
  it('discontinuity() flushes processor, bypasses, and reapplies pitch', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    expect(engine.getStatus().status).toBe('applied');

    await engine.discontinuity();

    // After discontinuity, should be reapplied with same pitch
    const status = engine.getStatus();
    expect(status.status).toBe('applied');
    expect(status.semitones).toBe(3);

    // A discontinuity must use configure(explicit blockMs), whose upstream
    // implementation calls WASM _reset; active:false/true alone is not a flush.
    const configureCalls = lastWorkletNode.port.postMessage.mock.calls
      .map((c: unknown[]) => c[0] as unknown[]).filter((c: unknown[]) => c[1] === 'configure');
    expect(configureCalls.length).toBeGreaterThan(1);
    const scheduleCalls = findScheduleCalls(lastWorkletNode);
    const lastCall = scheduleCalls[scheduleCalls.length - 1];
    expect(lastCall[2].active).toBe(true);
    expect(lastCall[2].semitones).toBe(3);
  });

  it('can hold bypass across a seek or pause until explicitly resumed', async () => {
    const engine=PitchEngine.getOrCreate({processorUrl:'moz-extension://abc/processor.js'});
    await engine.captureElement(createFakeMedia('player')); await engine.setPitch(3);
    await (engine.discontinuity as (reapply?:boolean)=>Promise<void>)(false);
    expect(engine.getStatus()).toMatchObject({status:'bypassed',requestedSemitones:3,semitones:0});
    await engine.discontinuity();
    expect(engine.getStatus()).toMatchObject({status:'applied',semitones:3});
  });
  it('discontinuity() with zero requested stays bypassed', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    await engine.setPitch(0);
    expect(engine.getStatus().status).toBe('bypassed');

    await engine.discontinuity();

    const status = engine.getStatus();
    expect(status.status).toBe('bypassed');
    expect(status.semitones).toBe(0);
  });

  it('stale processor error from replaced stretch is ignored (identity guard)', async () => {
    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));
    await engine.setPitch(3);
    expect(engine.getStatus().status).toBe('applied');

    // Capture the old stretch's error callback before replacing
    const oldStretchError = lastWorkletNode.onprocessorerror;

    // Force the engine to create a new stretch by failing the current one
    // and then rebuilding. First, cause an error to tear down the stretch.
    // The error handler fires and disconnects the stretch.
    if (oldStretchError) {
      oldStretchError(new Event('processorerror'));
    }
    expect(engine.getStatus().status).toBe('error');

    // Now fix and retry — engine builds a new stretch
    const result = await engine.setPitch(3);
    expect(result.status).toBe('applied');

    // The new stretch has a different onprocessorerror
    const newStretchError = lastWorkletNode.onprocessorerror;
    expect(newStretchError).not.toBe(oldStretchError);

    // Fire the OLD error callback — engine's identity guard should ignore it
    // because this._stretch no longer points to the old instance
    if (oldStretchError) {
      oldStretchError(new Event('processorerror'));
    }

    // Status should still be 'applied' — the old error was ignored
    expect(engine.getStatus().status).toBe('applied');
  });

  it('rearms the page gesture retry after a rejected first gesture',async()=>{
    const page=new EventTarget();const addListener=vi.spyOn(page,'addEventListener');vi.stubGlobal('document',page);
    try {
      mockContext.state='suspended';
      mockContext.resume=vi.fn().mockRejectedValueOnce(new Error('initial block'))
        .mockRejectedValueOnce(new Error('first gesture still blocked'))
        .mockImplementation(async()=>{mockContext.state='running';});
      const engine=PitchEngine.getOrCreate({processorUrl:'moz-extension://abc/processor.js'});
      await engine.captureElement(createFakeMedia('player'));await engine.setPitch(3);
      page.dispatchEvent(new Event('pointerdown'));
      await vi.waitFor(()=>expect(mockContext.resume).toHaveBeenCalledTimes(2));
      await vi.waitFor(()=>expect(addListener).toHaveBeenCalledTimes(4));
      page.dispatchEvent(new Event('pointerdown'));
      await vi.waitFor(()=>expect(engine.getStatus().status).toBe('applied'));
    } finally {vi.unstubAllGlobals();}
  });
  it('bounds module loading before capturing the media element',async()=>{
    vi.useFakeTimers();
    try {
      let finishModule!:()=>void;
      mockContext.audioWorklet.addModule=vi.fn(()=>new Promise<void>(resolve=>{finishModule=resolve;}));
      const engine=PitchEngine.getOrCreate({processorUrl:'moz-extension://abc/processor.js'});
      await engine.captureElement(createFakeMedia('player'));
      const pending=engine.setPitch(3);
      await vi.advanceTimersByTimeAsync(12001);
      expect(engine.getStatus().status).toBe('error');
      expect(mockContext.createMediaElementSource).not.toHaveBeenCalled();
      await pending;
      finishModule(); await vi.advanceTimersByTimeAsync(0);
      expect(globalThis.AudioWorkletNode).not.toHaveBeenCalled();
    } finally {vi.useRealTimers();}
  });
  it('error from initial build resets build state so retry can succeed', async () => {
    // First build fails
    mockContext.audioWorklet.addModule = vi.fn().mockRejectedValue(new Error('CSP blocked'));

    const engine = PitchEngine.getOrCreate({ processorUrl: 'moz-extension://abc/processor.js', debug: false });
    await engine.captureElement(createFakeMedia('player'));

    const result1 = await engine.setPitch(3);
    expect(result1.status).toBe('error');

    // Now fix addModule and retry
    mockContext.audioWorklet.addModule = vi.fn().mockResolvedValue(undefined);

    const result2 = await engine.setPitch(3);
    expect(result2.status).toBe('applied');
    expect(result2.semitones).toBe(3);
  });
});