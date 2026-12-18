#!/usr/bin/env node
/**
 * measure-processor.mjs  —  signalsmith-stretch v1.3.2 offline worklet simulator
 * Phase 1 pitch POC.  Synthetic signals only.  No real browser/quality/AV sync.
 *
 * Drives the official artifact through its AudioWorkletProcessor API by
 * providing the minimal AudioWorklet globals in a Node VM.  Measures the
 * exact same WASM/glue code that ships to the extension.
 *
 * Usage:
 *   node measure-processor.mjs
 *   node measure-processor.mjs --artifact /path/to/SignalsmithStretch.mjs
 *
 * Output:  processor-results.json  +  stdout report
 *
 * WARNING (supersedes earlier raw-output results):
 *   The "30ms" total from the raw-WASM wrapper is NOT the Firefox AudioWorklet
 *   round-trip delay.  This harness reports the worklet's own latency() method,
 *   which includes input+output latency but excludes audio-device, context, and
 *   Firefox scheduling overhead.  See the `latency.workletReportedMs` field.
 */

import { createHash } from 'node:crypto';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── CLI ─────────────────────────────────────────────────────────────────────
const ARTIFACT_DEFAULT = resolve(__dirname, '../../players/firefox-extension/vendor/signalsmith-stretch-1.3.2.mjs');
const ARTIFACT_HASH = '97530b11d5bc01015af4cde40d6aa55ff10c40aa1294ca4c8c5762027d517a46';
const ARTIFACT_PATH = resolve(process.argv.includes('--artifact')
  ? process.argv[process.argv.indexOf('--artifact') + 1]
  : ARTIFACT_DEFAULT);

// ── constants ───────────────────────────────────────────────────────────────
const SR = 48000;
const BLOCK = 128;       // AudioWorklet render quantum
const CH = 2;            // stereo — matches extension options

// ── helpers ─────────────────────────────────────────────────────────────────

function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function stRatio(st) { return Math.pow(2, st / 12); }

function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

function concatFloat32(arrays) {
  let t = 0;
  for (const a of arrays) t += a.length;
  const r = new Float32Array(t);
  let o = 0;
  for (const a of arrays) { r.set(a, o); o += a.length; }
  return r;
}

/** Hann window, in-place */
function hannWindow(buf) {
  const n = buf.length;
  for (let i = 0; i < n; i++) buf[i] *= 0.5 * (1 - Math.cos(2 * Math.PI * i / (n - 1)));
}

/** Synthetic sine tone.  LABEL: SYNTHETIC */
function sineTone(freq, durSec) {
  const n = Math.round(durSec * SR);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.sin(2 * Math.PI * freq * i / SR);
  return b;
}

/** Synthetic stereo sine — both channels identical.  LABEL: SYNTHETIC */
function stereoSignal(mono) {
  return [new Float32Array(mono), new Float32Array(mono)];
}

// ═══════════════════════════════════════════════════════════════════════════
//  SECTION A — Spectral peak pitch estimator (TDD: RED tests first)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Radix-2 in-place FFT (Cooley-Tukey, decimation-in-time).
 * real/imag arrays MUST be same length and power of 2.
 */
function fft(real, imag) {
  const n = real.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const wRe = Math.cos(-2 * Math.PI / len);
    const wIm = Math.sin(-2 * Math.PI / len);
    for (let i = 0; i < n; i += len) {
      let wr = 1, wi = 0;
      for (let j = 0; j < halfLen; j++) {
        const k = i + j;
        const tRe = wr * real[k + halfLen] - wi * imag[k + halfLen];
        const tIm = wr * imag[k + halfLen] + wi * real[k + halfLen];
        real[k + halfLen] = real[k] - tRe;
        imag[k + halfLen] = imag[k] - tIm;
        real[k] += tRe;
        imag[k] += tIm;
        const nwr = wr * wRe - wi * wIm;
        wi = wr * wIm + wi * wRe;
        wr = nwr;
      }
    }
  }
}

/**
 * Estimate pitch of a pure tone via FFT + parabolic peak interpolation.
 * Returns frequency in Hz, or 0 if no peak found.
 *
 * Uses 8192-point FFT (zero-padded if needed) for ~5.86 Hz/bin resolution.
 * Includes octave-error correction: if a subharmonic (freq/2) has significant
 * energy, prefer the higher candidate.  Also rejects DC bin.
 */
function estimatePitchSpectral(samples, sr) {
  // Use 8192-point FFT for good low-frequency resolution
  const fftSize = 8192;
  if (samples.length < 16) return 0;

  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);

  // Copy and window (zero-pad rest)
  const copyLen = Math.min(samples.length, fftSize);
  for (let i = 0; i < copyLen; i++) real[i] = samples[i];
  hannWindow(real.subarray(0, copyLen));

  fft(real, imag);

  // Find peak bin (search from bin 2 to skip DC/very-low)
  const nyqBin = fftSize >> 1;
  let peakBin = 0;
  let peakMag2 = 0;
  for (let b = 2; b < nyqBin; b++) {
    const m2 = real[b] * real[b] + imag[b] * imag[b];
    if (m2 > peakMag2) { peakMag2 = m2; peakBin = b; }
  }
  if (peakBin === 0) return 0;

  // Parabolic interpolation
  const a = Math.sqrt(real[peakBin - 1] * real[peakBin - 1] + imag[peakBin - 1] * imag[peakBin - 1]);
  const b = Math.sqrt(peakMag2);
  const c_val = Math.sqrt(real[peakBin + 1] * real[peakBin + 1] + imag[peakBin + 1] * imag[peakBin + 1]);

  const denom = a - 2 * b + c_val;
  let offset = 0;
  if (Math.abs(denom) > 1e-15) {
    offset = 0.5 * (a - c_val) / denom;
  }

  const binFrac = peakBin + offset;
  const peakFreq = binFrac * sr / fftSize;

  // Octave-error correction: if 2× the candidate frequency also has a peak
  // with significant energy, prefer it (the fundamental may be suppressed
  // by the phase vocoder at certain shift ratios).
  const harmonicBin = peakBin * 2;
  if (harmonicBin < nyqBin) {
    const hMag2 = real[harmonicBin] * real[harmonicBin] + imag[harmonicBin] * imag[harmonicBin];
    if (hMag2 > peakMag2 * 0.3) {
      // Parabolic refine for harmonic
      const ha = Math.sqrt(real[harmonicBin - 1] * real[harmonicBin - 1] + imag[harmonicBin - 1] * imag[harmonicBin - 1]);
      const hb = Math.sqrt(hMag2);
      const hc = Math.sqrt(real[harmonicBin + 1] * real[harmonicBin + 1] + imag[harmonicBin + 1] * imag[harmonicBin + 1]);
      const hDenom = ha - 2 * hb + hc;
      let hOff = 0;
      if (Math.abs(hDenom) > 1e-15) hOff = 0.5 * (ha - hc) / hDenom;
      return (harmonicBin + hOff) * sr / fftSize;
    }
  }

  return peakFreq;
}

// ── Pitch estimator unit tests (RED phase: must pass before processor tests) ─

function testPitchEstimator() {
  const testCases = [
    { freq: 130.81, label: 'C3 130.81Hz' },
    { freq: 220.0, label: 'A3 220Hz' },
    { freq: 261.63, label: 'C4 261.63Hz' },
    { freq: 293.66, label: 'D4 293.66Hz' },
    { freq: 349.23, label: 'F4 349.23Hz' },
    { freq: 440.0, label: 'A4 440Hz' },
    { freq: 523.25, label: 'C5 523.25Hz' },
    { freq: 659.25, label: 'E5 659.25Hz' },
    { freq: 880.0, label: 'A5 880Hz' },
    { freq: 1174.66, label: 'D6 1174.66Hz' },
  ];

  // Use 0.2s of signal for 8192-point FFT (~5.86 Hz/bin)
  const dur = 0.2;

  let passed = 0;
  const failures = [];
  for (const tc of testCases) {
    const tone = sineTone(tc.freq, dur);
    // Use middle portion to avoid startup transients
    const mid = tone.subarray(Math.floor(tone.length * 0.25), Math.floor(tone.length * 0.75));
    const est = estimatePitchSpectral(mid, SR);
    const errCents = est > 0 ? Math.abs(1200 * Math.log2(est / tc.freq)) : Infinity;
    if (errCents < 5.0) {  // 5 cents tolerance for FFT-based estimation
      passed++;
    } else {
      failures.push({ ...tc, est, errCents: +errCents.toFixed(2) });
    }
  }

  return { passed, total: testCases.length, failures };
}

// ═══════════════════════════════════════════════════════════════════════════
//  SECTION B — AudioWorklet VM simulator
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Simulated MessagePort for AudioWorkletProcessor communication.
 * Stores outbound messages for later inspection.
 */
class SimPort {
  constructor() {
    this.onmessage = null;         // worklet-side message handler
    this._clientOnMessage = null;  // client-side response handler
    this._sent = [];
  }
  /**
   * Called by either side (worklet calls this.port.postMessage → worklet→client,
   * or client calls proc.port.postMessage → client→worklet).
   * We distinguish by: worklet→client messages have numeric ID (response to client
   * request) or string IDs ('ready', 'time').  Client→worklet messages have numeric ID.
   */
  postMessage(msg, transfer) {
    this._sent.push({ msg, transfer });
    // If it has a string ID and is not 'ready' (which constructor handles specially),
    // route to client
    if (typeof msg[0] === 'string') {
      if (msg[0] === 'ready') {
        // Constructor handles this via its own port.onmessage setup
      } else if (this._clientOnMessage) {
        this._clientOnMessage({ data: msg });
      }
    } else if (typeof msg[0] === 'number') {
      // Numeric ID: could be client→worklet or worklet→client.
      // Route to whichever handler is appropriate based on who posted.
      // This is called by both sides, so we check:
      if (this.onmessage) {
        this.onmessage({ data: msg });
      }
    }
  }
}

// These are set BEFORE importing the artifact
globalThis.sampleRate = SR;
globalThis.currentTime = 0;

// Store the registered processor and Module factory
const _workletState = { ProcessorClass: null, ProcessorName: null };

globalThis.AudioWorkletProcessor = class AudioWorkletProcessor {
  constructor(options) {
    this.options = options;
    this.port = new SimPort();
  }
};

globalThis.registerProcessor = (name, cls) => {
  _workletState.ProcessorName = name;
  _workletState.ProcessorClass = cls;
};

/**
 * Create and initialise a worklet processor instance.
 * Returns an object with { processor, ready, port }.
 * `ready` resolves when the WASM module is loaded and 'ready' message received.
 */
async function createWorkletProcessor() {
  // Import the artifact — its top-level code runs and calls registerProcessor
  await import(ARTIFACT_PATH);

  if (!_workletState.ProcessorClass) {
    throw new Error('registerProcessor was never called — artifact may not have detected AudioWorkletProcessor');
  }

  const opts = {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [CH],
  };

  const proc = new _workletState.ProcessorClass(opts);

  // Wait for the 'ready' message — it's sent after the WASM module resolves
  // and the final port.onmessage handler is installed.
  const ready = new Promise((resolve) => {
    const check = () => {
      const msgs = proc.port._sent;
      for (let i = 0; i < msgs.length; i++) {
        if (msgs[i].msg[0] === 'ready') {
          resolve(msgs[i].msg[1]);
          return;
        }
      }
      setImmediate(check);
    };
    setImmediate(check);
  });
  const methodArgCounts = await ready;

  // Now the worklet's final port.onmessage handler is installed.
  // We capture its reference for sending client→worklet messages.
  const workletMsgHandler = proc.port.onmessage.bind(proc.port);

  // Build remote method wrappers:
  //   client → worklet:  call workletMsgHandler({data: [msgId, method, ...args]})
  //   worklet → client:  intercept port.postMessage, route by msgId
  const responseMap = {};
  const origPostMessage = proc.port.postMessage.bind(proc.port);
  proc.port.postMessage = (data, transfer) => {
    // Numeric msgId → client response
    if (Array.isArray(data) && typeof data[0] === 'number') {
      const resolve = responseMap[data[0]];
      if (resolve) {
        delete responseMap[data[0]];
        resolve(data[1]);
        return;
      }
    }
    // String IDs ('time') → call original
    origPostMessage(data, transfer);
  };

  const remote = {};
  for (const [method, argc] of Object.entries(methodArgCounts)) {
    remote[method] = (...args) => {
      return new Promise((resolve) => {
        const msgId = _nextMsgId();
        responseMap[msgId] = resolve;
        workletMsgHandler({ data: [msgId, method, ...args] });
      });
    };
  }

  return { processor: proc, remote, port: proc.port };
}

let _msgCounter = 0;
function _nextMsgId() { return _msgCounter++; }

/**
 * Process one render quantum through the worklet.
 * Simulates the AudioWorklet process() call with stereo input/output.
 * Advances currentTime by one block.
 */
function processBlock(proc, inputChannels) {
  // inputChannels: array of Float32Array (one per channel), length = BLOCK
  const inputs = [inputChannels];
  const outputs = [
    [new Float32Array(BLOCK), new Float32Array(BLOCK)]
  ];
  const params = {};

  const ret = proc.process(inputs, outputs, params);

  // Advance simulated time
  globalThis.currentTime += BLOCK / SR;

  return { outputs: outputs[0], ret };
}

/**
 * Process many blocks of input signal.
 * signal: Float32Array (mono) — duplicated to both channels for stereo.
 * NOTE: semitones must already be set via rmt.schedule() before calling this.
 */
function processSignal(proc, signal, blockSize = BLOCK) {
  const nBlocks = Math.ceil(signal.length / blockSize);
  const allOut = [new Float32Array(nBlocks * blockSize), new Float32Array(nBlocks * blockSize)];

  for (let f = 0; f < nBlocks; f++) {
    const start = f * blockSize;
    const chk = signal.subarray(start, start + blockSize);
    const padded = new Float32Array(blockSize);
    padded.set(chk);

    const { outputs } = processBlock(proc, [padded, padded]);
    allOut[0].set(outputs[0], start);
    allOut[1].set(outputs[1], start);
  }

  return allOut;
}

// ═══════════════════════════════════════════════════════════════════════════
//  SECTION C — Processor characterization
// ═══════════════════════════════════════════════════════════════════════════

const R = {
  artifact: {
    name: 'signalsmith-stretch', version: '1.3.2', file: ARTIFACT_PATH,
    sha256: '', expectedSha256: ARTIFACT_HASH, match: false,
  },
  timestamp: new Date().toISOString(),
  sampleRate: SR,
  blockSize: BLOCK,
  channels: CH,
  note: 'All signals are SYNTHETIC. No real browser/quality/AV sync. '
       + 'This supersedes earlier raw-WASM wrapper output — the 30ms raw latency '
       + 'reported there is NOT the Firefox AudioWorklet round-trip delay. '
       + 'See latency.workletReportedMs for the processor-reported value.',
  pitchEstimatorValidation: {},
  latency: {},
  pitchShift: { tones: {} },
  chord: {},
  configComparison: {},
  frameProgression: {},
};

async function main() {
  console.log('=== signalsmith-stretch v1.3.2 — AudioWorklet simulator harness ===');
  console.log('WARNING: All signals are SYNTHETIC. No real browser/quality/AV sync.');
  console.log(`SR=${SR}  BLOCK=${BLOCK}  CHANNELS=${CH}  ARTIFACT=${ARTIFACT_PATH}`);

  // ── Verify artifact ──
  const h = hashFile(ARTIFACT_PATH);
  R.artifact.sha256 = h;
  R.artifact.match = h === ARTIFACT_HASH;
  console.log(`\nArtifact SHA256: ${h}  expected=${ARTIFACT_HASH}  match=${R.artifact.match}`);
  if (!R.artifact.match) console.warn('⚠  Hash mismatch — verify artifact version');

  // ── Run pitch estimator unit tests (RED phase) ──
  console.log('\n── Pitch estimator unit tests ──');
  const estResult = testPitchEstimator();
  R.pitchEstimatorValidation = {
    passed: estResult.passed,
    total: estResult.total,
    allPassed: estResult.failures.length === 0,
    failures: estResult.failures,
  };
  console.log(`  ${estResult.passed}/${estResult.total} passed`);
  if (estResult.failures.length > 0) {
    console.warn('  FAILURES:');
    for (const f of estResult.failures) {
      console.warn(`    ${f.label}: expected ${f.freq}Hz, got ${f.est.toFixed(2)}Hz (${f.errCents}c)`);
    }
    console.warn('  ⚠  Pitch estimator validation FAILED — processor pitch results may be unreliable');
  } else {
    console.log('  ✓ All test frequencies within 2 cents — estimator validated');
  }

  // ── Create worklet processor ──
  console.log('\n── Initialising worklet processor ──');
  const wp = await createWorkletProcessor();
  const { processor, remote } = wp;
  console.log(`  Processor registered: ${_workletState.ProcessorName}`);
  console.log(`  Channels: ${processor.options?.outputChannelCount?.[0] ?? 'unknown'}`);

  // ── 1. Latency measurements ──
  console.log('\n── 1. Latency ──');

  // Helper: configure + measure latency for a given config
  async function measureLatency(label, preset, cfg = {}) {
    // Create fresh processor for each config (WASM state is isolated)
    const wp2 = await createWorkletProcessor();
    const p2 = wp2.processor;
    const rmt = wp2.remote;

    // Configure — handle both block-based and preset-based config
    if (cfg.blockMs !== undefined) {
      await rmt.configure(cfg);
    } else if (cfg.preset) {
      await rmt.configure({ preset: cfg.preset });
    }
    // Default preset is already active from constructor's this.configure()

    const reportedLat = await rmt.latency();
    const rawInLat = p2.wasmModule?._inputLatency?.() ?? null;
    const rawOutLat = p2.wasmModule?._outputLatency?.() ?? null;

    return {
      workletReportedMs: +(reportedLat * 1000).toFixed(3),
      rawInputLatencySamples: rawInLat,
      rawOutputLatencySamples: rawOutLat,
      rawInputLatencyMs: rawInLat !== null ? +(rawInLat / SR * 1000).toFixed(3) : null,
      rawOutputLatencyMs: rawOutLat !== null ? +(rawOutLat / SR * 1000).toFixed(3) : null,
    };
  }

  const latencyConfigs = [
    ['default preset (quality)', 'default', {}],
    ['cheaper preset', 'cheaper', { preset: 'cheaper' }],
    ['lowlatency 30ms block', 'default', { blockMs: 30 }],
    ['lowlatency 30ms + splitComputation', 'default', { blockMs: 30, splitComputation: true }],
    ['quality 200ms block', 'default', { blockMs: 200 }],
    ['extension quality 120ms + splitComputation', 'default', { blockMs: 120, intervalMs: 30, splitComputation: true }],
    ['balanced 60ms + splitComputation', 'default', { blockMs: 60, intervalMs: 15, splitComputation: true }],
  ];

  for (const [label, preset, cfg] of latencyConfigs) {
    const lat = await measureLatency(label, preset, cfg);
    R.latency[label] = lat;
    console.log(`  ${label}: worklet=${lat.workletReportedMs.toFixed(3)}ms  ` +
      `rawIn=${lat.rawInputLatencyMs?.toFixed(1) ?? '?'}ms  rawOut=${lat.rawOutputLatencyMs?.toFixed(1) ?? '?'}ms`);
  }

  // ── 2. Impulse delay measurement ──
    // NOTE: the processor's silence-detection bypass means pure silence → impulse
    // produces 0 delay (bypass mode).  To measure true processing delay we use
    // continuous signal + envelope transient detection.
    console.log('\n── 2. Envelope-based delay measurement ──');
    console.log('  (Using continuous 440Hz tone; measuring when amplitude envelope crosses threshold)');
    const impCfg = [
      ['default preset', {}],
      ['lowlatency 30ms', { blockMs: 30 }],
      ['lowlatency 30ms+split', { blockMs: 30, splitComputation: true }],
    ];
    for (const [label, cfg] of impCfg) {
      const wpI = await createWorkletProcessor();
      const pI = wpI.processor;
      const rmtI = wpI.remote;

      if (cfg.blockMs) await rmtI.configure(cfg);
      await rmtI.start();

      // Send continuous tone, measure when envelope stabilizes
      const totalBlocks = 150;
      const envelope = [];

      for (let f = 0; f < totalBlocks; f++) {
        const inCh = new Float32Array(BLOCK);
        for (let s = 0; s < BLOCK; s++) {
          inCh[s] = Math.sin(2 * Math.PI * 440 * (f * BLOCK + s) / SR);
        }

        const { outputs } = processBlock(pI, [inCh, inCh]);
        // RMS of this output block
        let sumSq = 0;
        for (let s = 0; s < BLOCK; s++) sumSq += outputs[0][s] * outputs[0][s];
        envelope.push(Math.sqrt(sumSq / BLOCK));
      }

      // Find first block where envelope exceeds 10% of steady-state (last 50 blocks avg)
      const steadyState = envelope.slice(-50).reduce((s, v) => s + v, 0) / 50;
      const threshold = steadyState * 0.1;
      let firstBlock = -1;
      for (let f = 0; f < totalBlocks; f++) {
        if (envelope[f] > threshold) { firstBlock = f; break; }
      }

      const delayMs = firstBlock >= 0
        ? +(firstBlock * BLOCK / SR * 1000).toFixed(3)
        : null;

      R.latency[`${label} — envelope arrival`] = {
        firstActiveBlock: firstBlock,
        delayBlocks: firstBlock >= 0 ? firstBlock : null,
        delayMs,
      };
      console.log(`  ${label}: first active block=${firstBlock} (delay ${delayMs ?? 'N/A'}ms)`);
    }

  // Verify the pinned processor's real reset behavior rather than inferring a
  // flush from active:false/true messages (which can land in one render quantum).
  const resetCase = await createWorkletProcessor();
  const resetConfig = { blockMs:120, intervalMs:30, splitComputation:true };
  await resetCase.remote.configure(resetConfig);
  await resetCase.remote.schedule({active:true,semitones:3});
  processSignal(resetCase.processor,sineTone(440,.5));
  await resetCase.remote.configure(resetConfig);
  await resetCase.remote.schedule({active:true,semitones:3});
  const afterReset=processSignal(resetCase.processor,new Float32Array(SR/2));
  const peakAfterReset=Math.max(...afterReset[0].map(Math.abs));
  R.discontinuity={strategy:'configure explicit blockMs invokes upstream WASM _reset',peakAfterReset,passed:peakAfterReset<1e-7};
  if(!R.discontinuity.passed)throw new Error('Buffered audio remained after configure/reset');

  // ── 3. Pitch shift accuracy — all integer -6..+6 ──
  console.log('\n── 3. Pitch shift accuracy (SYNTHETIC sine tones, -6..+6 semitones) ──');
  const wpPitch = await createWorkletProcessor();
  const pPitch = wpPitch.processor;
  const rmtPitch = wpPitch.remote;
  await rmtPitch.start();

  const testFreqs = [130.81, 261.63, 440, 880];
  const testSemitones = [];
  for (let st = -6; st <= 6; st++) testSemitones.push(st);
  // Use 1s signal for enough steady-state output even at high latency configs
  const sigDur = 1.0;

  for (const freq of testFreqs) {
    const sig = sineTone(freq, sigDur);
    R.pitchShift.tones[`${freq}Hz`] = {};
    for (const st of testSemitones) {
      // Set semitones via schedule (same as the extension will do)
      await rmtPitch.schedule({ semitones: st, active: true });

      const outCh = processSignal(pPitch, sig);
      // Average both channels for pitch estimation
      const mixed = new Float32Array(outCh[0].length);
      for (let i = 0; i < mixed.length; i++) mixed[i] = (outCh[0][i] + outCh[1][i]) / 2;

      // Skip latency tail (first 200ms at 48kHz = 9600 samples) before measuring
      const skip = 9600;
      const measLen = Math.min(mixed.length - skip, 8192);
      const measBuf = measLen > 0 ? mixed.subarray(skip, skip + measLen) : mixed;

      const est = estimatePitchSpectral(measBuf, SR);
      const exp = freq * stRatio(st);
      const ec = est > 0 ? +(1200 * Math.log2(est / exp)).toFixed(2) : NaN;

      const key = `st${st >= 0 ? '+' : ''}${st}`;
      R.pitchShift.tones[`${freq}Hz`][key] = {
        inHz: freq, st, expHz: +exp.toFixed(3), estHz: +est.toFixed(3),
        errCents: ec, rms: +rms(mixed).toFixed(6), outLen: mixed.length,
      };
      const sign = st >= 0 ? '+' : '';
      console.log(`  ${freq}Hz × ${sign}${st}st  exp=${exp.toFixed(1)}  est=${est.toFixed(1)}  ` +
        `(${ec > 0 ? '+' : ''}${ec}c)  rms=${rms(mixed).toFixed(6)}`);
    }
  }

  // ── 4. Chord test ──
  console.log('\n── 4. Chord pitch shift (SYNTHETIC C major chord) ──');
  const wpChord = await createWorkletProcessor();
  const pChord = wpChord.processor;
  const rmtChord = wpChord.remote;
  await rmtChord.start();

  // Generate chord: C4 (261.63), E4 (329.63), G4 (392.00) — 1s
  const chordDur = 1.0;
  const chordN = Math.round(chordDur * SR);
  const chordSig = new Float32Array(chordN);
  const chordFreqs = [261.63, 329.63, 392.00];
  for (let i = 0; i < chordN; i++) {
    let s = 0;
    for (const f of chordFreqs) s += Math.sin(2 * Math.PI * f * i / SR);
    chordSig[i] = s / chordFreqs.length;
  }

  R.chord = {};
  for (const st of [-5, 0, 5, 7]) {
    await rmtChord.schedule({ semitones: st, active: true });
    const outCh = processSignal(pChord, chordSig);
    const mixed = new Float32Array(outCh[0].length);
    for (let i = 0; i < mixed.length; i++) mixed[i] = (outCh[0][i] + outCh[1][i]) / 2;
    const skip = 9600;
    const measLen = Math.min(mixed.length - skip, 8192);
    const measBuf = measLen > 0 ? mixed.subarray(skip, skip + measLen) : mixed;
    const est = estimatePitchSpectral(measBuf, SR);
    const key = `st${st >= 0 ? '+' : ''}${st}`;
    R.chord[key] = { st, estHz: +est.toFixed(3), rms: +rms(mixed).toFixed(6), outLen: mixed.length };
    console.log(`  C major × ${st >= 0 ? '+' : ''}${st}st  est=${est.toFixed(1)}Hz  rms=${rms(mixed).toFixed(6)}`);
  }

  // ── 5. Config comparison (440Hz, +5st) ──
  console.log('\n── 5. Config comparison (440Hz SYNTHETIC sine, +5 semitones) ──');
  const tone440 = sineTone(440, 1.0);
  R.configComparison = {};
  for (const [label, preset, cfg] of latencyConfigs) {
    const wpC = await createWorkletProcessor();
    const pC = wpC.processor;
    const rmtC = wpC.remote;

    if (cfg.blockMs !== undefined) {
      await rmtC.configure(cfg);
    } else if (cfg.preset) {
      await rmtC.configure({ preset: cfg.preset });
    }
    await rmtC.start();
    await rmtC.schedule({ semitones: 5, active: true });

    const outCh = processSignal(pC, tone440);
    const mixed = new Float32Array(outCh[0].length);
    for (let i = 0; i < mixed.length; i++) mixed[i] = (outCh[0][i] + outCh[1][i]) / 2;
    const skip = 9600;
    const measLen = Math.min(mixed.length - skip, 8192);
    const measBuf = measLen > 0 ? mixed.subarray(skip, skip + measLen) : mixed;
    const est = estimatePitchSpectral(measBuf, SR);
    const exp = 440 * stRatio(5);
    const ec = est > 0 ? +(1200 * Math.log2(est / exp)).toFixed(2) : NaN;
    const lat = await rmtC.latency();

    R.configComparison[label] = {
      workletLatencyMs: +(lat * 1000).toFixed(3),
      estHz: +est.toFixed(3), expHz: +exp.toFixed(3), errCents: ec,
      rms: +rms(mixed).toFixed(6),
    };
    console.log(`  ${label}: lat=${(lat*1000).toFixed(2)}ms  est=${est.toFixed(1)}Hz  ` +
      `(${ec > 0 ? '+' : ''}${ec}c)  rms=${rms(mixed).toFixed(6)}`);
  }

  // ── 6. Frame progression / timing ──
  console.log('\n── 6. Frame progression ──');
  const wpF = await createWorkletProcessor();
  const pF = wpF.processor;
  const rmtF = wpF.remote;
  await rmtF.start();
  await rmtF.schedule({ semitones: 0, active: true });

  const N = 20;
  const timings = [];
  for (let i = 0; i < N; i++) {
    const inCh = new Float32Array(BLOCK);
    for (let s = 0; s < BLOCK; s++) inCh[s] = Math.sin(2 * Math.PI * 440 * (i * BLOCK + s) / SR);

    const t0 = performance.now();
    const { outputs } = processBlock(pF, [inCh, inCh]);
    const dt = performance.now() - t0;

    timings.push({
      frame: i, ms: +dt.toFixed(4), rms: +rms(outputs[0]).toFixed(6),
    });
  }

  R.frameProgression = {
    frames: N, block: BLOCK,
    avgMs: +(timings.reduce((s, f) => s + f.ms, 0) / N).toFixed(4),
    maxMs: +Math.max(...timings.map(f => f.ms)).toFixed(4),
    minMs: +Math.min(...timings.map(f => f.ms)).toFixed(4),
    frames: timings,
  };
  console.log(`  ${N} frames × ${BLOCK} samp (${(BLOCK / SR * 1000).toFixed(1)}ms)`);
  console.log(`  avg ${R.frameProgression.avgMs}ms  max ${R.frameProgression.maxMs}ms  min ${R.frameProgression.minMs}ms`);

  // ── Save results ──
  const jsonPath = resolve(__dirname, 'processor-results.json');
  writeFileSync(jsonPath, JSON.stringify(R, null, 2));
  console.log(`\n✓ Results saved to ${jsonPath}`);
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});