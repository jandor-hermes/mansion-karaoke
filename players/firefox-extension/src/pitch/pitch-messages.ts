/**
 * pitch-messages.ts — side-effect-free validated message/status types for pitch POC.
 * Phase 1 only: extension-local debug controls, no server/queue protocol.
 */

/** Requested semitone transposition, clamped -6..+6 integer. */
export const SEMITONE_MIN = -6;
export const SEMITONE_MAX = 6;

export type PitchRequest = {
  semitones: number; // integer, clamped to SEMITONE_MIN..SEMITONE_MAX
};

export type PitchStatus =
  | 'bypassed'         // pitch=0 or no active song; native path
  | 'pending'          // nonzero requested, graph building
  | 'applied'          // nonzero active on the audio graph
  | 'waiting-for-gesture' // context suspended, needs user gesture
  | 'ad'               // advertisement playing, bypassed
  | 'error';           // processor or graph failure

/** Status reported by the engine for the current managed element. */
export type PitchEngineStatus = {
  status: PitchStatus;
  semitones: number;       // what's actually applied (0 = bypassed)
  requestedSemitones: number; // what was last requested
  processorLatencyMs: number | null; // from processor.latency() if available
  contextState: string;    // AudioContext.state
  sampleRate: number | null; // AudioContext.sampleRate
};

export function clampSemitones(value: number): number {
  if (!Number.isFinite(value) || !Number.isInteger(value)) return 0;
  if (value < SEMITONE_MIN) return SEMITONE_MIN;
  if (value > SEMITONE_MAX) return SEMITONE_MAX;
  return value;
}

export function isActiveRequest(value: number): boolean {
  return clampSemitones(value) !== 0;
}