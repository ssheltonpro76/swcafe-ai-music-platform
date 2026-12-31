/**
 * SwCafe Studio "pro batch" helpers — original implementation.
 *
 * Chord track + generative session players, a synthesized loop/one-shot
 * pack, granular (OLA) Flex-style time-stretch / pitch-shift rendering,
 * an honest spectral stem-split approximation, and WAV bounce formats.
 *
 * Honesty notes (mirrored in the UI):
 * - Session players are rule-based generators following the chord track,
 *   not a sampled band and not a cloud AI model.
 * - The stem splitter is mid/side + filter math in the browser. It can
 *   pull a vocal-ish center, low end, bright percussion-ish top and the
 *   stereo sides apart approximately; it is NOT a trained separation
 *   model and stems will bleed.
 * - Flex rendering is granular overlap-add. Small moves sound clean;
 *   extreme stretches will warble, like any granular algorithm.
 */

import { MidiNote, makeNoteId, playSynthNote } from './midi';
import { DrumPattern, emptyPattern, playDrum } from './studioLearn';

/* ---------------- Chord track / markers / arrangement ---------------- */

export interface ChordEvent { id: string; bar: number; name: string }
export interface Marker { id: string; time: number; label: string }
export interface ArrSection { id: string; label: string; startBar: number; bars: number }

const NOTE_PC: Record<string, number> = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
};
export const KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export interface ParsedChord { rootPc: number; intervals: number[]; bassPc: number; minor: boolean }

/** Parse a chord symbol like Cmaj7, F#m7, Bb9, G/B, Ebmaj9, Asus4, Cdim. */
export function parseChord(name: string): ParsedChord | null {
  const m = name.trim().match(/^([A-G](?:#|b)?)([^/]*)(?:\/([A-G](?:#|b)?))?$/);
  if (!m || !(m[1] in NOTE_PC)) return null;
  const rootPc = NOTE_PC[m[1]];
  const q = (m[2] || '').toLowerCase();
  let intervals = [0, 4, 7];
  let minor = false;
  if (/^(m|min)(?!aj)/.test(q)) { intervals = [0, 3, 7]; minor = true; }
  if (q.includes('dim')) intervals = [0, 3, 6];
  if (q.includes('aug')) intervals = [0, 4, 8];
  if (q.includes('sus2')) intervals = [0, 2, 7];
  if (q.includes('sus')) intervals = [0, 5, 7];
  if (q.includes('maj7') || q.includes('maj9')) intervals.push(11);
  else if (/7|9|11|13/.test(q)) intervals.push(10);
  if (q.includes('9')) intervals.push(14);
  if (q.includes('11')) intervals.push(17);
  if (q.includes('13')) intervals.push(21);
  if (q.includes('6') && !q.includes('13')) intervals.push(9);
  if (q.includes('add9')) intervals.push(14);
  const bassPc = m[3] && m[3] in NOTE_PC ? NOTE_PC[m[3]] : rootPc;
  return { rootPc, intervals: [...new Set(intervals)], bassPc, minor };
}

export const PROGRESSIONS: { name: string; degrees: { semi: number; suffix: string }[] }[] = [
  { name: 'Soul 1–6–4–5', degrees: [{ semi: 0, suffix: 'maj7' }, { semi: 9, suffix: 'm7' }, { semi: 5, suffix: 'maj7' }, { semi: 7, suffix: '9' }] },
  { name: 'Gospel 1–4–1–5', degrees: [{ semi: 0, suffix: '' }, { semi: 5, suffix: '' }, { semi: 0, suffix: '/E' }, { semi: 7, suffix: '7' }] },
  { name: 'R&B 2–5–1–6', degrees: [{ semi: 2, suffix: 'm7' }, { semi: 7, suffix: '9' }, { semi: 0, suffix: 'maj9' }, { semi: 9, suffix: 'm7' }] },
  { name: 'Minor groove 1–♭7–♭6–♭7', degrees: [{ semi: 0, suffix: 'm7' }, { semi: 10, suffix: '' }, { semi: 8, suffix: 'maj7' }, { semi: 10, suffix: '9' }] },
  { name: 'Afrobeats 1–5–6–4', degrees: [{ semi: 0, suffix: '' }, { semi: 7, suffix: '' }, { semi: 9, suffix: 'm' }, { semi: 5, suffix: '' }] },
  { name: 'Worship 6–4–1–5', degrees: [{ semi: 9, suffix: 'm7' }, { semi: 5, suffix: 'maj7' }, { semi: 0, suffix: '' }, { semi: 7, suffix: 'sus4' }] },
];

/** Chord names for a progression in a key (one chord per bar, cycling). */
export function progressionChords(keyName: string, progName: string, bars: number): ChordEvent[] {
  const keyPc = NOTE_PC[keyName] ?? 0;
  const prog = PROGRESSIONS.find(p => p.name === progName) || PROGRESSIONS[0];
  return Array.from({ length: bars }, (_, bar) => {
    const d = prog.degrees[bar % prog.degrees.length];
    const root = KEY_NAMES[(keyPc + d.semi) % 12];
    // Slash bass in the preset is written for key of C; transpose it too.
    let suffix = d.suffix;
    const slash = suffix.match(/\/([A-G](?:#|b)?)$/);
    if (slash && slash[1] in NOTE_PC) {
      suffix = `${suffix.slice(0, slash.index)}/${KEY_NAMES[(NOTE_PC[slash[1]] + keyPc) % 12]}`;
    }
    return { id: `ch-${bar}-${root}${suffix}`, bar, name: `${root}${suffix}` };
  });
}

/** Chord active at a bar (last chord at or before it), or null. */
export function chordAtBar(chords: ChordEvent[], bar: number): ChordEvent | null {
  const sorted = [...chords].sort((a, b) => a.bar - b.bar);
  let cur: ChordEvent | null = null;
  for (const c of sorted) { if (c.bar <= bar) cur = c; else break; }
  return cur || sorted[0] || null;
}

/* ---------------- Generative session players ---------------- */

export type PlayerStyle = 'Soul / R&B' | 'Gospel' | 'Boom Bap' | 'Afrobeats' | 'Slow Jam';
export const PLAYER_STYLES: PlayerStyle[] = ['Soul / R&B', 'Gospel', 'Boom Bap', 'Afrobeats', 'Slow Jam'];

/** Deterministic RNG so regenerating with the same seed gives the same part. */
const rng = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
};

export interface SessionParts { bass: MidiNote[]; keys: MidiNote[]; pattern: DrumPattern }

/**
 * Generate bass + keys MIDI and a drum pattern that follow the chord
 * track, bar by bar. Rule-based (root/fifth/octave bass walks, chord
 * voicings with style rhythms) — editable in the piano roll afterwards.
 */
export function generateSessionParts(opts: {
  style: PlayerStyle; chords: ChordEvent[]; bpm: number; bars: number;
  beatsPerBar?: number; complexity?: number; seed?: number;
}): SessionParts {
  const { style, chords, bpm, bars } = opts;
  const beats = opts.beatsPerBar || 4;
  const cx = Math.max(0, Math.min(100, opts.complexity ?? 50)) / 100;
  const rand = rng(opts.seed ?? 7);
  const beat = 60 / bpm;
  const barDur = beat * beats;
  const bass: MidiNote[] = [];
  const keys: MidiNote[] = [];
  const pattern = emptyPattern();
  const note = (list: MidiNote[], pitch: number, start: number, dur: number, vel: number) =>
    list.push({ id: makeNoteId(), pitch: Math.max(24, Math.min(96, Math.round(pitch))), start, end: start + Math.max(0.05, dur), velocity: Math.round(vel) });

  // Drum pattern (one bar, loops) per style.
  const setRow = (kind: keyof DrumPattern, steps: number[]) => { pattern[kind] = Array.from({ length: 16 }, (_, i) => steps.includes(i)); };
  if (style === 'Boom Bap') { setRow('kick', [0, 7, 10]); setRow('snare', [4, 12]); setRow('hat', [0, 2, 4, 6, 8, 10, 12, 14]); setRow('rim', [14]); }
  else if (style === 'Afrobeats') { setRow('kick', [0, 3, 8, 11]); setRow('snare', [6, 14]); setRow('hat', [0, 2, 4, 6, 8, 10, 12, 14]); setRow('shaker', Array.from({ length: 16 }, (_, i) => i)); setRow('rim', [2, 7, 10, 15]); }
  else if (style === 'Gospel') { setRow('kick', [0, 10]); setRow('snare', [4, 12]); setRow('clap', [4, 12]); setRow('hat', Array.from({ length: 16 }, (_, i) => i)); setRow('shaker', [0, 2, 4, 6, 8, 10, 12, 14]); }
  else if (style === 'Slow Jam') { setRow('kick', [0, 10]); setRow('snare', [8]); setRow('hat', [0, 4, 8, 12]); setRow('rim', [4, 12]); }
  else { setRow('kick', [0, 10]); setRow('snare', [4, 12]); setRow('hat', [0, 2, 4, 6, 8, 10, 12, 14]); setRow('openhat', [14]); }
  if (cx > 0.65) { pattern.hat[15] = true; pattern.tom[14] = style !== 'Afrobeats'; }

  for (let bar = 0; bar < bars; bar++) {
    const ev = chordAtBar(chords, bar);
    const chord = ev ? parseChord(ev.name) : null;
    if (!chord) continue;
    const t0 = bar * barDur;
    const nextEv = chordAtBar(chords, bar + 1);
    const nextChord = nextEv ? parseChord(nextEv.name) : null;
    const bassRoot = 36 + chord.bassPc; // C2..B2 area
    const fifth = bassRoot + 7;
    const octave = bassRoot + 12;
    // Approach note into next bar's root (half-step below) — classic walk.
    const approach = nextChord ? 36 + nextChord.bassPc - 1 : fifth;

    if (style === 'Afrobeats') {
      [0, 0.75, 1.5, 2.5, 3.25].forEach((b, i) => note(bass, i % 2 ? octave : bassRoot, t0 + b * beat, beat * 0.42, 96));
    } else if (style === 'Boom Bap') {
      note(bass, bassRoot, t0, beat * 1.4, 104);
      note(bass, bassRoot, t0 + 2.5 * beat, beat * 0.5, 92);
      if (cx > 0.35) note(bass, fifth, t0 + 3.5 * beat, beat * 0.45, 88);
    } else if (style === 'Gospel') {
      note(bass, bassRoot, t0, beat * 0.9, 100);
      note(bass, fifth, t0 + beat, beat * 0.9, 90);
      note(bass, octave, t0 + 2 * beat, beat * 0.9, 94);
      note(bass, approach, t0 + 3 * beat, beat * 0.9, 92);
      if (cx > 0.6) note(bass, bassRoot + 4, t0 + 3.5 * beat, beat * 0.4, 84);
    } else if (style === 'Slow Jam') {
      note(bass, bassRoot, t0, beat * 2.6, 96);
      if (cx > 0.3) note(bass, fifth, t0 + 3 * beat, beat * 0.9, 82);
    } else {
      note(bass, bassRoot, t0, beat * 1.1, 100);
      note(bass, octave, t0 + 1.5 * beat, beat * 0.4, 86);
      note(bass, fifth, t0 + 2 * beat, beat * 0.8, 90);
      note(bass, approach, t0 + 3.5 * beat, beat * 0.45, 88);
    }

    // Keys: voicing around middle C, style rhythm.
    const voicing = chord.intervals.slice(0, 4).map(iv => 60 + chord.rootPc + iv - (chord.rootPc > 7 ? 12 : 0));
    const stab = (at: number, dur: number, vel: number, arp = false) => {
      voicing.forEach((p, i) => note(keys, p, t0 + at * beat + (arp ? i * beat * 0.09 : 0), dur * beat, vel - i * 4));
    };
    if (style === 'Gospel') { stab(0, 0.95, 92); stab(1, 0.45, 84); stab(1.5, 0.45, 88); stab(2, 0.95, 94); stab(3, 0.45, 86); if (cx > 0.5) stab(3.5, 0.45, 90, true); }
    else if (style === 'Afrobeats') { [0, 0.75, 1.5, 2.25, 3, 3.75].forEach((b, i) => stab(b, 0.32, 82 + (i % 2) * 8)); }
    else if (style === 'Boom Bap') { stab(0, 1.8, 88); if (cx > 0.4) stab(2.5, 0.9, 80); }
    else if (style === 'Slow Jam') { stab(0, 3.8, 84, true); if (cx > 0.55) stab(2, 1.8, 76, true); }
    else { stab(0, 1.4, 90); stab(1.5, 0.5, 82); stab(2, 1.4, 88); if (rand() < cx) stab(3.5, 0.45, 84, true); }
    // Top-line sparkle at high complexity.
    if (cx > 0.7 && rand() < 0.8) {
      const top = voicing[voicing.length - 1] + 12;
      note(keys, top, t0 + 2.5 * beat, beat * 0.5, 78);
      note(keys, top + (chord.minor ? 3 : 4), t0 + 3 * beat, beat * 0.5, 76);
    }
  }
  return { bass, keys, pattern };
}

/* ---------------- Synthesized loop / one-shot pack ---------------- */

export interface PackItem {
  id: string; name: string; kind: 'loop' | 'one-shot'; genre: string; bars: number;
  /** Render into any context (live preview or offline lane render). */
  render: (ctx: BaseAudioContext, dest: AudioNode, bpm: number, when: number) => void;
}

const chordStab = (ctx: BaseAudioContext, dest: AudioNode, rootPc: number, minor: boolean, when: number, dur: number, vel = 84) => {
  const iv = minor ? [0, 3, 7, 10] : [0, 4, 7, 11];
  iv.forEach((i, idx) => playSynthNote(ctx, dest, { midi: 60 + rootPc + i - (rootPc > 7 ? 12 : 0), velocity: vel - idx * 5, when: when + idx * 0.012, duration: dur }));
};
const bassNote = (ctx: BaseAudioContext, dest: AudioNode, pc: number, when: number, dur: number, vel = 100) =>
  playSynthNote(ctx, dest, { midi: 36 + pc, velocity: vel, when, duration: dur });

/** Built-in pack: every item is synthesized in-browser, no samples shipped. */
export const LOOP_PACK: PackItem[] = [
  {
    id: 'soul-keys', name: 'Soul Keys Loop — Cmaj9 groove', kind: 'loop', genre: 'Soul / R&B', bars: 2,
    render: (ctx, dest, bpm, when) => {
      const beat = 60 / bpm;
      const roots: [number, boolean][] = [[0, false], [9, true], [5, false], [7, false]];
      roots.forEach(([pc, minor], bar) => {
        const t = when + bar * beat; // 2 bars at half-bar chords in 4/4 feel
        chordStab(ctx, dest, pc, minor, t, beat * 0.9);
        chordStab(ctx, dest, pc, minor, t + beat * 0.5, beat * 0.4, 74);
        bassNote(ctx, dest, pc, t, beat * 0.9);
      });
    },
  },
  {
    id: 'gospel-organ', name: 'Gospel Organ Loop — shout chords', kind: 'loop', genre: 'Gospel', bars: 2,
    render: (ctx, dest, bpm, when) => {
      const beat = 60 / bpm;
      const roots: [number, boolean][] = [[0, false], [5, false], [0, false], [7, false]];
      roots.forEach(([pc, minor], i) => {
        const t = when + i * beat * 2;
        [0, 1, 1.5].forEach(b => chordStab(ctx, dest, pc, minor, t + b * beat, beat * 0.45, 92));
        bassNote(ctx, dest, pc, t, beat);
        bassNote(ctx, dest, (pc + 7) % 12, t + beat, beat);
      });
    },
  },
  {
    id: 'boombap-drums', name: 'Boom Bap Drums Loop', kind: 'loop', genre: 'Hip-Hop', bars: 2,
    render: (ctx, dest, bpm, when) => {
      const step = 60 / bpm / 4;
      for (let bar = 0; bar < 2; bar++) {
        const t = when + bar * step * 16;
        [0, 7, 10].forEach(s => playDrum(ctx, dest, 'kick', t + s * step, 1));
        [4, 12].forEach(s => playDrum(ctx, dest, 'snare', t + s * step, 0.95));
        for (let s = 0; s < 16; s += 2) playDrum(ctx, dest, 'hat', t + s * step + (s % 4 === 2 ? step * 0.12 : 0), 0.8);
        if (bar === 1) playDrum(ctx, dest, 'openhat', t + 14 * step, 0.8);
      }
    },
  },
  {
    id: 'afro-perc', name: 'Afrobeats Percussion Loop', kind: 'loop', genre: 'Afrobeats', bars: 2,
    render: (ctx, dest, bpm, when) => {
      const step = 60 / bpm / 4;
      for (let bar = 0; bar < 2; bar++) {
        const t = when + bar * step * 16;
        [0, 3, 8, 11].forEach(s => playDrum(ctx, dest, 'kick', t + s * step, 0.95));
        [6, 14].forEach(s => playDrum(ctx, dest, 'snare', t + s * step, 0.8));
        for (let s = 0; s < 16; s++) playDrum(ctx, dest, 'shaker', t + s * step, s % 2 ? 0.55 : 0.8);
        [2, 7, 10, 15].forEach(s => playDrum(ctx, dest, 'rim', t + s * step, 0.85));
      }
    },
  },
  {
    id: 'rnb-arp', name: 'R&B Arp Loop — late night', kind: 'loop', genre: 'Soul / R&B', bars: 2,
    render: (ctx, dest, bpm, when) => {
      const step = 60 / bpm / 2;
      const seq = [60, 63, 67, 70, 72, 70, 67, 63, 58, 62, 65, 69, 70, 69, 65, 62];
      seq.forEach((midi, i) => playSynthNote(ctx, dest, { midi, velocity: 72 + (i % 4 === 0 ? 14 : 0), when: when + i * step, duration: step * 0.9 }));
      bassNote(ctx, dest, 0, when, step * 7, 92);
      bassNote(ctx, dest, 10, when + step * 8, step * 7, 92);
    },
  },
  {
    id: 'funk-bass', name: 'Funk Bass Loop — octave bounce', kind: 'loop', genre: 'Funk', bars: 2,
    render: (ctx, dest, bpm, when) => {
      const step = 60 / bpm / 4;
      const hits: [number, number][] = [[0, 0], [3, 12], [6, 0], [8, 7], [10, 12], [12, 0], [14, 10], [16, 0], [19, 12], [22, 3], [24, 5], [27, 7], [28, 12], [30, 10]];
      hits.forEach(([s, semi]) => playSynthNote(ctx, dest, { midi: 36 + semi, velocity: 104, when: when + s * step, duration: step * 1.6 }));
      for (let s = 0; s < 32; s += 2) playDrum(ctx, dest, 'hat', when + s * step, 0.6);
      [4, 12, 20, 28].forEach(s => playDrum(ctx, dest, 'snare', when + s * step, 0.9));
    },
  },
  { id: 'os-kick', name: 'Kick — deep punch', kind: 'one-shot', genre: 'Drums', bars: 1, render: (ctx, dest, _bpm, when) => playDrum(ctx, dest, 'kick', when, 1) },
  { id: 'os-snare', name: 'Snare — crack', kind: 'one-shot', genre: 'Drums', bars: 1, render: (ctx, dest, _bpm, when) => playDrum(ctx, dest, 'snare', when, 1) },
  { id: 'os-clap', name: 'Clap — gospel stack', kind: 'one-shot', genre: 'Drums', bars: 1, render: (ctx, dest, _bpm, when) => playDrum(ctx, dest, 'clap', when, 1) },
  { id: 'os-hat', name: 'Hat — closed tick', kind: 'one-shot', genre: 'Drums', bars: 1, render: (ctx, dest, _bpm, when) => playDrum(ctx, dest, 'hat', when, 1) },
  { id: 'os-openhat', name: 'Open Hat — sizzle', kind: 'one-shot', genre: 'Drums', bars: 1, render: (ctx, dest, _bpm, when) => playDrum(ctx, dest, 'openhat', when, 1) },
  { id: 'os-808', name: '808 — long sub (C)', kind: 'one-shot', genre: 'Bass', bars: 1, render: (ctx, dest, _bpm, when) => playSynthNote(ctx, dest, { midi: 36, velocity: 115, when, duration: 1.6 }) },
  { id: 'os-stab', name: 'Keys Stab — Cmaj9', kind: 'one-shot', genre: 'Keys', bars: 1, render: (ctx, dest, _bpm, when) => chordStab(ctx, dest, 0, false, when, 0.7, 96) },
  {
    id: 'os-riser', name: 'Riser — sweep up', kind: 'one-shot', genre: 'FX', bars: 1,
    render: (ctx, dest, _bpm, when) => {
      const osc = ctx.createOscillator(); osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, when);
      osc.frequency.exponentialRampToValueAtTime(1760, when + 1.4);
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2;
      f.frequency.setValueAtTime(400, when);
      f.frequency.exponentialRampToValueAtTime(3200, when + 1.4);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(0.16, when + 1.25);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 1.5);
      osc.connect(f); f.connect(g); g.connect(dest);
      osc.start(when); osc.stop(when + 1.55);
    },
  },
];

/* ---------------- Flex: granular time-stretch / pitch-shift ---------------- */

/**
 * Granular overlap-add time stretch. factor > 1 = longer (slower),
 * factor < 1 = shorter (faster). Pitch is preserved approximately.
 */
export function timeStretchChannel(input: Float32Array, factor: number): Float32Array {
  const f = Math.max(0.25, Math.min(4, factor));
  if (Math.abs(f - 1) < 0.001) return new Float32Array(input);
  const grain = 2048;
  const hopOut = 512;
  const hopIn = hopOut / f;
  const outLen = Math.floor(input.length * f);
  const out = new Float32Array(outLen + grain);
  const norm = new Float32Array(outLen + grain);
  const window = new Float32Array(grain);
  for (let i = 0; i < grain; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (grain - 1));
  let inPos = 0;
  let outPos = 0;
  while (outPos < outLen && inPos + grain < input.length) {
    const ip = Math.floor(inPos);
    for (let i = 0; i < grain; i++) {
      const w = window[i];
      out[outPos + i] += input[ip + i] * w;
      norm[outPos + i] += w;
    }
    inPos += hopIn;
    outPos += hopOut;
  }
  const result = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) result[i] = norm[i] > 0.001 ? out[i] / Math.max(0.35, norm[i]) * 0.9 : out[i];
  return result;
}

/** Resample by ratio (changes pitch AND duration — the tape effect). */
function resampleChannel(input: Float32Array, ratio: number): Float32Array {
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const frac = pos - lo;
    const a = input[Math.min(lo, input.length - 1)];
    const b = input[Math.min(lo + 1, input.length - 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Pitch-shift preserving duration: resample (pitch+tempo move), then
 * granular-stretch back to the original length.
 */
export function pitchShiftChannel(input: Float32Array, semitones: number): Float32Array {
  if (Math.abs(semitones) < 0.01) return new Float32Array(input);
  const ratio = Math.pow(2, semitones / 12);
  const resampled = resampleChannel(input, ratio);
  return timeStretchChannel(resampled, ratio);
}

/** Apply Flex to decoded channels: duration factor + pitch semitones. */
export function flexChannels(channels: Float32Array[], durationFactor: number, semitones: number): Float32Array[] {
  return channels.map(ch => {
    let out = ch;
    if (Math.abs(semitones) >= 0.01) out = pitchShiftChannel(out, semitones);
    if (Math.abs(durationFactor - 1) >= 0.001) out = timeStretchChannel(out, durationFactor);
    return out;
  });
}

/* ---------------- Stem split (spectral approximation) ---------------- */

export interface SplitStem { name: string; left: Float32Array; right: Float32Array; note: string }

const makeBuffer = (ctx: BaseAudioContext, left: Float32Array, right: Float32Array, sampleRate: number): AudioBuffer => {
  const buf = ctx.createBuffer(2, left.length, sampleRate);
  buf.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
  buf.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
  return buf;
};

async function renderFiltered(
  buffer: AudioBuffer,
  chain: { type: BiquadFilterType; freq: number; q?: number; gainDb?: number }[],
  gainValue = 1,
): Promise<{ left: Float32Array; right: Float32Array }> {
  const off = new OfflineAudioContext(2, buffer.length, buffer.sampleRate);
  const src = off.createBufferSource();
  src.buffer = buffer;
  let node: AudioNode = src;
  chain.forEach(step => {
    const f = off.createBiquadFilter();
    f.type = step.type; f.frequency.value = step.freq; f.Q.value = step.q ?? 0.707;
    if (step.gainDb !== undefined) f.gain.value = step.gainDb;
    node.connect(f); node = f;
  });
  const g = off.createGain(); g.gain.value = gainValue;
  node.connect(g); g.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return { left: rendered.getChannelData(0), right: rendered.getChannelData(1) };
}

/**
 * Approximate 4-way split: mid/side decomposition + filter bands.
 * Vocal-ish = center band, Bass = low band, Drums-ish = bright top,
 * Other = stereo sides. Bleed is expected — labeled as such in the UI.
 */
export async function splitStemsApprox(buffer: AudioBuffer): Promise<SplitStem[]> {
  const sr = buffer.sampleRate;
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const mid = new Float32Array(L.length);
  const side = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) { mid[i] = (L[i] + R[i]) / 2; side[i] = (L[i] - R[i]) / 2; }
  const decodeCtx = new OfflineAudioContext(2, 1, sr);
  const midBuf = makeBuffer(decodeCtx, mid, mid, sr);
  const sideBuf = makeBuffer(decodeCtx, side, side, sr);
  const [vocal, bass, drumsTop, other] = await Promise.all([
    renderFiltered(midBuf, [{ type: 'highpass', freq: 180 }, { type: 'lowpass', freq: 5200 }, { type: 'peaking', freq: 1200, q: 0.6, gainDb: 2 }], 1.15),
    renderFiltered(buffer, [{ type: 'lowpass', freq: 150 }], 1.1),
    renderFiltered(buffer, [{ type: 'highpass', freq: 5600 }], 1.2),
    renderFiltered(sideBuf, [{ type: 'highpass', freq: 250 }, { type: 'lowpass', freq: 7000 }], 1.3),
  ]);
  return [
    { name: 'Vocal-ish (center)', ...vocal, note: 'Center channel, vocal band — lead vocal plus anything panned center.' },
    { name: 'Bass (low)', ...bass, note: 'Everything under ~150 Hz — bass and kick weight.' },
    { name: 'Drums-ish (bright)', ...drumsTop, note: 'Bright top end — hats, snare crack, cymbals. Not a full drum stem.' },
    { name: 'Other (sides)', ...other, note: 'Stereo sides — wide keys, guitars, reverb tails.' },
  ];
}

/* ---------------- Bounce formats ---------------- */

export type BounceFormat = 'wav16' | 'wav24' | 'wav32f';
export const BOUNCE_FORMATS: { id: BounceFormat; label: string }[] = [
  { id: 'wav16', label: 'WAV 16-bit (CD / sharing)' },
  { id: 'wav24', label: 'WAV 24-bit (studio)' },
  { id: 'wav32f', label: 'WAV 32-bit float (mastering)' },
];

/** Encode stereo (or mono-summed) WAV at 16/24-bit PCM or 32-bit float. */
export function encodeWavFormat(
  left: Float32Array, right: Float32Array, sampleRate: number,
  format: BounceFormat = 'wav16', mono = false,
): Blob {
  const channels = mono ? 1 : 2;
  const bytesPerSample = format === 'wav16' ? 2 : format === 'wav24' ? 3 : 4;
  const len = left.length;
  const dataLen = len * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + dataLen, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, format === 'wav32f' ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bytesPerSample * 8, true);
  writeStr(36, 'data'); view.setUint32(40, dataLen, true);
  let off = 44;
  const writeSample = (v: number) => {
    const c = Math.max(-1, Math.min(1, v));
    if (format === 'wav16') { view.setInt16(off, c * 32767, true); off += 2; }
    else if (format === 'wav24') {
      const n = Math.round(c * 8388607);
      view.setUint8(off, n & 0xff); view.setUint8(off + 1, (n >> 8) & 0xff); view.setUint8(off + 2, (n >> 16) & 0xff);
      off += 3;
    } else { view.setFloat32(off, c, true); off += 4; }
  };
  for (let i = 0; i < len; i++) {
    if (mono) writeSample((left[i] + right[i]) / 2);
    else { writeSample(left[i]); writeSample(right[i]); }
  }
  return new Blob([view], { type: 'audio/wav' });
}
