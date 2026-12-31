/**
 * Hum to Instrument — original implementation.
 *
 * Pitch detection by normalized autocorrelation per analysis frame,
 * median smoothing, then note segmentation (stable pitch runs become
 * MIDI notes). Works on a decoded mono channel so it is testable
 * outside the browser.
 *
 * Honest limits (mirrored in the UI): monophonic hum/sing/whistle only —
 * chords, harmony and noisy rooms confuse it. Octave jumps can happen
 * on breathy tones; notes are fully editable in the piano roll after.
 */

import { MidiNote, makeNoteId } from './midi';

import { InstrumentVoice, INSTRUMENT_LIBRARY } from './instruments';
export type HumInstrument = InstrumentVoice;
export const HUM_INSTRUMENTS = INSTRUMENT_LIBRARY;

export interface PitchFrame { time: number; freq: number; clarity: number; rms: number }

/**
 * Normalized-autocorrelation pitch estimate for one frame.
 * Returns freq 0 when the frame is quiet or not clearly pitched.
 */
export function detectPitch(frame: Float32Array, sampleRate: number, minFreq = 60, maxFreq = 1100): { freq: number; clarity: number; rms: number } {
  const n = frame.length;
  let rms = 0;
  for (let i = 0; i < n; i++) rms += frame[i] * frame[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.012) return { freq: 0, clarity: 0, rms };
  // Remove DC.
  let mean = 0;
  for (let i = 0; i < n; i++) mean += frame[i];
  mean /= n;
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(n - 2, Math.ceil(sampleRate / minFreq));
  // Autocorrelation at lag 0 for normalization.
  let r0 = 0;
  for (let i = 0; i < n; i++) { const v = frame[i] - mean; r0 += v * v; }
  if (r0 <= 0) return { freq: 0, clarity: 0, rms };
  let bestLag = -1;
  let bestVal = 0;
  const corr = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = n - lag;
    for (let i = 0; i < limit; i++) sum += (frame[i] - mean) * (frame[i + lag] - mean);
    corr[lag] = sum / r0;
    if (corr[lag] > bestVal) { bestVal = corr[lag]; bestLag = lag; }
  }
  if (bestLag < 0 || bestVal < 0.55) return { freq: 0, clarity: bestVal, rms };
  // Prefer the first strong peak (avoids octave-down errors): walk back
  // to a local peak at least 90% as strong with a smaller lag.
  for (let lag = minLag + 1; lag < bestLag; lag++) {
    if (corr[lag] >= bestVal * 0.92 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      bestLag = lag;
      break;
    }
  }
  // Parabolic interpolation for sub-sample lag.
  const a = corr[bestLag - 1] || corr[bestLag];
  const b = corr[bestLag];
  const c = corr[bestLag + 1] || corr[bestLag];
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? 0.5 * (a - c) / denom : 0;
  const freq = sampleRate / (bestLag + shift);
  return { freq, clarity: bestVal, rms };
}

export const freqToMidi = (freq: number): number => 69 + 12 * Math.log2(freq / 440);

export interface HumOptions {
  /** Quantize grid in beats (1 = quarter, 0.5 = eighth, 0.25 = 16th); 0 = off. */
  quantizeBeats?: number;
  bpm?: number;
  /** Minimum note length in seconds. */
  minNoteSec?: number;
  /** Shift all notes by this many semitones (e.g. hum an octave up). */
  octaveShift?: number;
}

/**
 * Analyze a mono recording into MIDI notes: frame pitch tracking,
 * median smoothing, stable-run segmentation, gap merging, optional
 * quantize to the Studio grid.
 */
export function analyzeHum(channel: Float32Array, sampleRate: number, opts: HumOptions = {}): { notes: MidiNote[]; frames: PitchFrame[] } {
  const frameSize = 2048;
  const hop = 512;
  const frames: PitchFrame[] = [];
  for (let start = 0; start + frameSize <= channel.length; start += hop) {
    const frame = channel.subarray(start, start + frameSize);
    const { freq, clarity, rms } = detectPitch(frame, sampleRate);
    frames.push({ time: start / sampleRate, freq, clarity, rms });
  }
  // Median-smooth MIDI pitch over a 5-frame window (voiced frames only).
  const midiFrames = frames.map(f => (f.freq > 0 ? freqToMidi(f.freq) : 0));
  const smoothed = midiFrames.map((m, i) => {
    if (m === 0) return 0;
    const window: number[] = [];
    for (let j = Math.max(0, i - 2); j <= Math.min(midiFrames.length - 1, i + 2); j++) {
      if (midiFrames[j] > 0) window.push(midiFrames[j]);
    }
    window.sort((a, b) => a - b);
    return window[Math.floor(window.length / 2)] || m;
  });
  const hopSec = hop / sampleRate;
  const minNote = opts.minNoteSec ?? 0.09;
  interface RawNote { pitch: number; start: number; end: number; peakRms: number }
  const raw: RawNote[] = [];
  let current: RawNote | null = null;
  let gapFrames = 0;
  smoothed.forEach((m, i) => {
    const t = frames[i].time;
    const rounded = m > 0 ? Math.round(m) : 0;
    const inTune = m > 0 && Math.abs(m - rounded) < 0.45;
    if (inTune && rounded >= 36 && rounded <= 96) {
      if (current && current.pitch === rounded && gapFrames <= 3) {
        current.end = t + hopSec;
        current.peakRms = Math.max(current.peakRms, frames[i].rms);
      } else {
        if (current && current.end - current.start >= minNote) raw.push(current);
        current = { pitch: rounded, start: t, end: t + hopSec, peakRms: frames[i].rms };
      }
      gapFrames = 0;
    } else {
      gapFrames++;
      if (current && gapFrames > 3) {
        if (current.end - current.start >= minNote) raw.push(current);
        current = null;
      }
    }
  });
  if (current && current.end - current.start >= minNote) raw.push(current);
  // Merge same-pitch notes separated by tiny gaps (breath dips).
  const merged: RawNote[] = [];
  raw.forEach(n => {
    const last = merged[merged.length - 1];
    if (last && last.pitch === n.pitch && n.start - last.end < 0.12) {
      last.end = n.end;
      last.peakRms = Math.max(last.peakRms, n.peakRms);
    } else merged.push({ ...n });
  });
  const shift = (opts.octaveShift ?? 0) * 12;
  const qBeats = opts.quantizeBeats ?? 0;
  const bpm = opts.bpm ?? 120;
  const grid = qBeats > 0 ? (60 / bpm) * qBeats : 0;
  const notes: MidiNote[] = merged.map(n => {
    let start = n.start;
    let end = Math.max(n.end, n.start + 0.08);
    if (grid > 0) {
      start = Math.round(start / grid) * grid;
      end = Math.max(start + grid, Math.round(end / grid) * grid);
    }
    return {
      id: makeNoteId(),
      pitch: Math.max(24, Math.min(108, n.pitch + shift)),
      start, end,
      velocity: Math.round(Math.max(45, Math.min(118, 55 + n.peakRms * 220))),
    };
  }).sort((a, b) => a.start - b.start);
  return { notes, frames };
}
