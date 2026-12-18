import { describe, expect, it } from 'vitest';
import {
  clampSemitones,
  isActiveRequest,
  PitchEngineStatus,
  PitchRequest,
  PitchStatus,
  SEMITONE_MIN,
  SEMITONE_MAX,
} from '../src/pitch/pitch-messages';

describe('pitch-messages', () => {
  describe('clampSemitones', () => {
    it('returns the value for in-range integers', () => {
      expect(clampSemitones(0)).toBe(0);
      expect(clampSemitones(3)).toBe(3);
      expect(clampSemitones(-4)).toBe(-4);
      expect(clampSemitones(SEMITONE_MAX)).toBe(6);
      expect(clampSemitones(SEMITONE_MIN)).toBe(-6);
    });

    it('clamps values above max', () => {
      expect(clampSemitones(7)).toBe(6);
      expect(clampSemitones(99)).toBe(6);
    });

    it('clamps values below min', () => {
      expect(clampSemitones(-7)).toBe(-6);
      expect(clampSemitones(-20)).toBe(-6);
    });

    it('returns 0 for non-integers', () => {
      expect(clampSemitones(1.5)).toBe(0);
      expect(clampSemitones(-0.5)).toBe(0);
    });

    it('returns 0 for NaN and Infinity', () => {
      expect(clampSemitones(NaN)).toBe(0);
      expect(clampSemitones(Infinity)).toBe(0);
      expect(clampSemitones(-Infinity)).toBe(0);
    });
  });

  describe('isActiveRequest', () => {
    it('returns false for 0', () => {
      expect(isActiveRequest(0)).toBe(false);
    });

    it('returns true for nonzero in-range values', () => {
      expect(isActiveRequest(1)).toBe(true);
      expect(isActiveRequest(-1)).toBe(true);
      expect(isActiveRequest(6)).toBe(true);
      expect(isActiveRequest(-6)).toBe(true);
    });

    it('returns true for out-of-range values that clamp to nonzero', () => {
      expect(isActiveRequest(7)).toBe(true); // clamped to 6
      expect(isActiveRequest(-7)).toBe(true); // clamped to -6
    });

    it('returns false for values that clamp to 0', () => {
      expect(isActiveRequest(NaN)).toBe(false);
      expect(isActiveRequest(Infinity)).toBe(false);
    });
  });

  describe('PitchEngineStatus type shape', () => {
    it('can represent all status values', () => {
      const statuses: PitchStatus[] = [
        'bypassed', 'pending', 'applied', 'waiting-for-gesture', 'ad', 'error',
      ];
      expect(statuses).toHaveLength(6);

      const sample: PitchEngineStatus = {
        status: 'applied',
        semitones: 3,
        requestedSemitones: 3,
        processorLatencyMs: 145,
        contextState: 'running', sampleRate: 48000,
      };
      expect(sample.semitones).toBe(3);
      expect(sample.processorLatencyMs).toBe(145);
    });

    it('allows null processor latency', () => {
      const s: PitchEngineStatus = {
        status: 'bypassed', semitones: 0, requestedSemitones: 0,
        processorLatencyMs: null, contextState: 'running', sampleRate: 48000,
      };
      expect(s.processorLatencyMs).toBeNull();
    });
  });
});