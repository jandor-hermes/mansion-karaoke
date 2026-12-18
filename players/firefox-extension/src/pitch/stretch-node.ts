/**
 * stretch-node.ts — independent thin wrapper around Signalsmith Stretch port protocol.
 *
 * Protocol (from SignalsmithStretch.mjs v1.3.2):
 *   postMessage([id, method, arg1, ...])   — request
 *   onmessage([id, result])                — response
 *   onmessage(['ready', {methodName: n}])  — init notification
 *
 * Processor AudioWorklet registration name: 'signalsmith-stretch'
 * (confirmed in upstream source: `registerWorkletProcessor(Module, "signalsmith-stretch")`).
 */

const START_TIMEOUT_MS = 10000;
const CALL_TIMEOUT_MS = 5000;

export type StretchConfig = {
  blockMs?: number;
  intervalMs?: number;
  splitComputation?: boolean;
};

export type ScheduleOptions = {
  semitones?: number;
  active?: boolean;
  output?: number;
};

export class StretchNode {
  private _node: AudioWorkletNode | null = null;
  private _disposed = false;
  private _requestId = 0;
  private _pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private _callTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private _ready: Promise<void>;
  private _readyResolve!: () => void;
  private _readyReject!: (e: Error) => void;
  private _latencySeconds = 0;
  private _onProcessorError: ((event: Event) => void) | null = null;

  constructor() {
    this._ready = new Promise((resolve, reject) => {
      this._readyResolve = resolve;
      this._readyReject = reject;
    });
    // Cancellation can precede the ready await while addModule is pending.
    void this._ready.catch(() => {});
  }

  set onProcessorError(cb: ((event: Event) => void) | null) {
    this._onProcessorError = cb;
  }

  async connect(
    audioContext: AudioContext,
    processorUrl: string,
    config?: StretchConfig,
  ): Promise<this> {
    if (this._node) throw new Error('StretchNode already connected');

    await audioContext.audioWorklet.addModule(processorUrl);
    if (this._disposed) throw new Error('StretchNode initialization cancelled');
    const node = new AudioWorkletNode(audioContext, 'signalsmith-stretch', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 2,
      outputChannelCount: [2],
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    });

    this._node = node;
    this._setupPort(node);

    const timer = setTimeout(() => {
      this._readyReject(new Error('Signalsmith worklet ready handshake timed out'));
    }, START_TIMEOUT_MS);

    try {
      await this._ready;
    } finally {
      clearTimeout(timer);
    }

    if (config) await this.configure(config);
    return this;
  }

  get node(): AudioWorkletNode | null { return this._node; }
  get connected(): boolean { return this._node !== null; }

  async latency(): Promise<number> {
    const result = await this._call('latency');
    this._latencySeconds = result as number;
    return this._latencySeconds;
  }

  async configure(config: StretchConfig): Promise<void> {
    await this._call('configure', config);
  }

  /**
   * Schedule a change. For live-input mode the processor ignores rate/input/loop;
   * we must set active:true explicitly or the worklet outputs silence.
   */
  async schedule(options: ScheduleOptions): Promise<void> {
    await this._call('schedule', { active: true, ...options });
  }

  /** Set transposition and ensure processing is active. */
  async setSemitones(semitones: number): Promise<void> {
    await this.schedule({ semitones, active: true });
  }


  /** Disconnect and settle all pending calls. */
  disconnect(): void {
    this._disposed = true;
    if (this._node) {
      try { this._node.disconnect(); } catch { /* ok */ }
      this._node.port.close?.();
    }
    this._node = null;
    this._readyReject(new Error('StretchNode disconnected'));
    this._rejectPending(new Error('StretchNode disconnected'));
  }

  /** Disconnect only the output from downstream nodes (preserve port messaging). */
  disconnectOutput(): void {
    if (this._node) {
      try { this._node.disconnect(); } catch { /* ok */ }
    }
  }

  private _rejectPending(err: Error): void {
    for (const [id, pending] of this._pending) {
      const timer = this._callTimers.get(id);
      if (timer) clearTimeout(timer);
      pending.reject(err);
    }
    this._pending.clear();
    this._callTimers.clear();
  }

  private _setupPort(node: AudioWorkletNode): void {
    node.port.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (!Array.isArray(data)) return;
      const [id, value] = data;

      if (id === 'ready') {
        this._readyResolve();
        return;
      }

      const pending = this._pending.get(id as number);
      if (pending) {
        this._pending.delete(id as number);
        const timer = this._callTimers.get(id as number);
        if (timer) clearTimeout(timer);
        this._callTimers.delete(id as number);
        pending.resolve(value);
      }
    };

    node.onprocessorerror = (event: Event) => {
      const error = new Error('Signalsmith processor error');
      this._readyReject(error);
      this._rejectPending(error);
      this._onProcessorError?.(event);
    };
  }

  private _call(method: string, ...args: unknown[]): Promise<unknown> {
    const node = this._node;
    if (!node) return Promise.reject(new Error('StretchNode not connected'));

    return new Promise((resolve, reject) => {
      const id = ++this._requestId;
      this._pending.set(id, { resolve, reject });
      const timer = setTimeout(() => {
        this._pending.delete(id);
        this._callTimers.delete(id);
        reject(new Error(`StretchNode call "${method}" timed out`));
      }, CALL_TIMEOUT_MS);
      this._callTimers.set(id, timer);
      node.port.postMessage([id, method, ...args]);
    });
  }
}