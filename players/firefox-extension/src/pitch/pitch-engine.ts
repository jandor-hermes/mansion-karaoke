/**
 * pitch-engine.ts — MAIN-world audio graph, source cache, routing, lifecycle.
 *
 * Singleton via Symbol.for('@vkara/pitch-engine') so the instance persists
 * across independently reevaluated bundles (extension reload/update).
 *
 * Lifecycle:
 *   - No nonzero request: leave native audio untouched.
 *   - First nonzero: init worklet, resume context, capture element.
 *   - Zero/ad/error: bypass source -> destination directly; disconnect wet path
 *     to prevent buffered audio tail from old processor state.
 *   - Processor failure: bypass and report error; disconnect worklet.
 *   - Never close context that has captured elements.
 *   - discontinuity() flushes processor buffers and reapplies current request.
 */

import {
  clampSemitones,
  isActiveRequest,
  type PitchEngineStatus,
  type PitchStatus,
} from './pitch-messages';
import { StretchNode, type StretchConfig } from './stretch-node';

// Experimental prototype default, NOT a production quality/sync acceptance.
// Real Firefox reports ~38 ms for this profile; listening and AV checks remain.
const DEFAULT_STRETCH_CONFIG: StretchConfig = {
  blockMs: 30,
  intervalMs: 7.5,
  splitComputation: true,
};

const CONTEXT_RESUME_TIMEOUT_MS = 5000;
const ADD_MODULE_TIMEOUT_MS = 12000;

const ENGINE_KEY = Symbol.for('@vkara/pitch-engine');

export type PitchEngineOptions = {
  processorUrl: string;
  stretchConfig?: StretchConfig;
  debug?: boolean;
};

/** Accept only proper extension protocol URLs. Reject http/https. */
function isExtensionUrl(url: string): boolean {
  return url.startsWith('moz-extension://')
    || url.startsWith('chrome-extension://')
    || url.startsWith('safari-web-extension://');
}

export class PitchEngine {
  private _ctx: AudioContext | null = null;
  private _sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private _stretch: StretchNode | null = null;
  /** Direct bypass connection: source -> destination (never through compressor). */
  private _bypassGain: GainNode | null = null;
  /** Active path: source -> stretch -> gain/limiter -> destination. */
  private _activeGain: GainNode | null = null;
  private _limiter: DynamicsCompressorNode | null = null;
  private _capturedElement: HTMLMediaElement | null = null;
  private _processorUrl: string;
  private _stretchConfig: StretchConfig;
  private _debug: boolean;

  private _generation = 0;
  private _requestedSemitones = 0;
  private _needsReset = false;
  private _appliedSemitones = 0;
  private _status: PitchStatus = 'bypassed';
  private _contextState: string = 'closed';
  private _sampleRate: number | null = null;
  private _processorLatencyMs: number | null = null;
  private _buildInProgress = false;
  /** Promise that resolves when the current _ensureGraph build completes. */
  private _buildPromise: Promise<void> | null = null;
  private _resolveBuild: (() => void) | null = null;
  private _rejectBuild: ((err: Error) => void) | null = null;
  private _lastAdState: boolean = false;
  private _addModuleTimeout: ReturnType<typeof setTimeout> | null = null;
  private _resumeTimeout: ReturnType<typeof setTimeout> | null = null;
  private _retryPointerHandler: (() => void) | null = null;

  private constructor(options: PitchEngineOptions) {
    if (!isExtensionUrl(options.processorUrl)) {
      throw new Error(`[pitch-engine] processor URL must use extension protocol: ${options.processorUrl}`);
    }
    this._processorUrl = options.processorUrl;
    this._stretchConfig = { ...DEFAULT_STRETCH_CONFIG, ...options.stretchConfig };
    this._debug = options.debug ?? false;
  }

  static getOrCreate(options: PitchEngineOptions): PitchEngine {
    let inst = (globalThis as any)[ENGINE_KEY] as PitchEngine | undefined;
    if (!inst) {
      inst = new PitchEngine(options);
      (globalThis as any)[ENGINE_KEY] = inst;
    }
    return inst;
  }

  static get instance(): PitchEngine | null {
    return ((globalThis as any)[ENGINE_KEY] as PitchEngine) ?? null;
  }

  getStatus(): PitchEngineStatus {
    return {
      status: this._status,
      semitones: this._appliedSemitones,
      requestedSemitones: this._requestedSemitones,
      processorLatencyMs: this._processorLatencyMs,
      contextState: this._contextState,
      sampleRate: this._sampleRate,
    };
  }

  get capturedElement(): HTMLMediaElement | null {
    return this._capturedElement;
  }

  /**
   * Notify engine about ad state changes. Guards against repeated calls with
   * the same value. Bumps generation so stale applies are ignored.
   */
  async setAdShowing(showing: boolean): Promise<void> {
    if (showing === this._lastAdState) return;
    this._lastAdState = showing;
    const gen = ++this._generation;

    if (showing && this._capturedElement) {
      this._needsReset = true;
      this._disconnectWetPath();
      this._routeBypass();
      this._status = 'ad';
      this._appliedSemitones = 0;
    } else if (!showing && this._capturedElement && isActiveRequest(this._requestedSemitones)) {
      await this._apply(this._requestedSemitones, gen);
    }
  }

  async setPitch(semitones: number): Promise<PitchEngineStatus> {
    const clamped = clampSemitones(semitones);
    this._requestedSemitones = clamped;
    const gen = ++this._generation;

    if (!isActiveRequest(clamped)) {
      this._needsReset = true;
      this._disconnectWetPath();
      this._routeBypass();
      this._appliedSemitones = 0;
      this._status = 'bypassed';
      return this.getStatus();
    }

    if (this._lastAdState) {
      this._status = 'ad';
      return this.getStatus();
    }

    return this._apply(clamped, gen);
  }

  /** Capture a media element into the graph. Bumps generation. */
  async captureElement(element: HTMLMediaElement): Promise<void> {
    if (element === this._capturedElement) return;
    const gen = ++this._generation;

    if (this._capturedElement) {
      this._needsReset = true;
      this._disconnectWetPath();
      this._routeElementBypass(this._capturedElement);
    }

    this._capturedElement = element;
    this._appliedSemitones = 0;
    this._status = 'bypassed';

    if (isActiveRequest(this._requestedSemitones) && !this._lastAdState) {
      await this._apply(this._requestedSemitones, gen);
    }
  }

  /** Release element. Bumps generation to invalidate any in-flight apply. */
  releaseElement(): void {
    ++this._generation;
    this._needsReset = true;
    if (this._capturedElement) {
      this._disconnectWetPath();
      this._routeElementBypass(this._capturedElement);
    }
    this._capturedElement = null;
    this._appliedSemitones = 0;
    this._status = 'bypassed';
    this._requestedSemitones = 0;
  }

  /**
   * discontinuity(): Called by parent after seek/ad transition.
   * Invalidates in-flight applies, bypasses, flushes processor buffers,
   * and reapplies current requested pitch if active.
   * Retains requested pitch so parent can call before+after seek.
   */
  async discontinuity(reapply = true): Promise<void> {
    const gen = ++this._generation;
    this._disconnectWetPath();
    this._routeBypass();
    this._appliedSemitones = 0;
    this._status = 'bypassed';

    // The pinned processor's configure(explicit blockMs) invokes WASM _reset.
    // Toggling schedule.active merely feeds silence; it is NOT a buffer reset.
    this._needsReset = true;

    // Reapply after the discontinuity has finished, never while paused/seeking.
    if (reapply && isActiveRequest(this._requestedSemitones) && this._capturedElement && !this._lastAdState) {
      await this._apply(this._requestedSemitones, gen);
    }
  }

  /** Dispose on real document unload. */
  dispose(): void {
    this._clearTimers();
    this._removeRetryHandler();
    this._disconnectWetPath();
    this._stretch?.disconnect();
    this._stretch = null;
    if (this._ctx && this._ctx.state !== 'closed') {
      this._ctx.close().catch(() => {});
    }
    this._ctx = null;
    this._sources = new WeakMap();
    this._capturedElement = null;
    this._appliedSemitones = 0;
    this._status = 'bypassed';
    if ((globalThis as any)[ENGINE_KEY] === this) {
      (globalThis as any)[ENGINE_KEY] = undefined;
    }
  }

  // ---- Internal ----

  private async _apply(semitones: number, gen?: number): Promise<PitchEngineStatus> {
    const generation = gen ?? ++this._generation;

    try {
      const graphState = await this._ensureGraph();
      if (generation !== this._generation) return this.getStatus();

      if (graphState === 'suspended') {
        this._status = 'waiting-for-gesture';
        return this.getStatus();
      }

      if (!this._ctx || !this._stretch || !this._stretch.connected) {
        throw new Error('Audio graph not available');
      }
      if (!this._capturedElement) {
        throw new Error('No captured element');
      }

      if (this._needsReset) {
        await this._stretch.configure(this._stretchConfig);
        if (generation !== this._generation) return this.getStatus();
        this._needsReset = false;
      }

      await this._ensureElementCaptured(this._capturedElement);
      if (generation !== this._generation) return this.getStatus();

      // Set semitones on worklet (includes active:true)
      await this._stretch.setSemitones(semitones);
      if (generation !== this._generation) return this.getStatus();

      // Route through processor — disconnect bypass, connect active
      this._routeActive();

      this._appliedSemitones = semitones;
      this._status = 'applied';
    } catch (error) {
      if (this._debug) console.debug('[pitch-engine] apply failed', error);
      if (generation === this._generation) {
        this._status = 'error';
        this._appliedSemitones = 0;
        this._disconnectWetPath();
        this._routeBypass(); // never close context, just bypass
      }
    }

    return this.getStatus();
  }

  /** Ensure the audio graph is built and running. Returns 'ready' or 'suspended'. */
  private async _ensureGraph(): Promise<'ready' | 'suspended'> {
    // If another build is in progress, await the build promise.
    // The build completes the full graph even if generation changed mid-build,
    // so the graph is usable afterward.
    if (this._buildInProgress && this._buildPromise) {
      try {
        await this._buildPromise;
      } catch {
        // Build failed; retry below
      }
      // Builder already fully initialized everything; check if graph is usable
      if (this._ctx?.state === 'running' && this._stretch?.connected) return 'ready';
      if (this._ctx?.state === 'suspended') return 'suspended';
    }

    if (this._ctx && this._ctx.state !== 'closed' && this._stretch?.connected) {
      if (this._ctx.state === 'suspended') {
        this._status = 'waiting-for-gesture';
        try {
          await this._resumeContext();
          if ((this._ctx?.state as AudioContextState) === 'running') return 'ready';
        } catch {
          return 'suspended';
        }
      }
      return 'ready';
    }

    this._buildInProgress = true;
    this._buildPromise = new Promise<void>((resolve, reject) => {
      this._resolveBuild = resolve;
      this._rejectBuild = reject;
    });

    try {
      if (!this._ctx) {
        this._ctx = new AudioContext();
        this._contextState = this._ctx.state;
        this._sampleRate = this._ctx.sampleRate;

        this._ctx.onstatechange = () => {
          if (!this._ctx) return;
          this._contextState = this._ctx.state;
          if (this._ctx.state === 'suspended' && this._status !== 'bypassed') {
            this._status = 'waiting-for-gesture';
            this._installRetryHandler();
          }
          if (this._ctx.state === 'running') {
            // During build: mark pending reapply instead of calling _apply
            // (which would bump generation and cancel the original build)
            if (!this._buildInProgress) {
              if (isActiveRequest(this._requestedSemitones) && this._capturedElement && !this._lastAdState) {
                void this._apply(this._requestedSemitones);
              }
            }
          }
        };
      }

      try {
        await this._resumeContext();
      } catch {
        this._status = 'waiting-for-gesture';
        this._finishBuild();
        this._installRetryHandler();
        return 'suspended';
      }

      if (this._ctx.state !== 'running') {
        this._status = 'waiting-for-gesture';
        this._finishBuild();
        this._installRetryHandler();
        return 'suspended';
      }

      // Build bypass path: source -> bypassGain -> destination
      this._bypassGain = this._ctx.createGain();
      this._bypassGain.gain.value = 1.0;
      this._bypassGain.connect(this._ctx.destination);

      // Build active path: source -> stretch -> gain -> limiter -> destination
      this._activeGain = this._ctx.createGain();
      this._activeGain.gain.value = 1.0;

      this._limiter = this._ctx.createDynamicsCompressor();
      this._limiter.threshold.value = -1;
      this._limiter.knee.value = 0;
      this._limiter.ratio.value = 20;
      this._limiter.attack.value = 0.002;
      this._limiter.release.value = 0.1;

      this._activeGain.connect(this._limiter);
      this._limiter.connect(this._ctx.destination);

      // Create stretch node with processor error handler
      this._stretch = new StretchNode();
      const currentStretch = this._stretch;
      currentStretch.onProcessorError = (event: Event) => {
        if (this._debug) console.debug('[pitch-engine] processor error event', event.type);
        // Guard: only react if this exact stretch instance is still the active one.
        // A stale error from a replaced/destroyed node must not tear down the newer processor.
        if (this._stretch !== currentStretch) return;
        this._disconnectWetPath();
        this._stretch?.disconnect();
        this._stretch = null;
        if (this._capturedElement) {
          this._routeBypass();
        }
        this._status = 'error';
        this._appliedSemitones = 0;
      };

      try {
        await Promise.race([
          currentStretch.connect(this._ctx, this._processorUrl, this._stretchConfig),
          new Promise<never>((_, reject) => {
            this._addModuleTimeout = setTimeout(() => reject(new Error('Pitch processor startup timed out')), ADD_MODULE_TIMEOUT_MS);
          }),
        ]);
      } finally {
        if (this._addModuleTimeout) { clearTimeout(this._addModuleTimeout); this._addModuleTimeout = null; }
      }

      try {
        const secs = await this._stretch.latency();
        this._processorLatencyMs = Math.round(secs * 1000);
      } catch {
        this._processorLatencyMs = null;
      }

      this._finishBuild();
      return 'ready';
    } catch (error) {
      if (this._debug) console.debug('[pitch-engine] graph build failed', error);
      this._disconnectWetPath();
      this._stretch?.disconnect();
      this._stretch = null;
      this._finishBuild(error as Error);
      throw error;
    }
  }

  /** Mark build complete, resolving/rejecting the build promise. */
  private _finishBuild(err?: Error): void {
    this._buildInProgress = false;
    if (err && this._rejectBuild) {
      this._rejectBuild(err);
    } else if (this._resolveBuild) {
      this._resolveBuild();
    }
    // Catch any unhandled rejection on the build promise (e.g. no concurrent
    // caller awaiting it when the build failed)
    if (this._buildPromise) {
      this._buildPromise.catch(() => {});
    }
    this._buildPromise = null;
    this._resolveBuild = null;
    this._rejectBuild = null;
  }

  private async _resumeContext(): Promise<void> {
    if (!this._ctx || this._ctx.state === 'running') return;
    this._status = 'waiting-for-gesture';

    const timeout = new Promise<never>((_, reject) => {
      this._resumeTimeout = setTimeout(
        () => reject(new Error('Context resume timed out')),
        CONTEXT_RESUME_TIMEOUT_MS,
      );
    });

    try {
      await Promise.race([this._ctx.resume(), timeout]);
      this._contextState = this._ctx?.state ?? 'closed';
      if ((this._ctx?.state as AudioContextState) === 'running') {
        this._status = this._appliedSemitones !== 0 ? 'applied' : 'bypassed';
        this._removeRetryHandler();
      }
    } catch {
      this._contextState = this._ctx?.state ?? 'closed';
      throw new Error(`AudioContext resume failed (state: ${this._contextState})`);
    } finally {
      if (this._resumeTimeout) { clearTimeout(this._resumeTimeout); this._resumeTimeout = null; }
    }
  }

  private _installRetryHandler(): void {
    if (this._retryPointerHandler || typeof document === 'undefined') return;
    this._retryPointerHandler = () => {
      this._removeRetryHandler();
      if (this._ctx?.state === 'suspended') {
        void this._resumeContext().then(() => {
          if (this._ctx?.state === 'running' && isActiveRequest(this._requestedSemitones) && this._capturedElement) {
            void this._apply(this._requestedSemitones);
          }
        }).catch(() => { this._installRetryHandler(); });
      }
    };
    document.addEventListener('pointerdown', this._retryPointerHandler, { once: true });
    document.addEventListener('keydown', this._retryPointerHandler, { once: true });
  }

  private _removeRetryHandler(): void {
    if (this._retryPointerHandler && typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', this._retryPointerHandler);
      document.removeEventListener('keydown', this._retryPointerHandler);
      this._retryPointerHandler = null;
    }
  }

  private async _ensureElementCaptured(element: HTMLMediaElement): Promise<void> {
    if (!this._ctx) throw new Error('No AudioContext');
    if (this._sources.has(element)) return;

    try {
      const source = this._ctx.createMediaElementSource(element);
      this._sources.set(element, source);
      // Default: route through bypass gain -> destination
      source.connect(this._bypassGain!);
    } catch (error) {
      throw new Error(`Failed to capture media element: ${(error as Error).message}`);
    }
  }

  /**
   * Disconnect wet (stretch) output from active path.
   * Prevents buffered audio tail from old processor state reaching destination.
   */
  private _disconnectWetPath(): void {
    if (this._stretch?.connected) {
      this._stretch.disconnectOutput();
    }
  }

  /** Route captured source through the stretch worklet (active path). */
  private _routeActive(): void {
    if (!this._stretch?.node || !this._capturedElement) return;
    const source = this._sources.get(this._capturedElement);
    if (!source) return;

    // Disconnect source from everything
    try { source.disconnect(); } catch { /* ok */ }

    // Connect source -> stretch -> activeGain -> limiter -> destination
    source.connect(this._stretch.node);
    this._stretch.node.connect(this._activeGain!);
  }

  /** Route source directly to destination (bypass, no compressor). */
  private _routeBypass(): void {
    if (!this._capturedElement) return;
    this._routeElementBypass(this._capturedElement);
  }

  private _routeElementBypass(element: HTMLMediaElement): void {
    const source = this._sources.get(element);
    if (!source) return;

    try { source.disconnect(); } catch { /* ok */ }
    // Bypass connects source -> bypassGain -> destination (no compressor)
    source.connect(this._bypassGain!);
  }

  private _clearTimers(): void {
    if (this._addModuleTimeout) { clearTimeout(this._addModuleTimeout); this._addModuleTimeout = null; }
    if (this._resumeTimeout) { clearTimeout(this._resumeTimeout); this._resumeTimeout = null; }
  }
}