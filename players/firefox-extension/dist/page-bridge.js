"use strict";
(() => {
  // src/load-video.ts
  var YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
  function parseLoadVideoCommand(value) {
    if (!value || typeof value !== "object") return null;
    const candidate = value;
    if (candidate.type !== "loadVideo" || typeof candidate.videoId !== "string" || !YOUTUBE_VIDEO_ID.test(candidate.videoId)) return null;
    if (typeof candidate.position !== "number" || !Number.isFinite(candidate.position) || candidate.position < 0) return null;
    return { type: "loadVideo", videoId: candidate.videoId, position: candidate.position };
  }

  // src/loudness.ts
  function trackLoudness(playerResponse, videoId) {
    const response = playerResponse;
    if (response?.videoDetails?.videoId !== videoId) return null;
    const audio = response.playerConfig?.audioConfig;
    for (const value of [audio?.trackAbsoluteLoudnessLkfs, audio?.perceptualLoudnessDb]) {
      if (typeof value === "number" && Number.isFinite(value)) return value;
    }
    return null;
  }
  function serveTrackLoudness(node, channel, getPlayerResponse) {
    node.addEventListener(`karaoke-loudness-request-${channel}`, () => {
      const videoId = node.dataset.karaokeLoudnessRequest ?? "";
      let lufs = null;
      try {
        lufs = trackLoudness(getPlayerResponse(), videoId);
      } catch {
      }
      node.dataset.karaokeLoudnessResponse = JSON.stringify({ videoId, lufs });
    });
  }

  // src/playability.ts
  function unplayableReason(playerResponse, loadedVideoId, videoId) {
    if (loadedVideoId && loadedVideoId !== videoId) return null;
    const response = playerResponse;
    if (response?.videoDetails?.videoId !== void 0 && response.videoDetails.videoId !== videoId) return null;
    const status = response?.playabilityStatus?.status;
    if (typeof status !== "string" || status === "OK") return null;
    const reason = response?.playabilityStatus?.reason;
    return typeof reason === "string" && reason.trim() ? reason.trim() : "This video cannot be played";
  }
  function serveUnplayableReason(node, channel, getPlayer) {
    node.addEventListener(`karaoke-playability-request-${channel}`, () => {
      const videoId = node.dataset.karaokePlayabilityRequest ?? "";
      let reason = null;
      try {
        const player = getPlayer();
        reason = unplayableReason(player.response, player.videoId, videoId);
      } catch {
      }
      node.dataset.karaokePlayabilityResponse = JSON.stringify({ videoId, reason });
    });
  }

  // src/pitch/pitch-messages.ts
  var SEMITONE_MIN = -6;
  var SEMITONE_MAX = 6;
  function clampSemitones(value) {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return 0;
    if (value < SEMITONE_MIN) return SEMITONE_MIN;
    if (value > SEMITONE_MAX) return SEMITONE_MAX;
    return value;
  }
  function isActiveRequest(value) {
    return clampSemitones(value) !== 0;
  }

  // src/pitch/stretch-node.ts
  var START_TIMEOUT_MS = 1e4;
  var CALL_TIMEOUT_MS = 5e3;
  var StretchNode = class {
    constructor() {
      this._node = null;
      this._disposed = false;
      this._requestId = 0;
      this._pending = /* @__PURE__ */ new Map();
      this._callTimers = /* @__PURE__ */ new Map();
      this._latencySeconds = 0;
      this._onProcessorError = null;
      this._ready = new Promise((resolve, reject) => {
        this._readyResolve = resolve;
        this._readyReject = reject;
      });
      void this._ready.catch(() => {
      });
    }
    set onProcessorError(cb) {
      this._onProcessorError = cb;
    }
    async connect(audioContext, processorUrl, config) {
      if (this._node) throw new Error("StretchNode already connected");
      await audioContext.audioWorklet.addModule(processorUrl);
      if (this._disposed) throw new Error("StretchNode initialization cancelled");
      const node = new AudioWorkletNode(audioContext, "signalsmith-stretch", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 2,
        outputChannelCount: [2],
        channelCountMode: "explicit",
        channelInterpretation: "speakers"
      });
      this._node = node;
      this._setupPort(node);
      const timer = setTimeout(() => {
        this._readyReject(new Error("Signalsmith worklet ready handshake timed out"));
      }, START_TIMEOUT_MS);
      try {
        await this._ready;
      } finally {
        clearTimeout(timer);
      }
      if (config) await this.configure(config);
      return this;
    }
    get node() {
      return this._node;
    }
    get connected() {
      return this._node !== null;
    }
    async latency() {
      const result = await this._call("latency");
      this._latencySeconds = result;
      return this._latencySeconds;
    }
    async configure(config) {
      await this._call("configure", config);
    }
    /**
     * Schedule a change. For live-input mode the processor ignores rate/input/loop;
     * we must set active:true explicitly or the worklet outputs silence.
     */
    async schedule(options) {
      await this._call("schedule", { active: true, ...options });
    }
    /** Set transposition and ensure processing is active. */
    async setSemitones(semitones) {
      await this.schedule({ semitones, active: true });
    }
    /** Disconnect and settle all pending calls. */
    disconnect() {
      this._disposed = true;
      if (this._node) {
        try {
          this._node.disconnect();
        } catch {
        }
        this._node.port.close?.();
      }
      this._node = null;
      this._readyReject(new Error("StretchNode disconnected"));
      this._rejectPending(new Error("StretchNode disconnected"));
    }
    /** Disconnect only the output from downstream nodes (preserve port messaging). */
    disconnectOutput() {
      if (this._node) {
        try {
          this._node.disconnect();
        } catch {
        }
      }
    }
    _rejectPending(err) {
      for (const [id, pending] of this._pending) {
        const timer = this._callTimers.get(id);
        if (timer) clearTimeout(timer);
        pending.reject(err);
      }
      this._pending.clear();
      this._callTimers.clear();
    }
    _setupPort(node) {
      node.port.onmessage = (event) => {
        const data = event.data;
        if (!Array.isArray(data)) return;
        const [id, value] = data;
        if (id === "ready") {
          this._readyResolve();
          return;
        }
        const pending = this._pending.get(id);
        if (pending) {
          this._pending.delete(id);
          const timer = this._callTimers.get(id);
          if (timer) clearTimeout(timer);
          this._callTimers.delete(id);
          pending.resolve(value);
        }
      };
      node.onprocessorerror = (event) => {
        const error = new Error("Signalsmith processor error");
        this._readyReject(error);
        this._rejectPending(error);
        this._onProcessorError?.(event);
      };
    }
    _call(method, ...args) {
      const node = this._node;
      if (!node) return Promise.reject(new Error("StretchNode not connected"));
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
  };

  // src/pitch/pitch-engine.ts
  var DEFAULT_STRETCH_CONFIG = {
    blockMs: 60,
    intervalMs: 15,
    splitComputation: true
  };
  var CONTEXT_RESUME_TIMEOUT_MS = 5e3;
  var ADD_MODULE_TIMEOUT_MS = 12e3;
  var ENGINE_KEY = /* @__PURE__ */ Symbol.for("@vkara/pitch-engine");
  function isExtensionUrl(url) {
    return url.startsWith("moz-extension://") || url.startsWith("chrome-extension://") || url.startsWith("safari-web-extension://");
  }
  var PitchEngine = class _PitchEngine {
    constructor(options) {
      this._ctx = null;
      this._sources = /* @__PURE__ */ new WeakMap();
      this._stretch = null;
      /** Direct bypass connection: source -> destination (never through compressor). */
      this._bypassGain = null;
      /** Active path: source -> stretch -> gain/limiter -> destination. */
      this._activeGain = null;
      this._limiter = null;
      this._capturedElement = null;
      this._generation = 0;
      this._requestedSemitones = 0;
      this._needsReset = false;
      this._appliedSemitones = 0;
      this._status = "bypassed";
      this._contextState = "closed";
      this._sampleRate = null;
      this._processorLatencyMs = null;
      this._buildInProgress = false;
      /** Promise that resolves when the current _ensureGraph build completes. */
      this._buildPromise = null;
      this._resolveBuild = null;
      this._rejectBuild = null;
      this._lastAdState = false;
      this._addModuleTimeout = null;
      this._resumeTimeout = null;
      this._retryPointerHandler = null;
      if (!isExtensionUrl(options.processorUrl)) {
        throw new Error(`[pitch-engine] processor URL must use extension protocol: ${options.processorUrl}`);
      }
      this._processorUrl = options.processorUrl;
      this._stretchConfig = { ...DEFAULT_STRETCH_CONFIG, ...options.stretchConfig };
      this._debug = options.debug ?? false;
    }
    static getOrCreate(options) {
      let inst = globalThis[ENGINE_KEY];
      if (!inst) {
        inst = new _PitchEngine(options);
        globalThis[ENGINE_KEY] = inst;
      }
      return inst;
    }
    static get instance() {
      return globalThis[ENGINE_KEY] ?? null;
    }
    getStatus() {
      return {
        status: this._status,
        semitones: this._appliedSemitones,
        requestedSemitones: this._requestedSemitones,
        processorLatencyMs: this._processorLatencyMs,
        contextState: this._contextState,
        sampleRate: this._sampleRate
      };
    }
    get capturedElement() {
      return this._capturedElement;
    }
    /**
     * Notify engine about ad state changes. Guards against repeated calls with
     * the same value. Bumps generation so stale applies are ignored.
     */
    async setAdShowing(showing) {
      if (showing === this._lastAdState) return;
      this._lastAdState = showing;
      const gen = ++this._generation;
      if (showing && this._capturedElement) {
        this._needsReset = true;
        this._disconnectWetPath();
        this._routeBypass();
        this._status = "ad";
        this._appliedSemitones = 0;
      } else if (!showing && this._capturedElement && isActiveRequest(this._requestedSemitones)) {
        await this._apply(this._requestedSemitones, gen);
      }
    }
    async setPitch(semitones) {
      const clamped = clampSemitones(semitones);
      this._requestedSemitones = clamped;
      const gen = ++this._generation;
      if (!isActiveRequest(clamped)) {
        this._needsReset = true;
        this._disconnectWetPath();
        this._routeBypass();
        this._appliedSemitones = 0;
        this._status = "bypassed";
        return this.getStatus();
      }
      if (this._lastAdState) {
        this._status = "ad";
        return this.getStatus();
      }
      return this._apply(clamped, gen);
    }
    /** Capture a media element into the graph. Bumps generation. */
    async captureElement(element) {
      if (element === this._capturedElement) return;
      const gen = ++this._generation;
      if (this._capturedElement) {
        this._needsReset = true;
        this._disconnectWetPath();
        this._routeElementBypass(this._capturedElement);
      }
      this._capturedElement = element;
      this._appliedSemitones = 0;
      this._status = "bypassed";
      if (isActiveRequest(this._requestedSemitones) && !this._lastAdState) {
        await this._apply(this._requestedSemitones, gen);
      }
    }
    /** Release element. Bumps generation to invalidate any in-flight apply. */
    releaseElement() {
      ++this._generation;
      this._needsReset = true;
      if (this._capturedElement) {
        this._disconnectWetPath();
        this._routeElementBypass(this._capturedElement);
      }
      this._capturedElement = null;
      this._appliedSemitones = 0;
      this._status = "bypassed";
      this._requestedSemitones = 0;
    }
    /**
     * discontinuity(): Called by parent after seek/ad transition.
     * Invalidates in-flight applies, bypasses, flushes processor buffers,
     * and reapplies current requested pitch if active.
     * Retains requested pitch so parent can call before+after seek.
     */
    async discontinuity(reapply = true) {
      const gen = ++this._generation;
      this._disconnectWetPath();
      this._routeBypass();
      this._appliedSemitones = 0;
      this._status = "bypassed";
      this._needsReset = true;
      if (reapply && isActiveRequest(this._requestedSemitones) && this._capturedElement && !this._lastAdState) {
        await this._apply(this._requestedSemitones, gen);
      }
    }
    /** Dispose on real document unload. */
    dispose() {
      this._clearTimers();
      this._removeRetryHandler();
      this._disconnectWetPath();
      this._stretch?.disconnect();
      this._stretch = null;
      if (this._ctx && this._ctx.state !== "closed") {
        this._ctx.close().catch(() => {
        });
      }
      this._ctx = null;
      this._sources = /* @__PURE__ */ new WeakMap();
      this._capturedElement = null;
      this._appliedSemitones = 0;
      this._status = "bypassed";
      if (globalThis[ENGINE_KEY] === this) {
        globalThis[ENGINE_KEY] = void 0;
      }
    }
    // ---- Internal ----
    async _apply(semitones, gen) {
      const generation = gen ?? ++this._generation;
      try {
        const graphState = await this._ensureGraph();
        if (generation !== this._generation) return this.getStatus();
        if (graphState === "suspended") {
          this._status = "waiting-for-gesture";
          return this.getStatus();
        }
        if (!this._ctx || !this._stretch || !this._stretch.connected) {
          throw new Error("Audio graph not available");
        }
        if (!this._capturedElement) {
          throw new Error("No captured element");
        }
        if (this._needsReset) {
          await this._stretch.configure(this._stretchConfig);
          if (generation !== this._generation) return this.getStatus();
          this._needsReset = false;
        }
        await this._ensureElementCaptured(this._capturedElement);
        if (generation !== this._generation) return this.getStatus();
        await this._stretch.setSemitones(semitones);
        if (generation !== this._generation) return this.getStatus();
        this._routeActive();
        this._appliedSemitones = semitones;
        this._status = "applied";
      } catch (error) {
        if (this._debug) console.debug("[pitch-engine] apply failed", error);
        if (generation === this._generation) {
          this._status = "error";
          this._appliedSemitones = 0;
          this._disconnectWetPath();
          this._routeBypass();
        }
      }
      return this.getStatus();
    }
    /** Ensure the audio graph is built and running. Returns 'ready' or 'suspended'. */
    async _ensureGraph() {
      if (this._buildInProgress && this._buildPromise) {
        try {
          await this._buildPromise;
        } catch {
        }
        if (this._ctx?.state === "running" && this._stretch?.connected) return "ready";
        if (this._ctx?.state === "suspended") return "suspended";
      }
      if (this._ctx && this._ctx.state !== "closed" && this._stretch?.connected) {
        if (this._ctx.state === "suspended") {
          this._status = "waiting-for-gesture";
          try {
            await this._resumeContext();
            if (this._ctx?.state === "running") return "ready";
          } catch {
            return "suspended";
          }
        }
        return "ready";
      }
      this._buildInProgress = true;
      this._buildPromise = new Promise((resolve, reject) => {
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
            if (this._ctx.state === "suspended" && this._status !== "bypassed") {
              this._status = "waiting-for-gesture";
              this._installRetryHandler();
            }
            if (this._ctx.state === "running") {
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
          this._status = "waiting-for-gesture";
          this._finishBuild();
          this._installRetryHandler();
          return "suspended";
        }
        if (this._ctx.state !== "running") {
          this._status = "waiting-for-gesture";
          this._finishBuild();
          this._installRetryHandler();
          return "suspended";
        }
        this._bypassGain = this._ctx.createGain();
        this._bypassGain.gain.value = 1;
        this._bypassGain.connect(this._ctx.destination);
        this._activeGain = this._ctx.createGain();
        this._activeGain.gain.value = 1;
        this._limiter = this._ctx.createDynamicsCompressor();
        this._limiter.threshold.value = -1;
        this._limiter.knee.value = 0;
        this._limiter.ratio.value = 20;
        this._limiter.attack.value = 2e-3;
        this._limiter.release.value = 0.1;
        this._activeGain.connect(this._limiter);
        this._limiter.connect(this._ctx.destination);
        this._stretch = new StretchNode();
        const currentStretch = this._stretch;
        currentStretch.onProcessorError = (event) => {
          if (this._debug) console.debug("[pitch-engine] processor error event", event.type);
          if (this._stretch !== currentStretch) return;
          this._disconnectWetPath();
          this._stretch?.disconnect();
          this._stretch = null;
          if (this._capturedElement) {
            this._routeBypass();
          }
          this._status = "error";
          this._appliedSemitones = 0;
        };
        try {
          await Promise.race([
            currentStretch.connect(this._ctx, this._processorUrl, this._stretchConfig),
            new Promise((_, reject) => {
              this._addModuleTimeout = setTimeout(() => reject(new Error("Pitch processor startup timed out")), ADD_MODULE_TIMEOUT_MS);
            })
          ]);
        } finally {
          if (this._addModuleTimeout) {
            clearTimeout(this._addModuleTimeout);
            this._addModuleTimeout = null;
          }
        }
        try {
          const secs = await this._stretch.latency();
          this._processorLatencyMs = Math.round(secs * 1e3);
        } catch {
          this._processorLatencyMs = null;
        }
        this._finishBuild();
        return "ready";
      } catch (error) {
        if (this._debug) console.debug("[pitch-engine] graph build failed", error);
        this._disconnectWetPath();
        this._stretch?.disconnect();
        this._stretch = null;
        this._finishBuild(error);
        throw error;
      }
    }
    /** Mark build complete, resolving/rejecting the build promise. */
    _finishBuild(err) {
      this._buildInProgress = false;
      if (err && this._rejectBuild) {
        this._rejectBuild(err);
      } else if (this._resolveBuild) {
        this._resolveBuild();
      }
      if (this._buildPromise) {
        this._buildPromise.catch(() => {
        });
      }
      this._buildPromise = null;
      this._resolveBuild = null;
      this._rejectBuild = null;
    }
    async _resumeContext() {
      if (!this._ctx || this._ctx.state === "running") return;
      this._status = "waiting-for-gesture";
      const timeout = new Promise((_, reject) => {
        this._resumeTimeout = setTimeout(
          () => reject(new Error("Context resume timed out")),
          CONTEXT_RESUME_TIMEOUT_MS
        );
      });
      try {
        await Promise.race([this._ctx.resume(), timeout]);
        this._contextState = this._ctx?.state ?? "closed";
        if (this._ctx?.state === "running") {
          this._status = this._appliedSemitones !== 0 ? "applied" : "bypassed";
          this._removeRetryHandler();
        }
      } catch {
        this._contextState = this._ctx?.state ?? "closed";
        throw new Error(`AudioContext resume failed (state: ${this._contextState})`);
      } finally {
        if (this._resumeTimeout) {
          clearTimeout(this._resumeTimeout);
          this._resumeTimeout = null;
        }
      }
    }
    _installRetryHandler() {
      if (this._retryPointerHandler || typeof document === "undefined") return;
      this._retryPointerHandler = () => {
        this._removeRetryHandler();
        if (this._ctx?.state === "suspended") {
          void this._resumeContext().then(() => {
            if (this._ctx?.state === "running" && isActiveRequest(this._requestedSemitones) && this._capturedElement) {
              void this._apply(this._requestedSemitones);
            }
          }).catch(() => {
            this._installRetryHandler();
          });
        }
      };
      document.addEventListener("pointerdown", this._retryPointerHandler, { once: true });
      document.addEventListener("keydown", this._retryPointerHandler, { once: true });
    }
    _removeRetryHandler() {
      if (this._retryPointerHandler && typeof document !== "undefined") {
        document.removeEventListener("pointerdown", this._retryPointerHandler);
        document.removeEventListener("keydown", this._retryPointerHandler);
        this._retryPointerHandler = null;
      }
    }
    async _ensureElementCaptured(element) {
      if (!this._ctx) throw new Error("No AudioContext");
      if (this._sources.has(element)) return;
      try {
        const source = this._ctx.createMediaElementSource(element);
        this._sources.set(element, source);
        source.connect(this._bypassGain);
      } catch (error) {
        throw new Error(`Failed to capture media element: ${error.message}`);
      }
    }
    /**
     * Disconnect wet (stretch) output from active path.
     * Prevents buffered audio tail from old processor state reaching destination.
     */
    _disconnectWetPath() {
      if (this._stretch?.connected) {
        this._stretch.disconnectOutput();
      }
    }
    /** Route captured source through the stretch worklet (active path). */
    _routeActive() {
      if (!this._stretch?.node || !this._capturedElement) return;
      const source = this._sources.get(this._capturedElement);
      if (!source) return;
      try {
        source.disconnect();
      } catch {
      }
      source.connect(this._stretch.node);
      this._stretch.node.connect(this._activeGain);
    }
    /** Route source directly to destination (bypass, no compressor). */
    _routeBypass() {
      if (!this._capturedElement) return;
      this._routeElementBypass(this._capturedElement);
    }
    _routeElementBypass(element) {
      const source = this._sources.get(element);
      if (!source) return;
      try {
        source.disconnect();
      } catch {
      }
      source.connect(this._bypassGain);
    }
    _clearTimers() {
      if (this._addModuleTimeout) {
        clearTimeout(this._addModuleTimeout);
        this._addModuleTimeout = null;
      }
      if (this._resumeTimeout) {
        clearTimeout(this._resumeTimeout);
        this._resumeTimeout = null;
      }
    }
  };

  // src/page-bridge.ts
  var retained = (before, adapter) => before != null && adapter.getFullscreenElement() === before;
  function syncYouTubeMetadata(documentLike, title) {
    documentLike.title = `${title} - YouTube`;
    for (const selector of [
      "h1.ytd-watch-metadata yt-formatted-string",
      "h1.title yt-formatted-string",
      ".ytp-fullscreen-metadata .ytPlayerOverlayVideoDetailsRendererTitle .ytAttributedStringHost"
    ]) {
      const node = documentLike.querySelector(selector);
      if (node) node.textContent = title;
    }
    documentLike.querySelector('meta[property="og:title"]')?.setAttribute?.("content", title);
  }
  async function waitFor(adapter, predicate, attempts) {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (predicate()) return true;
      await adapter.wait(100);
    }
    return predicate();
  }
  async function loadVideoInPage(raw, adapter, attempts = 20) {
    const command = parseLoadVideoCommand(raw);
    if (!command) return { ok: false, videoId: "", fullscreenRetained: false, error: "invalid command" };
    const fullscreen = adapter.getFullscreenElement();
    const routeDispatched = adapter.getVideoId() !== command.videoId && adapter.dispatchNavigate(command.videoId, command.position);
    if (routeDispatched && await waitFor(adapter, () => {
      try {
        return new URL(adapter.getHref()).searchParams.get("v") === command.videoId && adapter.getVideoId() === command.videoId;
      } catch {
        return false;
      }
    }, attempts)) {
      await adapter.syncMetadata(command.videoId);
      return { ok: true, mode: "yt-navigate", videoId: command.videoId, fullscreenRetained: retained(fullscreen, adapter) };
    }
    if (adapter.loadVideoById(command.videoId, command.position) && await waitFor(adapter, () => adapter.getVideoId() === command.videoId, attempts)) {
      adapter.replaceWatchUrl(command.videoId);
      await adapter.syncMetadata(command.videoId);
      return { ok: true, mode: "player-api", videoId: command.videoId, fullscreenRetained: retained(fullscreen, adapter) };
    }
    return { ok: false, videoId: command.videoId, fullscreenRetained: retained(fullscreen, adapter), error: "same-document load was not verified" };
  }
  function installPageBridge() {
    const script = document.currentScript;
    const channel = script?.dataset.karaokeChannel;
    const nodeId = script?.dataset.karaokeNode;
    if (!channel || !/^[A-Za-z0-9_-]+$/.test(channel) || !nodeId) return;
    const node = document.getElementById(nodeId);
    if (!node) return;
    const player = () => document.getElementById("movie_player");
    const adapter = {
      dispatchNavigate(videoId) {
        const manager = document.querySelector("ytd-navigation-manager");
        if (!manager) return false;
        manager.dispatchEvent(new CustomEvent("yt-navigate", { bubbles: true, composed: true, detail: {
          endpoint: { commandMetadata: { webCommandMetadata: { pageType: "WEB_PAGE_TYPE_WATCH", url: `/watch?v=${videoId}` } }, watchEndpoint: { videoId } }
        } }));
        return true;
      },
      getVideoId: () => player()?.getVideoData?.().video_id,
      getHref: () => location.href,
      loadVideoById(videoId, position) {
        const method = player()?.loadVideoById;
        if (typeof method !== "function") return false;
        method.call(player(), { videoId, startSeconds: position });
        return true;
      },
      replaceWatchUrl(videoId) {
        history.replaceState(history.state, "", `/watch?v=${videoId}`);
      },
      async syncMetadata(videoId) {
        let data = player()?.getVideoData?.();
        for (let attempt = 0; attempt < 20 && (data?.video_id !== videoId || !data?.title); attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          data = player()?.getVideoData?.();
        }
        if (data?.video_id !== videoId || !data.title) return;
        syncYouTubeMetadata(document, data.title);
      },
      getFullscreenElement: () => document.fullscreenElement,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    };
    serveTrackLoudness(node, channel, () => player()?.getPlayerResponse?.());
    serveUnplayableReason(node, channel, () => ({ response: player()?.getPlayerResponse?.(), videoId: adapter.getVideoId() }));
    node.addEventListener(`karaoke-load-request-${channel}`, () => {
      void (async () => {
        try {
          const envelope = JSON.parse(node.dataset.karaokeRequest ?? "null");
          if (!envelope || typeof envelope.requestId !== "string" || typeof envelope.videoId !== "string" || !YOUTUBE_VIDEO_ID.test(envelope.videoId)) return;
          const command = { type: "loadVideo", videoId: envelope.videoId, position: Number(envelope.position) };
          const result = await loadVideoInPage(command, adapter);
          node.dataset.karaokeResponse = JSON.stringify({ requestId: envelope.requestId, result });
          node.dispatchEvent(new Event(`karaoke-load-response-${channel}`));
        } catch {
        }
      })();
    });
  }
  var _pitchScript = typeof document !== "undefined" ? document.currentScript : null;
  var _pitchBaseUrl = _pitchScript?.src ? _pitchScript.src.substring(0, _pitchScript.src.lastIndexOf("/") + 1) : "";
  var _pitchChannel = _pitchScript?.dataset.karaokeChannel ?? "";
  var _pitchNodeId = _pitchScript?.dataset.karaokeNode ?? "";
  function serializeEngineStatus(s, requestId) {
    return {
      requestId: requestId ?? null,
      contextState: s.contextState,
      sampleRate: s.sampleRate,
      status: s.status,
      semitones: s.semitones,
      requestedSemitones: s.requestedSemitones,
      processorLatencyMs: s.processorLatencyMs
    };
  }
  function installPitchEngine() {
    if (!_pitchBaseUrl || !_pitchChannel || !_pitchNodeId) return;
    const processorUrl = `${_pitchBaseUrl}signalsmith-processor.js`;
    const node = document.getElementById(_pitchNodeId);
    if (!node) return;
    if (!/^(moz-extension|chrome-extension|safari-web-extension):\/\//i.test(processorUrl)) {
      return;
    }
    const engine = PitchEngine.getOrCreate({ processorUrl, debug: false });
    const playerEl = () => document.getElementById("movie_player");
    const checkAd = () => {
      const el = playerEl();
      const showing = el?.classList.contains("ad-showing") || el?.classList.contains("ad-interrupting") || false;
      engine.setAdShowing(showing);
    };
    const adObserver = new MutationObserver(checkAd);
    const startAdWatch = () => {
      const el = playerEl();
      if (el) adObserver.observe(el, { attributes: true, attributeFilter: ["class"] });
    };
    startAdWatch();
    const domObserver = new MutationObserver(() => {
      startAdWatch();
      checkAd();
    });
    domObserver.observe(document.documentElement, { childList: true, subtree: true });
    const videoEl = () => document.querySelector("video");
    const captureCurrentVideo = () => {
      const el = videoEl();
      if (el && el !== engine.capturedElement) {
        engine.captureElement(el);
      }
    };
    captureCurrentVideo();
    const videoObserver = new MutationObserver(() => captureCurrentVideo());
    videoObserver.observe(document.documentElement, { childList: true, subtree: true });
    const mediaLifecycle = (event) => {
      const element = videoEl();
      if (!element || event.target !== element || !engine.getStatus().requestedSemitones) return;
      if (event.type === "ended") {
        engine.releaseElement();
        return;
      }
      const reapply = (event.type === "playing" || event.type === "seeked") && !element.paused && !element.seeking;
      void engine.discontinuity(reapply);
    };
    const mediaEvents = ["pause", "playing", "seeking", "seeked", "emptied", "loadstart", "ended"];
    for (const type of mediaEvents) document.addEventListener(type, mediaLifecycle, true);
    const cleanupKey = /* @__PURE__ */ Symbol.for("@vkara/pitch-bridge-cleanup");
    const registry = globalThis;
    registry[cleanupKey]?.();
    registry[cleanupKey] = () => {
      adObserver.disconnect();
      domObserver.disconnect();
      videoObserver.disconnect();
      for (const type of mediaEvents) document.removeEventListener(type, mediaLifecycle, true);
      engine.releaseElement();
    };
    node.addEventListener(`karaoke-pitch-request-${_pitchChannel}`, () => {
      void (async () => {
        try {
          const envelope = JSON.parse(node.dataset.karaokePitchRequest ?? "null");
          if (!envelope || typeof envelope.semitones !== "number") return;
          captureCurrentVideo();
          await engine.setPitch(clampSemitones(envelope.semitones));
          node.dataset.karaokePitchResponse = JSON.stringify(
            serializeEngineStatus(engine.getStatus(), envelope.requestId)
          );
          node.dispatchEvent(new Event(`karaoke-pitch-response-${_pitchChannel}`));
        } catch {
        }
      })();
    });
    node.addEventListener(`karaoke-pitch-inspect-${_pitchChannel}`, () => {
      const envelope = JSON.parse(node.dataset.karaokePitchRequest ?? "null");
      node.dataset.karaokePitchResponse = JSON.stringify(
        serializeEngineStatus(engine.getStatus(), envelope?.requestId ?? void 0)
      );
      node.dispatchEvent(new Event(`karaoke-pitch-response-${_pitchChannel}`));
    });
  }
  if (typeof document !== "undefined") {
    installPageBridge();
    installPitchEngine();
  }
})();
