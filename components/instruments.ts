/**
 * SwCafe Studio instrument library — 32 synthesized instruments.
 *
 * Every instrument is an original Web Audio recipe (oscillators, filter,
 * envelope, optional vibrato) — no samples, no third-party code. They
 * are character approximations for writing/arranging, labeled in the UI
 * as synthesized, not sampled instruments.
 */

export type InstrumentVoice =
  | 'grand-piano' | 'upright-piano' | 'electric-piano' | 'honky-tonk'
  | 'church-organ' | 'hammond-organ' | 'accordion'
  | 'acoustic-guitar' | 'electric-guitar' | 'nylon-guitar' | 'funk-guitar'
  | 'electric-bass' | 'synth-bass' | 'upright-bass' | '808-bass'
  | 'strings' | 'solo-violin' | 'cello' | 'harp'
  | 'trumpet' | 'trombone' | 'french-horn'
  | 'flute' | 'clarinet' | 'saxophone' | 'oboe'
  | 'synth-lead' | 'warm-pad' | 'glass-pad' | 'pluck-synth'
  | 'bells' | 'choir' | 'marimba' | 'kalimba';

export interface InstrumentDef { id: InstrumentVoice; label: string; family: string }

export const INSTRUMENT_LIBRARY: InstrumentDef[] = [
  { id: 'grand-piano', label: '🎹 Grand Piano', family: 'Pianos & Keys' },
  { id: 'upright-piano', label: '🎹 Upright Piano', family: 'Pianos & Keys' },
  { id: 'electric-piano', label: '🎹 Electric Piano (EP)', family: 'Pianos & Keys' },
  { id: 'honky-tonk', label: '🎹 Honky-Tonk Piano', family: 'Pianos & Keys' },
  { id: 'church-organ', label: '⛪ Church Organ', family: 'Organs' },
  { id: 'hammond-organ', label: '🎹 Hammond Organ', family: 'Organs' },
  { id: 'accordion', label: '🪗 Accordion', family: 'Organs' },
  { id: 'acoustic-guitar', label: '🎸 Acoustic Guitar', family: 'Guitars' },
  { id: 'electric-guitar', label: '🎸 Electric Guitar', family: 'Guitars' },
  { id: 'nylon-guitar', label: '🎸 Nylon Guitar', family: 'Guitars' },
  { id: 'funk-guitar', label: '🎸 Funk Guitar', family: 'Guitars' },
  { id: 'electric-bass', label: '🎸 Electric Bass', family: 'Basses' },
  { id: 'synth-bass', label: '🎛️ Synth Bass', family: 'Basses' },
  { id: 'upright-bass', label: '🎻 Upright Bass', family: 'Basses' },
  { id: '808-bass', label: '🔊 808 Bass', family: 'Basses' },
  { id: 'strings', label: '🎻 String Section', family: 'Strings' },
  { id: 'solo-violin', label: '🎻 Solo Violin', family: 'Strings' },
  { id: 'cello', label: '🎻 Cello', family: 'Strings' },
  { id: 'harp', label: '🪕 Harp', family: 'Strings' },
  { id: 'trumpet', label: '🎺 Trumpet', family: 'Brass' },
  { id: 'trombone', label: '🎺 Trombone', family: 'Brass' },
  { id: 'french-horn', label: '📯 French Horn', family: 'Brass' },
  { id: 'flute', label: '🪈 Flute', family: 'Woodwind' },
  { id: 'clarinet', label: '🎷 Clarinet', family: 'Woodwind' },
  { id: 'saxophone', label: '🎷 Saxophone', family: 'Woodwind' },
  { id: 'oboe', label: '🎷 Oboe', family: 'Woodwind' },
  { id: 'synth-lead', label: '🎛️ Synth Lead', family: 'Synths & Pads' },
  { id: 'warm-pad', label: '🌅 Warm Pad', family: 'Synths & Pads' },
  { id: 'glass-pad', label: '✨ Glass Pad', family: 'Synths & Pads' },
  { id: 'pluck-synth', label: '🎛️ Pluck Synth', family: 'Synths & Pads' },
  { id: 'bells', label: '🔔 Bells', family: 'Mallets & Choir' },
  { id: 'choir', label: '🎤 Choir (synth)', family: 'Mallets & Choir' },
  { id: 'marimba', label: '🎵 Marimba', family: 'Mallets & Choir' },
  { id: 'kalimba', label: '🎵 Kalimba', family: 'Mallets & Choir' },
];

export interface VoiceRecipe {
  type1: OscillatorType; type2: OscillatorType;
  detune: number; mult2: number; gain2: number;
  cutoffBase: number; cutoffVel: number; q: number;
  attack: number; decayTo: number; decayTime: number; peak: number;
  vibratoHz: number; vibratoCents: number; release: number;
}

const R = (partial: Partial<VoiceRecipe>): VoiceRecipe => ({
  type1: 'sawtooth', type2: 'square', detune: 6, mult2: 1, gain2: 0.5,
  cutoffBase: 900, cutoffVel: 2000, q: 1.1,
  attack: 0.01, decayTo: 0.55, decayTime: 0.25, peak: 0.24,
  vibratoHz: 0, vibratoCents: 0, release: 0.22,
  ...partial,
});

export const VOICE_RECIPES: Record<InstrumentVoice, VoiceRecipe> = {
  'grand-piano': R({ type1: 'triangle', type2: 'sine', detune: 2, mult2: 2, gain2: 0.35, cutoffBase: 2600, cutoffVel: 2800, attack: 0.004, decayTo: 0.26, decayTime: 0.6, peak: 0.32 }),
  'upright-piano': R({ type1: 'triangle', type2: 'sine', detune: 5, mult2: 2, gain2: 0.3, cutoffBase: 1700, cutoffVel: 1800, attack: 0.005, decayTo: 0.3, decayTime: 0.45, peak: 0.3 }),
  'electric-piano': R({ type1: 'sine', type2: 'sine', detune: 1, mult2: 3, gain2: 0.22, cutoffBase: 2200, cutoffVel: 1600, attack: 0.004, decayTo: 0.42, decayTime: 0.7, peak: 0.3 }),
  'honky-tonk': R({ type1: 'triangle', type2: 'triangle', detune: 14, mult2: 1, gain2: 0.6, cutoffBase: 2400, cutoffVel: 2200, attack: 0.004, decayTo: 0.3, decayTime: 0.4, peak: 0.28 }),
  'church-organ': R({ type1: 'sine', type2: 'sine', detune: 1, mult2: 2, gain2: 0.55, cutoffBase: 1800, cutoffVel: 700, attack: 0.05, decayTo: 0.92, decayTime: 0.3, peak: 0.26, release: 0.35 }),
  'hammond-organ': R({ type1: 'sine', type2: 'square', detune: 3, mult2: 2, gain2: 0.28, cutoffBase: 1400, cutoffVel: 900, attack: 0.012, decayTo: 0.9, decayTime: 0.2, peak: 0.27, vibratoHz: 6.5, vibratoCents: 8 }),
  'accordion': R({ type1: 'sawtooth', type2: 'sawtooth', detune: 11, mult2: 1, gain2: 0.7, cutoffBase: 1600, cutoffVel: 900, attack: 0.045, decayTo: 0.88, decayTime: 0.3, peak: 0.2, vibratoHz: 5, vibratoCents: 6 }),
  'acoustic-guitar': R({ type1: 'sawtooth', type2: 'triangle', detune: 3, mult2: 2, gain2: 0.3, cutoffBase: 1900, cutoffVel: 1900, attack: 0.003, decayTo: 0.3, decayTime: 0.35, peak: 0.27 }),
  'electric-guitar': R({ type1: 'sawtooth', type2: 'square', detune: 4, mult2: 1, gain2: 0.45, cutoffBase: 1300, cutoffVel: 2400, q: 2.2, attack: 0.004, decayTo: 0.58, decayTime: 0.4, peak: 0.24, vibratoHz: 5.5, vibratoCents: 10 }),
  'nylon-guitar': R({ type1: 'triangle', type2: 'sine', detune: 2, mult2: 2, gain2: 0.25, cutoffBase: 1300, cutoffVel: 1100, attack: 0.005, decayTo: 0.34, decayTime: 0.4, peak: 0.29 }),
  'funk-guitar': R({ type1: 'square', type2: 'sawtooth', detune: 2, mult2: 2, gain2: 0.3, cutoffBase: 2400, cutoffVel: 2600, q: 2.6, attack: 0.002, decayTo: 0.22, decayTime: 0.16, peak: 0.24 }),
  'electric-bass': R({ type1: 'triangle', type2: 'sine', detune: 0, mult2: 0.5, gain2: 0.6, cutoffBase: 650, cutoffVel: 800, attack: 0.006, decayTo: 0.66, decayTime: 0.3, peak: 0.38 }),
  'synth-bass': R({ type1: 'sawtooth', type2: 'square', detune: 5, mult2: 0.5, gain2: 0.7, cutoffBase: 480, cutoffVel: 1500, q: 4, attack: 0.005, decayTo: 0.6, decayTime: 0.3, peak: 0.34 }),
  'upright-bass': R({ type1: 'sine', type2: 'triangle', detune: 1, mult2: 2, gain2: 0.28, cutoffBase: 700, cutoffVel: 500, attack: 0.01, decayTo: 0.48, decayTime: 0.5, peak: 0.37 }),
  '808-bass': R({ type1: 'sine', type2: 'sine', detune: 0, mult2: 1, gain2: 0.15, cutoffBase: 320, cutoffVel: 260, attack: 0.003, decayTo: 0.8, decayTime: 0.9, peak: 0.44, release: 0.4 }),
  'strings': R({ type1: 'sawtooth', type2: 'sawtooth', detune: 10, mult2: 1, gain2: 0.8, cutoffBase: 1700, cutoffVel: 1200, attack: 0.17, decayTo: 0.86, decayTime: 0.4, peak: 0.17, vibratoHz: 5.2, vibratoCents: 7, release: 0.45 }),
  'solo-violin': R({ type1: 'sawtooth', type2: 'triangle', detune: 4, mult2: 2, gain2: 0.25, cutoffBase: 2300, cutoffVel: 1600, attack: 0.07, decayTo: 0.84, decayTime: 0.35, peak: 0.22, vibratoHz: 5.8, vibratoCents: 16, release: 0.3 }),
  'cello': R({ type1: 'sawtooth', type2: 'triangle', detune: 5, mult2: 1, gain2: 0.5, cutoffBase: 1100, cutoffVel: 900, attack: 0.1, decayTo: 0.85, decayTime: 0.4, peak: 0.26, vibratoHz: 5, vibratoCents: 12, release: 0.35 }),
  'harp': R({ type1: 'triangle', type2: 'sine', detune: 2, mult2: 3, gain2: 0.2, cutoffBase: 2800, cutoffVel: 2000, attack: 0.003, decayTo: 0.24, decayTime: 0.65, peak: 0.28 }),
  'trumpet': R({ type1: 'sawtooth', type2: 'square', detune: 3, mult2: 2, gain2: 0.3, cutoffBase: 1500, cutoffVel: 2600, q: 1.6, attack: 0.035, decayTo: 0.82, decayTime: 0.25, peak: 0.25, vibratoHz: 5.4, vibratoCents: 8 }),
  'trombone': R({ type1: 'sawtooth', type2: 'triangle', detune: 3, mult2: 1, gain2: 0.5, cutoffBase: 950, cutoffVel: 1600, attack: 0.055, decayTo: 0.84, decayTime: 0.3, peak: 0.27, vibratoHz: 4.8, vibratoCents: 7 }),
  'french-horn': R({ type1: 'triangle', type2: 'sawtooth', detune: 4, mult2: 1, gain2: 0.4, cutoffBase: 850, cutoffVel: 900, attack: 0.08, decayTo: 0.87, decayTime: 0.35, peak: 0.26, release: 0.3 }),
  'flute': R({ type1: 'sine', type2: 'sine', detune: 2, mult2: 2, gain2: 0.18, cutoffBase: 2600, cutoffVel: 900, attack: 0.045, decayTo: 0.88, decayTime: 0.3, peak: 0.26, vibratoHz: 5.6, vibratoCents: 11 }),
  'clarinet': R({ type1: 'square', type2: 'sine', detune: 2, mult2: 3, gain2: 0.16, cutoffBase: 1300, cutoffVel: 800, attack: 0.04, decayTo: 0.86, decayTime: 0.3, peak: 0.23, vibratoHz: 5, vibratoCents: 6 }),
  'saxophone': R({ type1: 'sawtooth', type2: 'square', detune: 4, mult2: 2, gain2: 0.24, cutoffBase: 1350, cutoffVel: 1700, q: 1.8, attack: 0.045, decayTo: 0.83, decayTime: 0.3, peak: 0.25, vibratoHz: 5.5, vibratoCents: 14 }),
  'oboe': R({ type1: 'sawtooth', type2: 'square', detune: 3, mult2: 3, gain2: 0.18, cutoffBase: 1800, cutoffVel: 1100, q: 2.4, attack: 0.05, decayTo: 0.85, decayTime: 0.3, peak: 0.21, vibratoHz: 5.3, vibratoCents: 9 }),
  'synth-lead': R({ type1: 'sawtooth', type2: 'square', detune: 7, mult2: 1, gain2: 0.5, cutoffBase: 900, cutoffVel: 2400, attack: 0.012, decayTo: 0.58, decayTime: 0.2, peak: 0.23, vibratoHz: 5.8, vibratoCents: 9 }),
  'warm-pad': R({ type1: 'sawtooth', type2: 'triangle', detune: 13, mult2: 1, gain2: 0.85, cutoffBase: 950, cutoffVel: 650, attack: 0.35, decayTo: 0.9, decayTime: 0.6, peak: 0.16, release: 0.6 }),
  'glass-pad': R({ type1: 'sine', type2: 'sine', detune: 6, mult2: 3, gain2: 0.35, cutoffBase: 3400, cutoffVel: 1400, attack: 0.22, decayTo: 0.88, decayTime: 0.6, peak: 0.19, release: 0.55 }),
  'pluck-synth': R({ type1: 'square', type2: 'sawtooth', detune: 4, mult2: 2, gain2: 0.3, cutoffBase: 2600, cutoffVel: 2200, q: 3, attack: 0.003, decayTo: 0.2, decayTime: 0.28, peak: 0.25 }),
  'bells': R({ type1: 'sine', type2: 'sine', detune: 3, mult2: 3.01, gain2: 0.45, cutoffBase: 4200, cutoffVel: 1800, attack: 0.002, decayTo: 0.16, decayTime: 0.9, peak: 0.27, release: 0.5 }),
  'choir': R({ type1: 'sawtooth', type2: 'triangle', detune: 12, mult2: 2, gain2: 0.4, cutoffBase: 1150, cutoffVel: 650, q: 2.8, attack: 0.28, decayTo: 0.9, decayTime: 0.6, peak: 0.18, vibratoHz: 5.1, vibratoCents: 10, release: 0.55 }),
  'marimba': R({ type1: 'sine', type2: 'sine', detune: 1, mult2: 4, gain2: 0.2, cutoffBase: 1900, cutoffVel: 1200, attack: 0.003, decayTo: 0.18, decayTime: 0.38, peak: 0.32 }),
  'kalimba': R({ type1: 'triangle', type2: 'sine', detune: 2, mult2: 3, gain2: 0.24, cutoffBase: 3000, cutoffVel: 1600, attack: 0.003, decayTo: 0.22, decayTime: 0.5, peak: 0.28 }),
};

export const instrumentLabel = (id: InstrumentVoice | undefined): string =>
  INSTRUMENT_LIBRARY.find(i => i.id === id)?.label || '🎹 Grand Piano';
