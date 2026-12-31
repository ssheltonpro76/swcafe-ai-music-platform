import React, { useState, useEffect, useRef } from 'react';
import { Play, Pause, RotateCcw, Plus, Upload, Sparkles, Volume2, Download, Music, Trash2, Repeat, Scissors, Send, SlidersHorizontal, Keyboard, X, FileDown, EyeOff } from 'lucide-react';
import { suggestLyricsChujai, generateMusicAdvice } from '../geminiService';
import { autoSaveSongToLibrary, getSavedSongsWithRecalled, SavedSong } from '../songs';
import PianoRoll from './PianoRoll';
import { MidiNote, parseMidiFile, exportMidiFile, playSynthNote, midiName, makeNoteId } from './midi';
import { registerUploadedSound } from './unifiedBrowser';
import { GUIDE_SECTIONS, SHORTCUTS, GLOSSARY, FAQ, DRUM_ROWS, DRUM_PRESETS, emptyPattern, playDrum, automationValueAt, DrumKind, DrumPattern, AutomationPoint } from './studioLearn';
import {
  PluginInstance, PluginType, PLUGIN_DEFS, PLUGIN_ORDER,
  createPluginInstance, createEffectChain, fxKey, matchPluginsFromPrompt,
} from './studioEffects';
import {
  ChordEvent, Marker, ArrSection, KEY_NAMES, PROGRESSIONS, progressionChords, chordAtBar, parseChord,
  PlayerStyle, PLAYER_STYLES, generateSessionParts, LOOP_PACK, PackItem,
  flexChannels, splitStemsApprox, BounceFormat, BOUNCE_FORMATS, encodeWavFormat,
} from './studioPro';
import {
  WamInsert, WamLibraryEntry, WamPreset, WAM_EXAMPLES, LoadedWam,
  loadWamLibrary, saveWamLibrary, loadWamPresets, saveWamPresets, loadWamPlugin,
} from './wamHost';
import { CC0_SAMPLES, Cc0Sample } from './cc0Samples';
import { analyzeHum, detectPitch, freqToMidi, HUM_INSTRUMENTS, HumInstrument } from './humToMidi';
import { INSTRUMENT_LIBRARY, InstrumentVoice, instrumentLabel } from './instruments';

/**
 * SwCafe Studio — hybrid workstation.
 *
 * Layout/workflow paradigms (original implementation, SwCafe branding throughout):
 * - Logic-style: control-bar transport, ruler, track headers, per-lane channel
 *   strip in the inspector, master bus, bounce to a mix file.
 * - Suno-style: song-structure sections overlaid on the timeline, lyrics
 *   synced to sections, replace-section and extend workflows.
 *
 * Everything here is wired to real SwCafe capabilities: MusicGen generation
 * via the Netlify function, the localStorage song library, real audio
 * playback through the Web Audio graph, and real file uploads as lanes.
 * What is approximate is labeled in the UI: the stem splitter is
 * mid/side + filter math (not a trained model), session players are
 * rule-based generators following the chord track, Flex rendering is
 * granular, WAM web plugins are live-only (not in the bounce) and
 * native VST/AU cannot run in a browser. MusicGen is instrumental-only
 * (lyrics shape the mood, they are not sung).
 */

type FadeCurve = 'linear' | 'exp' | 'log';

interface Lane {
  id: string;
  name: string;
  color: string;
  kind: 'master' | 'upload';
  audioUrl: string;
  volume: number; // 0..100
  pan: number; // -100..100
  muted: boolean;
  solo: boolean;
  /** Fine pitch in decimal semitones — 2.38 means 2 semitones + 38 cents. */
  pitch: number;
  /** Timestretch factor (0.5..2). Rate-based: it changes tempo AND pitch. */
  stretch: number;
  /** Per-clip loop: restart this clip when it ends. */
  loop: boolean;
  /** Reversed playback (re-encoded as a WAV blob for this session). */
  reverse: boolean;
  /** Original URL while reversed, so the clip can be un-reversed. */
  originalUrl?: string;
  /** Fade lengths in seconds, relative to the clip. */
  fadeIn: number;
  fadeOut: number;
  fadeCurve: FadeCurve;
  /** Hidden lanes keep playing in the mix; only their display is hidden. */
  hidden: boolean;
  /** Per-lane effect plugins (insert chain after pan, before the master bus). */
  effects: PluginInstance[];
  /** Volume automation points (seconds, 0..100); overrides fader when present. */
  automation?: AutomationPoint[];
  /** Timeline position where the clip starts (seconds). Default 0. */
  clipStart?: number;
  /** Source in-point (seconds into the file). Default 0. */
  trimStart?: number;
  /** Source out-point (seconds into the file). Default = full file. */
  trimEnd?: number;
  /** Recorded takes on this track; comp = pick the active take. */
  takes?: Take[];
  activeTakeId?: string;
  /** Record-armed for mic recording. */
  armed?: boolean;
  /** Flex preview: browser pitch-preserving stretch (preservesPitch). */
  flex?: boolean;
  /** Original URL before an applied Flex render, for revert. */
  flexOriginalUrl?: string;
  /** Third-party WAM web-plugin inserts (live only, not in bounce). */
  wamPlugins?: WamInsert[];
}

interface Take {
  id: string;
  name: string;
  audioUrl: string;
  clipStart: number;
  duration: number;
  createdAt: number;
}

/** A MIDI lane: notes played through a simple synth preview voice. */
interface MidiLane {
  id: string;
  name: string;
  color: string;
  notes: MidiNote[];
  volume: number; // 0..100
  pan: number; // -100..100
  muted: boolean;
  solo: boolean;
  hidden: boolean;
  /** Per-lane effect plugins (same insert chain as audio lanes). */
  effects: PluginInstance[];
  automation?: AutomationPoint[];
  /** Record-armed: typing/controller notes are captured while transport plays. */
  armed?: boolean;
  /** Third-party WAM web-plugin inserts (live only, not in bounce). */
  wamPlugins?: WamInsert[];
  /** Synthesized instrument voice for this track. */
  instrument?: InstrumentVoice;
}

const defaultClipProps = (): Pick<Lane, 'pitch' | 'stretch' | 'loop' | 'reverse' | 'fadeIn' | 'fadeOut' | 'fadeCurve' | 'hidden' | 'effects'> => ({
  pitch: 0, stretch: 1, loop: false, reverse: false, fadeIn: 0, fadeOut: 0, fadeCurve: 'linear', hidden: false, effects: [],
});

interface Section {
  id: string;
  label: string;
  start: number;
  end: number;
  text: string;
}

/** Live effect chain for a lane (built from its plugins, rebuilt on change). */
interface FxChain {
  input: AudioNode;
  output: AudioNode;
  nodes: AudioNode[];
  key: string;
  stop: () => void;
}

interface LaneNodes {
  el: HTMLAudioElement;
  src: MediaElementAudioSourceNode;
  gain: GainNode;
  pan: StereoPannerNode;
  analyser: AnalyserNode;
  fx?: FxChain;
}

/** Vertical level meter fed by a real AnalyserNode peak (0..1). */
const LevelMeter: React.FC<{ level: number; height: number | string }> = ({ level, height }) => (
  <div className="relative w-2 shrink-0 rounded-sm bg-black/70 border border-white/10 overflow-hidden" style={{ height }} title="Live level meter (analyser peak)">
    <div className="absolute bottom-0 left-0 right-0 transition-[height] duration-75" style={{ height: `${Math.min(100, level * 100)}%`, background: level > 0.92 ? '#ef4444' : 'linear-gradient(to top,#d4af37,#f3d27a 70%,#fbbf24)' }} />
  </div>
);

const ENGINE_URL = '/.netlify/functions/generate-music';
const LANE_COLORS = ['#d4af37', '#e8c766', '#b8912f', '#f0d98c', '#a67c2e', '#c9a227'];

/** Typing-keyboard layout for musical typing: key → semitone offset from C. */
const TYPING_MAP: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11,
  k: 12, o: 13, l: 14, p: 15, ';': 16,
};
const TYPING_KEYS = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p'];

const fmtTime = (s: number): string => {
  if (!isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
};

/** Fader % (0..100, linear gain) to dBFS-style readout: 100% = 0 dB, 50% = -6 dB. */
const volToDb = (v: number): string => (v <= 0 ? '-∞ dB' : `${(20 * Math.log10(v / 100)).toFixed(1)} dB`);
/** dB scale marks with their fader-% positions (true to the linear fader law). */
const DB_SCALE: { label: string; pct: number }[] = [
  { label: '0', pct: 100 }, { label: '-3', pct: 71 }, { label: '-6', pct: 50 },
  { label: '-12', pct: 25 }, { label: '-20', pct: 10 }, { label: '-∞', pct: 0 },
];
/** dB numbers alongside a vertical fader, aligned to fader travel. */
const DbScale: React.FC<{ height: number | string }> = ({ height }) => (
  <div className="relative w-6 shrink-0" style={{ height }} aria-hidden="true">
    {DB_SCALE.map(m => (
      <span key={m.label} className="absolute right-0 -translate-y-1/2 flex items-center gap-0.5" style={{ top: `${100 - m.pct}%` }}>
        <span className={`font-mono text-[7px] leading-none ${m.label === '0' ? 'text-amber-200 font-bold' : 'text-zinc-500'}`}>{m.label}</span>
        <span className="block w-1.5 h-px bg-zinc-500/70" />
      </span>
    ))}
  </div>
);

const barBeat = (t: number, bpm: number, beatsPerBar: number): string => {
  const beatDur = 60 / bpm;
  const barDur = beatDur * beatsPerBar;
  const bar = Math.floor(t / barDur) + 1;
  const beat = Math.floor((t % barDur) / beatDur) + 1;
  return `${bar.toString().padStart(3, '0')}.${beat}`;
};

/** Format decimal semitones as "semitones.cents", e.g. 2.38. */
const formatPitch = (p: number): string => {
  const sign = p < 0 ? '-' : '';
  const abs = Math.abs(p);
  const semis = Math.floor(abs + 1e-6);
  const cents = Math.round((abs - semis) * 100);
  return `${sign}${semis}.${cents.toString().padStart(2, '0')}`;
};

/** Parse "2.38" as 2 semitones + 38 cents (digits after the dot are cents). */
const parsePitchText = (text: string): number | null => {
  const m = text.trim().match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const cents = m[3] ? parseInt(m[3], 10) : 0;
  if (cents > 99) return null;
  const total = parseInt(m[2], 10) + cents / 100;
  return (m[1] === '-' ? -1 : 1) * total;
};

/** Playback-rate multiplier for a pitch in decimal semitones. */
const pitchRate = (pitch: number): number => Math.pow(2, pitch / 12);

/** Curve shape for a 0..1 fade progress: linear, exponential, logarithmic. */
const applyCurve = (x: number, curve: FadeCurve): number => {
  const c = Math.min(1, Math.max(0, x));
  if (curve === 'exp') return c * c;
  if (curve === 'log') return 1 - (1 - c) * (1 - c);
  return c;
};

/** SVG path for a fade curve drawn in a 100x40 box. */
const fadePath = (shape: FadeCurve, dir: 'in' | 'out'): string => {
  const pts: string[] = [];
  for (let i = 0; i <= 12; i++) {
    const x = (i / 12) * 100;
    const gain = dir === 'in' ? applyCurve(i / 12, shape) : applyCurve(1 - i / 12, shape);
    const y = 40 * (1 - gain);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
};

/** Split lyrics into sections on bracketed headers ([Intro], [Verse 1], ...). */
const parseSections = (lyrics: string, duration: number): Section[] => {
  const text = (lyrics || '').trim();
  if (!text) return [{ id: 'full', label: 'Full Song', start: 0, end: duration, text: '' }];
  const headerRe = /^\[(.+?)\]\s*$/gm;
  const matches = [...text.matchAll(headerRe)];
  if (matches.length === 0) return [{ id: 'full', label: 'Full Song', start: 0, end: duration, text }];
  const raw: { label: string; startIdx: number; endIdx: number }[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const startIdx = (m.index ?? 0) + m[0].length;
    const endIdx = i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;
    raw.push({ label: m[1].trim(), startIdx, endIdx });
  }
  const total = Math.max(1, text.length);
  return raw.map((r, i) => ({
    id: `sec-${i}`,
    label: r.label,
    start: (r.startIdx / total) * duration,
    end: i + 1 < raw.length ? (raw[i + 1].startIdx / total) * duration : duration,
    text: text.slice(r.startIdx, r.endIdx).trim(),
  }));
};

/** Deterministic placeholder peaks (used only when real decode fails). */
const seededPeaks = (seed: string, n: number): number[] => {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16;
    const r = (h >>> 0) / 4294967295;
    out.push(0.18 + Math.abs(Math.sin(i * 0.35 + r * 2.1)) * 0.55 + r * 0.25);
  }
  return out;
};

const StudioView: React.FC<{ onOpenVoice: () => void; onPlay?: (title: string, artist: string, cover: string, audioUrl?: string) => void }> = ({ onOpenVoice, onPlay }) => {
  // --- Session / library ---
  const [library, setLibrary] = useState<SavedSong[]>([]);
  const [loadedSong, setLoadedSong] = useState<SavedSong | null>(null);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [selectedLaneId, setSelectedLaneId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // --- Transport ---
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bpm, setBpm] = useState(120);
  const [timeSignature, setTimeSignature] = useState('4/4');
  const [speed, setSpeed] = useState(1);
  const [masterVolume, setMasterVolume] = useState(80);
  const [loopOn, setLoopOn] = useState(false);
  const [loopStart, setLoopStart] = useState(0);
  const [loopEnd, setLoopEnd] = useState(0);

  // --- Generate form ---
  const [genTitle, setGenTitle] = useState('');
  const [genStyle, setGenStyle] = useState('atmospheric, cinematic soul');
  const [genLyrics, setGenLyrics] = useState('[Intro]\n[Verse]\n[Chorus]\n[Outro]');
  const [genLength, setGenLength] = useState(30);
  const [isGenerating, setIsGenerating] = useState(false);
  const [genStatus, setGenStatus] = useState('');

  // --- Inspector / lyrics ---
  const setInspectorTab = (_tab: 'channel') => { /* Channel only — no Lyrics tab in the Inspector (Stephen, Dec 30) */ };
  const [copilotAdvice, setCopilotAdvice] = useState<string | null>(null);
  const [isAskingCopilot, setIsAskingCopilot] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionText, setEditingSectionText] = useState('');
  const [isBouncing, setIsBouncing] = useState(false);

  // --- Clip Settings panel / rename / reverse ---
  const [clipPanelOpen, setClipPanelOpen] = useState(false);
  const [renamingLaneId, setRenamingLaneId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [reversingLaneId, setReversingLaneId] = useState<string | null>(null);
  const [pitchText, setPitchText] = useState('0.00');
  const [laneDurations, setLaneDurations] = useState<Record<string, number>>({});

  // --- Effects rack / plugin builder ---
  const [pluginPrompt, setPluginPrompt] = useState('');
  const [pluginPromptNote, setPluginPromptNote] = useState<string | null>(null);

  // --- MIDI lanes / piano roll ---
  const [midiLanes, setMidiLanes] = useState<MidiLane[]>([]);
  const [selectedMidiLaneId, setSelectedMidiLaneId] = useState<string | null>(null);
  const [editingMidiLaneId, setEditingMidiLaneId] = useState<string | null>(null);
  const [midiStatus, setMidiStatus] = useState<'off' | 'connecting' | 'on' | 'unsupported'>('off');
  const [midiInputs, setMidiInputs] = useState<string[]>([]);

  // --- Musical typing ---
  const [typingOn, setTypingOn] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(() => { try { return localStorage.getItem('swcafe-mixer-open') !== '0'; } catch { return true; } });
  const toggleMixer = () => setMixerOpen(prev => { try { localStorage.setItem('swcafe-mixer-open', prev ? '0' : '1'); } catch { /* session only */ } return !prev; });
  const [browserSearch, setBrowserSearch] = useState('');
  const [browserCat, setBrowserCat] = useState('Loops & One-Shots');
  const [browserTab, setBrowserTab] = useState<'Loops' | 'One-Shots'>('Loops');
  const [quantize, setQuantize] = useState('Off');
  const [qSwing, setQSwing] = useState(50);
  const [snapOn, setSnapOn] = useState(true);
  const [leftOpen, setLeftOpen] = useState(() => { try { return localStorage.getItem('swcafe-browser-open') !== '0'; } catch { return true; } });
  const toggleBrowser = () => setLeftOpen(prev => { try { localStorage.setItem('swcafe-browser-open', prev ? '0' : '1'); } catch { /* session only */ } return !prev; });
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [arpOn, setArpOn] = useState(false);
  const [chordOn, setChordOn] = useState(false);
  const [typingOctave, setTypingOctave] = useState(0);
  const [heldKeys, setHeldKeys] = useState<string[]>([]);
  // --- Beginner guide / project / sequencer panels ---
  const [panel, setPanel] = useState<'learn' | 'project' | 'sequencer' | 'players' | 'arrange' | 'plugins' | 'hum' | null>(null);
  const [guideDone, setGuideDone] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('swcafe-studio-guide-v1') || '{}'); } catch { return {}; } });
  const [guideTab, setGuideTab] = useState<'steps' | 'shortcuts' | 'glossary' | 'faq'>('steps');
  const [projectName, setProjectName] = useState('');
  const [savedProjects, setSavedProjects] = useState<{ name: string; savedAt: number }[]>(() => { try { return (JSON.parse(localStorage.getItem('swcafe-studio-projects-v1') || '[]') as {name:string;savedAt:number}[]).map(x => ({ name: x.name, savedAt: x.savedAt })); } catch { return []; } });
  const [pattern, setPattern] = useState<DrumPattern>(() => DRUM_PRESETS[0].pattern);
  const [seqPlaying, setSeqPlaying] = useState(false);
  const [seqStep, setSeqStep] = useState(-1);
  const [seqVolume, setSeqVolume] = useState(85);
  const [seqSync, setSeqSync] = useState(true);
  // --- Pro batch: chords/markers/sections, players, bounce, WAM, undo ---
  const [chords, setChords] = useState<ChordEvent[]>([]);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [arrSections, setArrSections] = useState<ArrSection[]>([]);
  const [playerStyle, setPlayerStyle] = useState<PlayerStyle>('Soul / R&B');
  const [playerKey, setPlayerKey] = useState('C');
  const [playerProg, setPlayerProg] = useState(PROGRESSIONS[0].name);
  const [playerBars, setPlayerBars] = useState(4);
  const [playerCx, setPlayerCx] = useState(50);
  const [playerSeed, setPlayerSeed] = useState(7);
  const [bounceFormat, setBounceFormat] = useState<BounceFormat>('wav16');
  const [bounceRate, setBounceRate] = useState(44100);
  const [bounceMono, setBounceMono] = useState(false);
  const [flexBusyId, setFlexBusyId] = useState<string | null>(null);
  const [splitBusy, setSplitBusy] = useState(false);
  const [wamLibrary, setWamLibrary] = useState<WamLibraryEntry[]>(() => loadWamLibrary());
  const [wamPresets, setWamPresets] = useState<WamPreset[]>(() => loadWamPresets());
  const [wamName, setWamName] = useState('');
  const [wamUrl, setWamUrl] = useState('');
  const [wamBusy, setWamBusy] = useState<string | null>(null);
  const [wamGuiFor, setWamGuiFor] = useState<string | null>(null);
  const wamGuiRef = useRef<HTMLDivElement | null>(null);
  const [humInstrument, setHumInstrument] = useState<HumInstrument>('grand-piano');
  const [humQuantize, setHumQuantize] = useState('1/8');
  const [humOctave, setHumOctave] = useState(0);
  const [humRecording, setHumRecording] = useState(false);
  const [humLiveNote, setHumLiveNote] = useState<string>('—');
  const [humStatus, setHumStatus] = useState('');
  const humRecRef = useRef<{ rec: MediaRecorder; stream: MediaStream; chunks: Blob[]; timer: ReturnType<typeof setInterval> } | null>(null);
  const humChunksRef = useRef<Blob[]>([]);
  const humFileRef = useRef<HTMLInputElement | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  // --- Recording / metronome / zoom / meters ---
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [countInOn, setCountInOn] = useState(false);
  const [counting, setCounting] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [micMonitorOn, setMicMonitorOn] = useState(false);
  const [zoomPx, setZoomPx] = useState(0); // 0 = fit width; else px per second
  const [levels, setLevels] = useState<Record<string, number>>({});
  const projectFileRef = useRef<HTMLInputElement | null>(null);
  const seqRef = useRef<{ timer: ReturnType<typeof setInterval> | null; nextTime: number; step: number }>({ timer: null, nextTime: 0, step: 0 });
  const patternRef = useRef(pattern); patternRef.current = pattern;
  const bpmRef = useRef(bpm); bpmRef.current = bpm;
  const qSwingRef = useRef(qSwing); qSwingRef.current = qSwing;
  const seqVolumeRef = useRef(seqVolume); seqVolumeRef.current = seqVolume;
  const seqSyncRef = useRef(seqSync); seqSyncRef.current = seqSync;

  // --- Audio graph refs (always current; avoids stale closures in element callbacks) ---
  const ctxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const nodesRef = useRef<Map<string, LaneNodes>>(new Map());
  const lanesRef = useRef<Lane[]>([]);
  const speedRef = useRef(1);
  const loopRef = useRef({ on: false, start: 0, end: 0 });
  const cancelRequestedRef = useRef(false);
  const activePredictionIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const midiFileInputRef = useRef<HTMLInputElement | null>(null);
  const [peaks, setPeaks] = useState<Record<string, number[]>>({});

  // --- Refs for transport / MIDI scheduling / musical typing ---
  const isPlayingRef = useRef(false);
  const currentTimeRef = useRef(0);
  const transportRef = useRef({ ctxTime: 0, offset: 0 });
  const triggeredNotesRef = useRef<Set<string>>(new Set());
  const rafRef = useRef<number | null>(null);
  const midiVoicesRef = useRef<Map<string, () => void>>(new Map());
  const midiNodesRef = useRef<Map<string, { gain: GainNode; pan: StereoPannerNode; analyser: AnalyserNode; fx?: FxChain }>>(new Map());
  const midiLanesRef = useRef<MidiLane[]>([]);
  const typingVoicesRef = useRef<Map<string, Array<() => void>>>(new Map());
  const arpHeldRef = useRef<Map<string, number>>(new Map());
  const arpIndexRef = useRef(0);
  const arpTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const arpVoiceRef = useRef<(() => void) | null>(null);
  const webMidiVoicesRef = useRef<Map<number, () => void>>(new Map());
  const masterAnalyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recStartRef = useRef(0);
  const recTargetRef = useRef<string | null>(null);
  const isRecordingRef = useRef(false);
  const metronomeRef = useRef(false);
  const lastBeatRef = useRef(-1);
  const midiRecOpenRef = useRef<Map<string, { pitch: number; start: number; velocity: number }>>(new Map());
  const suppressSeekRef = useRef(false);
  const effDurationRef = useRef(0);
  const gridDurRef = useRef(0);
  const countTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webMidiAccessRef = useRef<unknown>(null);
  // WAM chains per lane: fx.output -> input -> [enabled WAM nodes] -> output -> analyser
  const wamChainsRef = useRef<Map<string, { input: GainNode; output: GainNode; loaded: Map<string, LoadedWam> }>>(new Map());
  const chordsRef = useRef<ChordEvent[]>([]); chordsRef.current = chords;
  const undoStackRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const lastSnapshotRef = useRef<string | null>(null);
  const applyingHistoryRef = useRef(false);

  useEffect(() => { lanesRef.current = lanes; }, [lanes]);
  useEffect(() => { midiLanesRef.current = midiLanes; }, [midiLanes]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { loopRef.current = { on: loopOn, start: loopStart, end: loopEnd }; }, [loopOn, loopStart, loopEnd]);
  useEffect(() => { metronomeRef.current = metronomeOn; }, [metronomeOn]);

  // Rebuild a lane's effect chain whenever its plugin list changes.
  // The chain sits between the lane's pan node and the master bus, so
  // plugins hear the lane's level/pan and feed the master.
  useEffect(() => {
    const ctx = ctxRef.current;
    const master = masterGainRef.current;
    if (!ctx || !master) return;
    const rebuild = (
      laneId: string,
      pan: StereoPannerNode,
      current: FxChain | undefined,
      effects: PluginInstance[],
      setFx: (fx: FxChain) => void,
      analyser?: AnalyserNode
    ) => {
      const key = fxKey(effects);
      if (current?.key === key) return;
      if (current) {
        try { pan.disconnect(); } catch { /* noop */ }
        current.nodes.forEach(n => { try { n.disconnect(); } catch { /* noop */ } });
        current.stop();
      }
      const built = createEffectChain(ctx, effects);
      pan.connect(built.input);
      // WAM inserts sit between the built-in chain and the analyser.
      const wam = wamChainsRef.current.get(laneId);
      built.output.connect(wam ? wam.input : (analyser || master));
      setFx({ ...built, key });
    };
    lanesRef.current.forEach(lane => {
      const nodes = nodesRef.current.get(lane.id);
      if (nodes) rebuild(lane.id, nodes.pan, nodes.fx, lane.effects, fx => { nodes.fx = fx; }, nodes.analyser);
    });
    midiLanesRef.current.forEach(lane => {
      const nodes = midiNodesRef.current.get(lane.id);
      if (nodes) rebuild(lane.id, nodes.pan, nodes.fx, lane.effects, fx => { nodes.fx = fx; }, nodes.analyser);
    });
  }, [lanes, midiLanes]);
  // Keep the pitch text field in sync with the selected clip.
  const selectedLaneForPitch = lanes.find(l => l.id === selectedLaneId) || null;
  useEffect(() => {
    setPitchText(selectedLaneForPitch ? formatPitch(selectedLaneForPitch.pitch) : '0.00');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLaneId]);
  useEffect(() => {
    if (masterGainRef.current && ctxRef.current) {
      masterGainRef.current.gain.setTargetAtTime((masterVolume / 100) * 0.9, ctxRef.current.currentTime, 0.03);
    }
  }, [masterVolume]);

  // Load library on mount and refresh when other views save songs.
  useEffect(() => {
    const load = () => setLibrary(getSavedSongsWithRecalled());
    load();
    const onUpdate = () => load();
    window.addEventListener('swcafe_library_updated', onUpdate);
    return () => window.removeEventListener('swcafe_library_updated', onUpdate);
  }, []);

  // Teardown graph on unmount.
  useEffect(() => () => teardownGraph(), []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 5500);
  };

  const beatsPerBar = parseInt(timeSignature.split('/')[0], 10) || 4;

  // Sections derive from the loaded song's lyrics and the real duration.
  const sections: Section[] = loadedSong ? parseSections(loadedSong.lyrics, duration > 0 ? duration : 60) : [];
  const activeSection = sections.length > 0
    ? sections.reduce((acc, s) => (currentTime >= s.start ? s : acc), sections[0])
    : null;

  const ensureGraph = (): AudioContext | null => {
    if (ctxRef.current) return ctxRef.current;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = (masterVolume / 100) * 0.9;
    const masterAnalyser = ctx.createAnalyser();
    masterAnalyser.fftSize = 512;
    master.connect(masterAnalyser);
    masterAnalyser.connect(ctx.destination);
    ctxRef.current = ctx;
    masterGainRef.current = master;
    masterAnalyserRef.current = masterAnalyser;
    return ctx;
  };

  /** Playback-rate multiplier: global speed × stretch × pitch. In Flex
   *  preview the browser preserves pitch, so pitch is baked by Apply
   *  Flex instead of riding the rate. */
  const effectiveRate = (lane: Lane, speedVal: number = speedRef.current): number =>
    Math.max(0.25, Math.min(4, speedVal * lane.stretch * (lane.flex ? 1 : pitchRate(lane.pitch))));

  const applyLaneRate = (lane: Lane) => {
    const nodes = nodesRef.current.get(lane.id);
    if (!nodes) return;
    const el = nodes.el as HTMLAudioElement & { preservesPitch?: boolean; mozPreservesPitch?: boolean; webkitPreservesPitch?: boolean };
    el.preservesPitch = !!lane.flex;
    el.mozPreservesPitch = !!lane.flex;
    el.webkitPreservesPitch = !!lane.flex;
    nodes.el.playbackRate = effectiveRate(lane);
  };

  // --- Clip geometry: timeline offset + source trim (real editing) ---
  const rateFactor = (lane: Lane): number => Math.max(0.1, lane.stretch * (lane.flex ? 1 : pitchRate(lane.pitch)));
  const clipStartOf = (lane: Lane): number => lane.clipStart || 0;
  const trimStartOf = (lane: Lane): number => lane.trimStart || 0;
  const trimEndOf = (lane: Lane): number => lane.trimEnd ?? (laneDurations[lane.id] || duration || 0);
  const clipLenOf = (lane: Lane): number => Math.max(0, (trimEndOf(lane) - trimStartOf(lane)) / rateFactor(lane));
  const clipEndOf = (lane: Lane): number => clipStartOf(lane) + clipLenOf(lane);
  const sourceTimeFor = (lane: Lane, t: number): number =>
    Math.max(0, trimStartOf(lane) + (t - clipStartOf(lane)) * rateFactor(lane));
  const inClipRegion = (lane: Lane, t: number): boolean =>
    t >= clipStartOf(lane) - 0.001 && (trimEndOf(lane) <= 0 || t <= clipEndOf(lane) + 0.05);

  /** Fade multiplier (0..1) for a lane at timeline time t (clip-local). */
  const fadeFactor = (lane: Lane, t: number): number => {
    const local = t - clipStartOf(lane);
    const dur = clipLenOf(lane) || laneDurations[lane.id] || duration || 0;
    let f = 1;
    if (lane.fadeIn > 0 && local < lane.fadeIn) f = Math.min(f, applyCurve(Math.max(0, local) / lane.fadeIn, lane.fadeCurve));
    if (lane.fadeOut > 0 && dur > 0 && local > dur - lane.fadeOut) {
      f = Math.min(f, applyCurve(Math.max(0, dur - local) / lane.fadeOut, lane.fadeCurve));
    }
    return Math.max(0, Math.min(1, f));
  };

  const stopMidiVoices = () => {
    midiVoicesRef.current.forEach(stop => { try { stop(); } catch { /* noop */ } });
    midiVoicesRef.current.clear();
    triggeredNotesRef.current.clear();
    if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
  };

  const stopTypingVoices = () => {
    typingVoicesRef.current.forEach(stops => stops.forEach(s => { try { s(); } catch { /* noop */ } }));
    typingVoicesRef.current.clear();
    arpHeldRef.current.clear();
    setHeldKeys([]);
    if (arpTimerRef.current) { clearInterval(arpTimerRef.current); arpTimerRef.current = null; }
    if (arpVoiceRef.current) { try { arpVoiceRef.current(); } catch { /* noop */ } arpVoiceRef.current = null; }
  };

  const teardownGraph = () => {
    stopMidiVoices();
    stopTypingVoices();
    nodesRef.current.forEach(n => {
      try { n.el.pause(); } catch { /* noop */ }
      try { n.src.disconnect(); n.gain.disconnect(); n.pan.disconnect(); } catch { /* noop */ }
      if (n.fx) {
        n.fx.nodes.forEach(x => { try { x.disconnect(); } catch { /* noop */ } });
        n.fx.stop();
      }
    });
    nodesRef.current.clear();
    midiNodesRef.current.forEach(n => {
      try { n.gain.disconnect(); n.pan.disconnect(); } catch { /* noop */ }
      if (n.fx) {
        n.fx.nodes.forEach(x => { try { x.disconnect(); } catch { /* noop */ } });
        n.fx.stop();
      }
    });
    midiNodesRef.current.clear();
    wamChainsRef.current.forEach(chain => {
      chain.loaded.forEach(l => l.destroy());
      try { chain.input.disconnect(); chain.output.disconnect(); } catch { /* noop */ }
    });
    wamChainsRef.current.clear();
    if (ctxRef.current) {
      ctxRef.current.close().catch(() => undefined);
      ctxRef.current = null;
      masterGainRef.current = null;
    }
  };

  const applyMix = () => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const anySolo = lanesRef.current.some(l => l.solo) || midiLanesRef.current.some(l => l.solo);
    lanesRef.current.forEach(lane => {
      const nodes = nodesRef.current.get(lane.id);
      if (!nodes) return;
      const autoV = automationValueAt(lane.automation, currentTimeRef.current);
      const base = lane.muted ? 0 : (anySolo && !lane.solo ? 0 : (autoV !== null ? autoV : lane.volume) / 100);
      nodes.gain.gain.setTargetAtTime(base * fadeFactor(lane, currentTimeRef.current) * (inClipRegion(lane, currentTimeRef.current) ? 1 : 0), ctx.currentTime, 0.03);
      nodes.pan.pan.setTargetAtTime(lane.pan / 100, ctx.currentTime, 0.03);
    });
    midiLanesRef.current.forEach(lane => {
      const nodes = midiNodesRef.current.get(lane.id);
      if (!nodes) return;
      const autoV = automationValueAt(lane.automation, currentTimeRef.current);
      const base = lane.muted ? 0 : (anySolo && !lane.solo ? 0 : (autoV !== null ? autoV : lane.volume) / 100);
      nodes.gain.gain.setTargetAtTime(base, ctx.currentTime, 0.03);
      nodes.pan.pan.setTargetAtTime(lane.pan / 100, ctx.currentTime, 0.03);
    });
  };

  const ensureLaneNode = (lane: Lane, isMaster: boolean): LaneNodes | null => {
    const existing = nodesRef.current.get(lane.id);
    if (existing) return existing;
    const ctx = ensureGraph();
    if (!ctx || !masterGainRef.current) return null;
    const el = new Audio();
    el.preload = 'auto';
    el.src = lane.audioUrl;
    const elFlex = el as HTMLAudioElement & { preservesPitch?: boolean };
    elFlex.preservesPitch = !!lane.flex;
    el.playbackRate = effectiveRate(lane);
    const src = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner();
    // Insert chain: source -> gain -> pan -> [effects] -> master bus.
    const built = createEffectChain(ctx, lane.effects);
    const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
    src.connect(gain); gain.connect(pan);
    pan.connect(built.input);
    const wam = ensureWamChain(lane.id, analyser);
    built.output.connect(wam ? wam.input : analyser);
    analyser.connect(masterGainRef.current);
    const nodes: LaneNodes = { el, src, gain, pan, analyser, fx: { ...built, key: fxKey(lane.effects) } };
    nodesRef.current.set(lane.id, nodes);
    el.addEventListener('ended', () => {
      // Per-clip loop: restart this clip while the transport is playing.
      if (lane.loop && isPlayingRef.current) {
        try { el.currentTime = 0; void el.play(); } catch { /* noop */ }
      }
    });
    el.addEventListener('loadedmetadata', () => {
      if (isMaster) setDuration(el.duration || 0);
      setLaneDurations(prev => ({ ...prev, [lane.id]: el.duration || 0 }));
    });
    return nodes;
  };

  const seekAll = (t: number) => {
    stopMidiVoices();
    nodesRef.current.forEach((n, id) => {
      const lane = lanesRef.current.find(l => l.id === id);
      const src = lane ? sourceTimeFor(lane, t) : t;
      try { n.el.currentTime = Math.min(src, n.el.duration || src); } catch { /* noop */ }
    });
    currentTimeRef.current = t;
    setCurrentTime(t);
    lastBeatRef.current = -1;
    if (isPlayingRef.current) startMidiScheduler();
  };

  /** Timeline time right now, from the transport clock (speed-aware). */
  const transportNow = (): number => {
    const ctx = ctxRef.current;
    if (!ctx || !isPlayingRef.current) return currentTimeRef.current;
    const tr = transportRef.current;
    return tr.offset + (ctx.currentTime - tr.ctxTime) * speedRef.current;
  };

  /** Metronome / count-in click (accent on the bar). */
  const playClick = (when: number, accent: boolean) => {
    const ctx = ctxRef.current;
    if (!ctx || !masterGainRef.current) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = accent ? 1568 : 1046;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.25, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.09);
    osc.connect(g); g.connect(masterGainRef.current);
    osc.start(when); osc.stop(when + 0.12);
  };

  /** MIDI lane gain/pan nodes in the live graph (created lazily). */
  const ensureMidiNodes = (lane: MidiLane): { gain: GainNode; pan: StereoPannerNode; analyser: AnalyserNode; fx?: FxChain } | null => {
    const existing = midiNodesRef.current.get(lane.id);
    if (existing) return existing;
    const ctx = ensureGraph();
    if (!ctx || !masterGainRef.current) return null;
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner();
    // Insert chain: synth voice -> gain -> pan -> [effects] -> master bus.
    const built = createEffectChain(ctx, lane.effects);
    const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
    gain.connect(pan);
    pan.connect(built.input);
    const wam = ensureWamChain(lane.id, analyser);
    built.output.connect(wam ? wam.input : analyser);
    analyser.connect(masterGainRef.current);
    const nodes = { gain, pan, analyser, fx: { ...built, key: fxKey(lane.effects) } };
    midiNodesRef.current.set(lane.id, nodes);
    return nodes;
  };

  /** Schedule MIDI notes ahead of the playhead while the transport runs. */
  const midiTick = () => {
    const ctx = ctxRef.current;
    if (!ctx || !isPlayingRef.current) return;
    const tr = transportRef.current;
    const now = tr.offset + (ctx.currentTime - tr.ctxTime) * speedRef.current;
    const anySolo = lanesRef.current.some(l => l.solo) || midiLanesRef.current.some(l => l.solo);
    midiLanesRef.current.forEach(lane => {
      const audible = !lane.muted && (!anySolo || lane.solo);
      if (!audible) return;
      const nodes = ensureMidiNodes(lane);
      if (!nodes) return;
      lane.notes.forEach(note => {
        if (note.start <= now && note.end > now && !triggeredNotesRef.current.has(note.id)) {
          triggeredNotesRef.current.add(note.id);
          const stop = playSynthNote(ctx, nodes.gain, {
            midi: note.pitch, velocity: note.velocity,
            when: ctx.currentTime, duration: Math.max(0.05, note.end - now),
            instrument: lane.instrument || 'grand-piano',
          });
          midiVoicesRef.current.set(note.id, stop);
        }
      });
    });
    rafRef.current = requestAnimationFrame(midiTick);
  };

  const startMidiScheduler = () => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    stopMidiVoices();
    transportRef.current = { ctxTime: ctx.currentTime, offset: currentTimeRef.current };
    rafRef.current = requestAnimationFrame(midiTick);
  };

  const playAll = () => {
    const ctx = ensureGraph();
    if (!ctx) { showToast('Audio is not available in this browser.'); return; }
    if (ctx.state === 'suspended') void ctx.resume();
    lanesRef.current.forEach((lane, i) => ensureLaneNode(lane, i === 0));
    midiLanesRef.current.forEach(lane => ensureMidiNodes(lane));
    applyMix();
    nodesRef.current.forEach((n, id) => {
      const lane = lanesRef.current.find(l => l.id === id);
      if (lane) {
        n.el.playbackRate = effectiveRate(lane);
        try { n.el.currentTime = Math.min(sourceTimeFor(lane, currentTimeRef.current), n.el.duration || sourceTimeFor(lane, currentTimeRef.current)); } catch { /* noop */ }
        if (!inClipRegion(lane, currentTimeRef.current)) { try { n.el.pause(); } catch { /* noop */ } return; }
      }
      n.el.play().catch(() => undefined);
    });
    isPlayingRef.current = true;
    setIsPlaying(true);
    startMidiScheduler();
    if (seqSyncRef.current) startSequencer();
  };

  const pauseAll = () => {
    if (isRecordingRef.current) {
      isRecordingRef.current = false;
      setIsRecording(false);
      const rec = recorderRef.current;
      if (rec && rec.state !== 'inactive') rec.stop();
    }
    if (countTimerRef.current) { clearTimeout(countTimerRef.current); countTimerRef.current = null; }
    setCounting(null);
    stopSequencer();
    stopMidiVoices();
    nodesRef.current.forEach(n => { try { n.el.pause(); } catch { /* noop */ } });
    isPlayingRef.current = false;
    setIsPlaying(false);
  };

  const stopAll = () => { pauseAll(); seekAll(0); };

  /** Play, with a one-bar count-in first when enabled. */
  const playWithCountIn = (then?: () => void) => {
    const ctx = ensureGraph();
    if (!ctx) { showToast('Audio is not available in this browser.'); return; }
    if (ctx.state === 'suspended') void ctx.resume();
    if (!countInOn) { playAll(); then?.(); return; }
    const beatDur = 60 / bpmRef.current;
    const start = ctx.currentTime + 0.08;
    for (let i = 0; i < beatsPerBar; i++) playClick(start + i * beatDur, i === 0);
    let shown = beatsPerBar;
    setCounting(shown);
    const tickUi = () => {
      shown -= 1;
      if (shown > 0) { setCounting(shown); countTimerRef.current = setTimeout(tickUi, beatDur * 1000); }
      else setCounting(null);
    };
    countTimerRef.current = setTimeout(tickUi, beatDur * 1000);
    window.setTimeout(() => { playAll(); then?.(); }, beatsPerBar * beatDur * 1000 + 80);
  };

  const togglePlay = () => {
    if (isRecordingRef.current) { void stopRecording(); return; }
    if (lanes.length === 0 && midiLanes.length === 0 && !seqSync && !midiLanes.some(l => l.armed)) { showToast('Load a song, add a track, or open the Step Sequencer first.'); return; }
    if (isPlaying) pauseAll(); else playWithCountIn();
  };

  // --- Mic recording: real getUserMedia + MediaRecorder, takes + comp ---
  const finishRecording = async (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    let dur = 0;
    try {
      const off = new OfflineAudioContext(1, 1, 44100);
      const decoded = await off.decodeAudioData(await blob.arrayBuffer());
      dur = decoded.duration;
    } catch { /* duration unknown; element metadata will fill it */ }
    const startAt = recStartRef.current;
    const targetId = recTargetRef.current;
    const take: Take = { id: `take-${Date.now()}`, name: '', audioUrl: url, clipStart: startAt, duration: dur, createdAt: Date.now() };
    const target = targetId ? lanesRef.current.find(l => l.id === targetId) : undefined;
    if (target) {
      take.name = `Take ${(target.takes?.length || 0) + 1}`;
      const nodes = nodesRef.current.get(target.id);
      if (nodes) { nodes.el.src = url; nodes.el.load(); }
      updateLane(target.id, {
        audioUrl: url, clipStart: startAt, trimStart: 0, trimEnd: dur || undefined,
        takes: [...(target.takes || []), take], activeTakeId: take.id,
      });
      setSelectedLaneId(target.id);
      void computePeaks(target.id, url);
      showToast(`${take.name} recorded on ${target.name} at ${fmtTime(startAt)} — pick takes in the grid header to comp.`);
    } else {
      take.name = 'Take 1';
      const lane: Lane = {
        id: `rec-${Date.now()}`, name: 'Vocal', color: '#f0d98c', kind: 'upload',
        audioUrl: url, volume: 85, pan: 0, muted: false, solo: false, ...defaultClipProps(),
        clipStart: startAt, trimStart: 0, trimEnd: dur || undefined, takes: [take], activeTakeId: take.id, armed: true,
      };
      setLanes(prev => [...prev.map(l => ({ ...l, armed: false })), lane]);
      setSelectedLaneId(lane.id);
      void computePeaks(lane.id, url);
      showToast(`Vocal take recorded at ${fmtTime(startAt)} — arm stays on, record again to stack another take.`);
    }
  };

  const stopRecording = async () => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop(); // onstop finishes the take
    isRecordingRef.current = false;
    setIsRecording(false);
    pauseAll();
  };

  const startRecording = async () => {
    if (isRecordingRef.current) { void stopRecording(); return; }
    const midiArmed = midiLanesRef.current.some(l => l.armed);
    const audioArmed = lanesRef.current.find(l => l.armed);
    if (midiArmed && !audioArmed) {
      // MIDI-only record: transport + count-in; armed lane captures notes.
      if (!typingOn) setTypingOn(true);
      playWithCountIn(() => showToast('Recording MIDI — play the typing keys or your controller; notes land in the armed Inst track.'));
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Mic recording is not supported in this browser.');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      showToast('Microphone permission was denied — allow mic access in the browser to record.');
      return;
    }
    const ctx = ensureGraph();
    if (!ctx) { stream.getTracks().forEach(t => t.stop()); showToast('Audio is not available in this browser.'); return; }
    if (ctx.state === 'suspended') void ctx.resume();
    micStreamRef.current = stream;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
      src.connect(analyser);
      if (micMonitorOn && masterGainRef.current) src.connect(masterGainRef.current);
      micSourceRef.current = src;
      micAnalyserRef.current = analyser;
    } catch { /* meter/monitor optional; recording still works */ }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => {
      try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
    });
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    recChunksRef.current = [];
    rec.ondataavailable = (e) => { if (e.data.size > 0) recChunksRef.current.push(e.data); };
    rec.onstop = () => {
      const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' });
      stream.getTracks().forEach(t => t.stop());
      micStreamRef.current = null;
      micAnalyserRef.current = null;
      if (micSourceRef.current) { try { micSourceRef.current.disconnect(); } catch { /* noop */ } micSourceRef.current = null; }
      recorderRef.current = null;
      if (blob.size > 0) void finishRecording(blob);
      else showToast('Recording came back empty — check the mic and try again.');
    };
    recorderRef.current = rec;
    recTargetRef.current = audioArmed?.id || null;
    playWithCountIn(() => {
      recStartRef.current = currentTimeRef.current;
      rec.start(250);
      isRecordingRef.current = true;
      setIsRecording(true);
      showToast(audioArmed ? `Recording on ${audioArmed.name}… press ● or Space to stop.` : 'Recording a new Vocal track… press ● or Space to stop.');
    });
  };

  /** Comp: make a take the active one on its track. */
  const selectTake = (lane: Lane, takeId: string) => {
    const take = lane.takes?.find(t => t.id === takeId);
    if (!take) return;
    const nodes = nodesRef.current.get(lane.id);
    if (nodes) { nodes.el.src = take.audioUrl; nodes.el.load(); }
    updateLane(lane.id, { audioUrl: take.audioUrl, clipStart: take.clipStart, trimStart: 0, trimEnd: take.duration || undefined, activeTakeId: takeId });
    void computePeaks(lane.id, take.audioUrl);
    showToast(`Comp: ${take.name} is now playing on ${lane.name}.`);
  };

  // --- MIDI note capture into the armed Inst lane ---
  const captureNoteOn = (key: string, pitch: number, velocity: number) => {
    if (!isPlayingRef.current) return;
    if (!midiLanesRef.current.some(l => l.armed)) return;
    midiRecOpenRef.current.set(key, { pitch, start: transportNow(), velocity });
  };
  const captureNoteOff = (key: string) => {
    const open = midiRecOpenRef.current.get(key);
    if (!open) return;
    midiRecOpenRef.current.delete(key);
    const lane = midiLanesRef.current.find(l => l.armed);
    if (!lane) return;
    let start = open.start;
    let end = Math.max(start + 0.05, transportNow());
    if (quantize !== 'Off') {
      const div = quantize === '1/4' ? 1 : quantize === '1/8' ? 2 : 4;
      const grid = 60 / bpmRef.current / div;
      start = Math.round(start / grid) * grid;
      end = Math.max(start + grid / 2, Math.round(end / grid) * grid);
    }
    const note: MidiNote = { id: makeNoteId(), pitch: open.pitch, start, end, velocity: open.velocity };
    setMidiLanes(prev => prev.map(l => (l.id === lane.id ? { ...l, notes: [...l.notes, note].sort((a, b) => a.start - b.start) } : l)));
  };

  // --- Clip editing: split / duplicate (drag + trim handles on the waveform) ---
  const splitLaneAtPlayhead = (lane: Lane) => {
    const t = currentTimeRef.current;
    if (t <= clipStartOf(lane) + 0.05 || t >= clipEndOf(lane) - 0.05) {
      showToast('Move the playhead inside the clip to split it there.');
      return;
    }
    const splitSrc = sourceTimeFor(lane, t);
    const right: Lane = {
      ...lane, id: `clip-${Date.now()}`, name: `${lane.name} (2)`,
      clipStart: t, trimStart: splitSrc, takes: undefined, activeTakeId: undefined, armed: false,
      effects: lane.effects.map(fx => ({ ...fx })),
    };
    updateLane(lane.id, { trimEnd: splitSrc });
    setLanes(prev => [...prev, right]);
    setPeaks(prev => ({ ...prev, [right.id]: prev[lane.id] || seededPeaks(lane.id, 96) }));
    setLaneDurations(prev => ({ ...prev, [right.id]: prev[lane.id] || 0 }));
    showToast(`Split ${lane.name} at ${fmtTime(t)} — drag either piece to move it.`);
  };
  const duplicateLane = (lane: Lane) => {
    const copy: Lane = {
      ...lane, id: `clip-${Date.now()}`, name: `${lane.name} copy`,
      clipStart: clipEndOf(lane), takes: undefined, activeTakeId: undefined, armed: false,
      effects: lane.effects.map(fx => ({ ...fx })),
    };
    setLanes(prev => [...prev, copy]);
    setPeaks(prev => ({ ...prev, [copy.id]: prev[lane.id] || seededPeaks(lane.id, 96) }));
    setLaneDurations(prev => ({ ...prev, [copy.id]: prev[lane.id] || 0 }));
    setSelectedLaneId(copy.id);
    showToast(`Duplicated ${lane.name} right after the original.`);
  };
  /** Drag a clip along the timeline, or trim its edges (snap = beat). */
  const startClipDrag = (lane: Lane, mode: 'move' | 'trim-l' | 'trim-r') => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const container = (e.currentTarget as HTMLElement).closest('[data-lane-wave]') as HTMLElement | null;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const eff = Math.max(1, gridDurRef.current);
    const startX = e.clientX;
    const orig = { clipStart: clipStartOf(lane), trimStart: trimStartOf(lane), trimEnd: trimEndOf(lane) };
    const srcDur = laneDurations[lane.id] || orig.trimEnd || eff;
    const beat = 60 / bpmRef.current;
    const snap = (v: number) => (snapOn ? Math.round(v / beat) * beat : v);
    suppressSeekRef.current = true;
    const move = (ev: PointerEvent) => {
      const dt = ((ev.clientX - startX) / rect.width) * eff;
      if (mode === 'move') {
        updateLane(lane.id, { clipStart: Math.max(0, snap(orig.clipStart + dt)) });
      } else if (mode === 'trim-l') {
        const dSrc = dt * rateFactor(lane);
        const newTrim = Math.min(Math.max(0, orig.trimStart + dSrc), orig.trimEnd - 0.1);
        updateLane(lane.id, { trimStart: newTrim, clipStart: Math.max(0, orig.clipStart + (newTrim - orig.trimStart) / rateFactor(lane)) });
      } else {
        const dSrc = dt * rateFactor(lane);
        updateLane(lane.id, { trimEnd: Math.max(orig.trimStart + 0.1, Math.min(srcDur || orig.trimEnd + dSrc, orig.trimEnd + dSrc)) });
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.setTimeout(() => { suppressSeekRef.current = false; }, 60);
      const nodes = nodesRef.current.get(lane.id);
      const fresh = lanesRef.current.find(l => l.id === lane.id);
      if (nodes && fresh) {
        try { nodes.el.currentTime = Math.min(sourceTimeFor(fresh, currentTimeRef.current), nodes.el.duration || 0); } catch { /* noop */ }
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** Load a song as the session master lane (tears down any previous graph). */
  const loadSong = (song: SavedSong) => {
    if (!song.audioUrl) {
      setGenTitle(song.title);
      setGenStyle(song.genre);
      setGenLyrics(song.lyrics);
      showToast(`"${song.title}" has lyrics but no audio yet — the generate form is filled in. Generate it to load it here.`);
      return;
    }
    pauseAll();
    teardownGraph();
    setLoadedSong(song);
    setCurrentTime(0);
    setDuration(0);
    const master: Lane = { id: 'master', name: 'Master Mix', color: '#d4af37', kind: 'master', audioUrl: song.audioUrl, volume: 90, pan: 0, muted: false, solo: false, ...defaultClipProps() };
    setLanes([master]);
    setSelectedLaneId('master');
    setLoopOn(false); setLoopStart(0); setLoopEnd(0);
    setInspectorTab('channel');
    void computePeaks('master', song.audioUrl);
  };

  const addUploadLane = (file: File) => {
    const url = URL.createObjectURL(file);
    const color = LANE_COLORS[(lanes.length) % LANE_COLORS.length];
    const lane: Lane = {
      id: `up-${Date.now()}`,
      name: file.name.replace(/\.[^.]+$/, '') || 'Upload',
      color, kind: 'upload', audioUrl: url, volume: 80, pan: 0, muted: false, solo: false,
      ...defaultClipProps(),
    };
    setLanes(prev => [...prev, lane]);
    setSelectedLaneId(lane.id);
    void computePeaks(lane.id, url);
    // Auto-tag (10.2): register the upload in the Sound Browser — analyzed
    // on-device, fire-and-forget, never blocks the lane.
    void registerUploadedSound(file, url, false);
    showToast(`Lane added: ${lane.name}. Press play to hear it with the mix.`);
  };

  const removeLane = (id: string) => {
    const nodes = nodesRef.current.get(id);
    if (nodes) {
      try { nodes.el.pause(); nodes.src.disconnect(); nodes.gain.disconnect(); nodes.pan.disconnect(); } catch { /* noop */ }
      if (nodes.fx) {
        nodes.fx.nodes.forEach(x => { try { x.disconnect(); } catch { /* noop */ } });
        nodes.fx.stop();
      }
      nodesRef.current.delete(id);
    }
    setLanes(prev => prev.filter(l => l.id !== id));
    if (selectedLaneId === id) setSelectedLaneId('master');
  };

  const updateLane = (id: string, patch: Partial<Lane>) => {
    setLanes(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));
    // Apply live: mix values are read from lanesRef, refreshed on next tick.
    window.setTimeout(() => {
      applyMix();
      const lane = lanesRef.current.find(l => l.id === id);
      if (lane && (patch.pitch !== undefined || patch.stretch !== undefined || patch.flex !== undefined)) applyLaneRate(lane);
    }, 0);
  };

  const updateMidiLane = (id: string, patch: Partial<MidiLane>) => {
    setMidiLanes(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));
    window.setTimeout(applyMix, 0);
  };

  const removeMidiLane = (id: string) => {
    const nodes = midiNodesRef.current.get(id);
    if (nodes) {
      try { nodes.gain.disconnect(); nodes.pan.disconnect(); } catch { /* noop */ }
      if (nodes.fx) {
        nodes.fx.nodes.forEach(x => { try { x.disconnect(); } catch { /* noop */ } });
        nodes.fx.stop();
      }
      midiNodesRef.current.delete(id);
    }
    setMidiLanes(prev => prev.filter(l => l.id !== id));
    if (selectedMidiLaneId === id) setSelectedMidiLaneId(null);
    if (editingMidiLaneId === id) setEditingMidiLaneId(null);
  };

  /** Reverse a clip by decoding it, reversing the samples, and re-encoding
   *  as a WAV blob for this session (the original URL is kept to un-reverse). */
  const toggleReverse = async (lane: Lane) => {
    if (reversingLaneId) return;
    setReversingLaneId(lane.id);
    try {
      if (!lane.reverse) {
        const res = await fetch(lane.audioUrl);
        const arr = await res.arrayBuffer();
        const off = new OfflineAudioContext(2, 1, 44100);
        const decoded = await off.decodeAudioData(arr);
        const len = decoded.length;
        const c0 = decoded.getChannelData(0);
        const c1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : c0;
        const left = new Float32Array(len);
        const right = new Float32Array(len);
        for (let i = 0; i < len; i++) { left[i] = c0[len - 1 - i]; right[i] = c1[len - 1 - i]; }
        const blob = encodeWav(left, right, decoded.sampleRate);
        const url = URL.createObjectURL(blob);
        const nodes = nodesRef.current.get(lane.id);
        if (nodes) { nodes.el.src = url; nodes.el.load(); }
        updateLane(lane.id, { reverse: true, originalUrl: lane.audioUrl, audioUrl: url });
        void computePeaks(lane.id, url);
        showToast('Clip reversed — re-encoded as WAV for this session.');
      } else {
        const orig = lane.originalUrl || lane.audioUrl;
        const nodes = nodesRef.current.get(lane.id);
        if (nodes) { nodes.el.src = orig; nodes.el.load(); }
        updateLane(lane.id, { reverse: false, audioUrl: orig, originalUrl: undefined });
        void computePeaks(lane.id, orig);
        showToast('Clip restored to forward playback.');
      }
    } catch {
      showToast('Could not reverse this clip — the audio could not be decoded here.');
    } finally {
      setReversingLaneId(null);
    }
  };

  const commitRename = () => {
    if (!renamingLaneId) return;
    const name = renameText.trim();
    if (name) updateLane(renamingLaneId, { name });
    setRenamingLaneId(null);
  };

  /** Real waveform peaks when the file can be decoded; seeded bars otherwise. */
  const computePeaks = async (laneId: string, url: string) => {
    try {
      const res = await fetch(url);
      const buf = await res.arrayBuffer();
      const off = new OfflineAudioContext(1, 1, 44100);
      const decoded = await off.decodeAudioData(buf);
      setLaneDurations(prev => ({ ...prev, [laneId]: decoded.duration }));
      const data = decoded.getChannelData(0);
      const buckets = 96;
      const step = Math.floor(data.length / buckets) || 1;
      const out: number[] = [];
      for (let i = 0; i < buckets; i++) {
        let max = 0;
        for (let j = i * step; j < Math.min((i + 1) * step, data.length); j += 4) {
          const v = Math.abs(data[j]);
          if (v > max) max = v;
        }
        out.push(Math.max(0.08, max));
      }
      setPeaks(prev => ({ ...prev, [laneId]: out }));
    } catch {
      setPeaks(prev => ({ ...prev, [laneId]: seededPeaks(laneId, 96) }));
    }
  };

  // --- Generation (real MusicGen path, same engine as Song Creator) ---
  const failGeneration = (msg: string) => {
    setIsGenerating(false);
    setGenStatus('');
    showToast(msg);
  };

  const cancelGeneration = async () => {
    cancelRequestedRef.current = true;
    const id = activePredictionIdRef.current;
    if (id) {
      try {
        await fetch(ENGINE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel', id }) });
      } catch { /* best-effort */ }
    }
    setIsGenerating(false);
    setGenStatus('');
    showToast('Generation cancelled.');
  };

  const runGeneration = async (opts: { title: string; genre: string; theme: string; lyrics: string; duration: number }) => {
    const { title, genre, theme, lyrics, duration } = opts;
    cancelRequestedRef.current = false;
    activePredictionIdRef.current = null;
    setIsGenerating(true);
    setGenStatus('Sending to AI engine…');
    try {
      const lyricExcerpt = lyrics.split('\n').filter(l => l.trim() && !l.trim().startsWith('[')).slice(0, 2).join(' ').slice(0, 200);
      const musicPrompt = `${genre} instrumental track: ${theme}. Titled "${title}".${lyricExcerpt ? ` Mood: ${lyricExcerpt}` : ''}`.slice(0, 900);
      let createRes: Response;
      try {
        createRes = await fetch(ENGINE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', prompt: musicPrompt, duration }) });
      } catch {
        failGeneration('AI engine not connected — deploy to Netlify first (see DEPLOY.md)');
        return;
      }
      if (createRes.status === 404) {
        failGeneration('AI engine not connected — deploy to Netlify first (see DEPLOY.md)');
        return;
      }
      const created = await createRes.json().catch(() => null);
      if (!createRes.ok || !created?.id) {
        failGeneration(created?.error || `AI engine error (${createRes.status}). Check REPLICATE_API_TOKEN in Netlify.`);
        return;
      }
      activePredictionIdRef.current = created.id;
      if (cancelRequestedRef.current) { await cancelGeneration(); return; }
      const timeHint = duration <= 30 ? '~1–2 min' : duration <= 60 ? '~2–4 min' : '~4–8 min';
      const deadline = Date.now() + Math.max(5 * 60 * 1000, duration * 4 * 1000);
      let consecutivePollErrors = 0;
      let audioUrl: string | null = null;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 4000));
        if (cancelRequestedRef.current) { await cancelGeneration(); return; }
        let statusRes: Response;
        try {
          statusRes = await fetch(ENGINE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status', id: created.id }) });
        } catch {
          consecutivePollErrors += 1;
          if (consecutivePollErrors >= 3) { failGeneration('Lost connection to the AI engine. Please try again.'); return; }
          setGenStatus('Reconnecting to AI engine…');
          continue;
        }
        const statusData = await statusRes.json().catch(() => null);
        if (!statusRes.ok) {
          consecutivePollErrors += 1;
          if (consecutivePollErrors >= 3) { failGeneration(statusData?.error || `AI engine error (${statusRes.status}).`); return; }
          setGenStatus('Reconnecting to AI engine…');
          continue;
        }
        consecutivePollErrors = 0;
        const st = statusData?.status;
        if (st === 'succeeded') {
          const out = statusData?.output;
          audioUrl = Array.isArray(out) ? out[0] : out;
          if (!audioUrl) { failGeneration('The AI engine finished but returned no audio. Please try again.'); return; }
          break;
        }
        if (st === 'failed' || st === 'canceled') {
          failGeneration(statusData?.error || 'The AI engine could not finish this track. Try a different description.');
          return;
        }
        setGenStatus(`Composing your track… (this takes ${timeHint})`);
      }
      if (!audioUrl) { failGeneration('Generation timed out. Please try again.'); return; }
      const track = autoSaveSongToLibrary({
        title, genre, lyrics, theme, engine: 'MusicGen',
        coverId: Math.floor(Math.random() * 1000), audioUrl, bpm,
      });
      setLibrary(prev => [track, ...prev.filter(x => x.id !== track.id)]);
      setIsGenerating(false);
      setGenStatus('');
      loadSong(track);
      showToast(`💾 Auto-saved: "${title}" — loaded into the Studio.`);
    } catch (e) {
      console.error('Studio generation error:', e);
      failGeneration('Something went wrong while generating. Please try again.');
    }
  };

  const handleGenerate = () => {
    if (!genStyle.trim()) { showToast('Enter a style first.'); return; }
    void runGeneration({ title: genTitle.trim() || 'Untitled Studio Track', genre: genStyle.trim(), theme: genTitle.trim() || 'Studio session', lyrics: genLyrics, duration: genLength });
  };

  const handleExtend = () => {
    if (!loadedSong) { showToast('Load a song first to extend it.'); return; }
    void runGeneration({
      title: `${loadedSong.title} (Extended)`,
      genre: loadedSong.genre,
      theme: `Continuation of ${loadedSong.title}`,
      lyrics: loadedSong.lyrics,
      duration: genLength,
    });
  };

  /** Replace-section: edits one section's lyrics, then regenerates a NEW full
   *  track with the revised lyrics as mood input (MusicGen is instrumental-only,
   *  so this is a new generation, not in-place audio surgery). */
  const handleReplaceSectionAudio = (section: Section) => {
    if (!loadedSong) return;
    const updatedLyrics = loadedSong.lyrics.replace(section.text, editingSectionText.trim() || section.text);
    void runGeneration({
      title: `${loadedSong.title} (Section Rework)`,
      genre: loadedSong.genre,
      theme: `Reworked ${section.label} of ${loadedSong.title}`,
      lyrics: updatedLyrics,
      duration: genLength,
    });
    setEditingSectionId(null);
  };

  const handleAILyrics = async () => {
    try {
      const text = await suggestLyricsChujai(genTitle || 'a new song', genStyle || 'Pop', 'High');
      setGenLyrics(text);
    } catch {
      showToast('Lyrics engine warming up — try again.');
    }
  };

  const handleCopilot = async () => {
    const lane = lanes.find(l => l.id === selectedLaneId);
    if (!lane) return;
    setIsAskingCopilot(true);
    try {
      const tip = await generateMusicAdvice(`Mixing advice for a ${lane.kind === 'master' ? 'master mix' : 'layered'} lane titled "${lane.name}" in a ${genStyle || loadedSong?.genre || 'contemporary'} session at ${bpm} BPM. Give 2 specific tips on level, pan, and space.`);
      setCopilotAdvice(tip);
    } catch {
      setCopilotAdvice('Signal interruption — try again.');
    } finally {
      setIsAskingCopilot(false);
    }
  };

  // --- MIDI import / export / preview ---
  const importMidiFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const { notes, bpm: fileBpm } = parseMidiFile(buf);
      if (notes.length === 0) { showToast('No notes found in that MIDI file.'); return; }
      const color = LANE_COLORS[midiLanes.length % LANE_COLORS.length];
      const lane: MidiLane = {
        id: `midi-${Date.now()}`,
        name: file.name.replace(/\.(mid|midi)$/i, '') || 'MIDI',
        color, notes, volume: 85, pan: 0, muted: false, solo: false, hidden: false, effects: [],
      };
      setMidiLanes(prev => [...prev, lane]);
      setSelectedMidiLaneId(lane.id);
      setEditingMidiLaneId(lane.id);
      showToast(`MIDI imported: ${notes.length} notes from "${lane.name}" (file tempo ${fileBpm} BPM; notes are placed in seconds, session BPM unchanged).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read that MIDI file.');
    }
  };

  const addMidiTrack = () => {
    const lane: MidiLane = { id: `midi-${Date.now()}`, name: `Inst ${midiLanes.length + 1}`, color: LANE_COLORS[(lanes.length + midiLanes.length) % LANE_COLORS.length], notes: [], volume: 85, pan: 0, muted: false, solo: false, hidden: false, effects: [] };
    setMidiLanes(prev => [...prev, lane]); setSelectedMidiLaneId(lane.id); setSelectedLaneId(null); setEditingMidiLaneId(lane.id);
    showToast('MIDI track added — click the piano-roll grid to add notes (synth preview voice).');
  };

  const exportMidiLane = (lane: MidiLane) => {
    if (lane.notes.length === 0) { showToast('This MIDI lane has no notes to export.'); return; }
    const blob = exportMidiFile(lane.notes, bpm);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${lane.name.replace(/[^\w-]+/g, '_')}.mid`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`Exported ${lane.name}.mid (${lane.notes.length} notes).`);
  };

  const previewMidiNote = (midi: number, instrument?: InstrumentVoice) => {
    const ctx = ensureGraph();
    if (!ctx || !masterGainRef.current) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const lane = midiLanesRef.current.find(l => l.id === selectedMidiLaneId);
    playSynthNote(ctx, masterGainRef.current, { midi, velocity: 90, duration: 0.7, instrument: instrument || lane?.instrument || 'grand-piano' });
  };
  const previewInstrument = (instrument: InstrumentVoice) => {
    [60, 64, 67, 72].forEach((midi, i) => window.setTimeout(() => previewMidiNote(midi, instrument), i * 170));
  };

  // --- Musical typing ---
  const typingBaseNote = () => 60 + typingOctave * 12; // C4 at octave 0

  const playTypingNote = (key: string, midi: number) => {
    const ctx = ensureGraph();
    if (!ctx || !masterGainRef.current) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const stops: Array<() => void> = [];
    if (chordOn) {
      [0, 4, 7].forEach(iv => stops.push(playSynthNote(ctx, masterGainRef.current as AudioNode, { midi: midi + iv, velocity: 90 })));
    } else {
      stops.push(playSynthNote(ctx, masterGainRef.current, { midi, velocity: 90 }));
    }
    typingVoicesRef.current.set(key, stops);
  };

  const startArpTimer = () => {
    if (arpTimerRef.current) return;
    const stepMs = (60 / bpm / 2) * 1000; // 8th notes at the session BPM
    arpTimerRef.current = setInterval(() => {
      const held = [...arpHeldRef.current.values()].sort((a, b) => a - b);
      if (held.length === 0) return;
      const midi = held[arpIndexRef.current % held.length];
      arpIndexRef.current += 1;
      const ctx = ctxRef.current;
      if (!ctx || !masterGainRef.current) return;
      if (arpVoiceRef.current) { try { arpVoiceRef.current(); } catch { /* noop */ } }
      arpVoiceRef.current = playSynthNote(ctx, masterGainRef.current, { midi, velocity: 90, duration: (stepMs / 1000) * 0.9 });
    }, stepMs);
  };

  useEffect(() => {
    if (!typingOn) { stopTypingVoices(); return; }
    if (!arpOn && arpTimerRef.current) { clearInterval(arpTimerRef.current); arpTimerRef.current = null; }
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.repeat || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z') { setTypingOctave(o => Math.max(-2, o - 1)); return; }
      if (key === 'x') { setTypingOctave(o => Math.min(2, o + 1)); return; }
      const offset = TYPING_MAP[key];
      if (offset === undefined) return;
      e.preventDefault();
      const midi = typingBaseNote() + offset;
      if (arpOn) {
        arpHeldRef.current.set(key, midi);
        startArpTimer();
      } else {
        playTypingNote(key, midi);
        captureNoteOn(`type-${key}`, midi, 90);
        if (chordOn) [4, 7].forEach(iv => captureNoteOn(`type-${key}+${iv}`, midi + iv, 90));
      }
      setHeldKeys(prev => (prev.includes(key) ? prev : [...prev, key]));
    };
    const up = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (arpOn) {
        arpHeldRef.current.delete(key);
      } else {
        const stops = typingVoicesRef.current.get(key);
        stops?.forEach(s => { try { s(); } catch { /* noop */ } });
        typingVoicesRef.current.delete(key);
        captureNoteOff(`type-${key}`);
        [4, 7].forEach(iv => captureNoteOff(`type-${key}+${iv}`));
      }
      setHeldKeys(prev => prev.filter(k => k !== key));
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      if (arpTimerRef.current) { clearInterval(arpTimerRef.current); arpTimerRef.current = null; }
      if (arpVoiceRef.current) { try { arpVoiceRef.current(); } catch { /* noop */ } arpVoiceRef.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typingOn, arpOn, chordOn, typingOctave, bpm]);

  // --- Web MIDI controller (live play + capture into armed lane) ---
  const connectMidiController = async () => {
    const nav = navigator as unknown as { requestMIDIAccess?: (opts?: { sysex?: boolean }) => Promise<unknown> };
    if (!nav.requestMIDIAccess) {
      setMidiStatus('unsupported');
      showToast('Web MIDI is not supported in this browser.');
      return;
    }
    setMidiStatus('connecting');
    try {
      const access = (await nav.requestMIDIAccess()) as {
        inputs: Map<string, { name?: string | null; onmidimessage: ((e: { data?: Uint8Array | null }) => void) | null }>;
      };
      webMidiAccessRef.current = access;
      const names: string[] = [];
      access.inputs.forEach(input => {
        names.push(input.name || 'MIDI controller');
        input.onmidimessage = (e) => {
          const data = e.data;
          if (!data || data.length < 3) return;
          const status = data[0] & 0xf0;
          const pitch = data[1];
          const vel = data[2];
          const ctx = ctxRef.current;
          if (!ctx || !masterGainRef.current) return;
          if (status === 0x90 && vel > 0) {
            const stop = playSynthNote(ctx, masterGainRef.current, { midi: pitch, velocity: vel });
            webMidiVoicesRef.current.set(pitch, stop);
            captureNoteOn(`webmidi-${pitch}`, pitch, vel);
          } else if (status === 0x80 || (status === 0x90 && vel === 0)) {
            const stop = webMidiVoicesRef.current.get(pitch);
            if (stop) { try { stop(); } catch { /* noop */ } webMidiVoicesRef.current.delete(pitch); }
            captureNoteOff(`webmidi-${pitch}`);
          }
        };
      });
      if (names.length === 0) {
        setMidiStatus('off');
        showToast('No MIDI controller found — connect one and try again.');
        return;
      }
      ensureGraph();
      setMidiInputs(names);
      setMidiStatus('on');
      showToast(`MIDI controller connected: ${names.join(', ')} — arm an Inst track (R) and play to record notes.`);
    } catch {
      setMidiStatus('off');
      showToast('Could not access MIDI — check the browser permission and try again.');
    }
  };

  // --- Fade handle dragging (on the lane waveform) ---
  const startFadeDrag = (lane: Lane, which: 'in' | 'out') => (e: React.PointerEvent) => {
    e.stopPropagation();
    const container = (e.currentTarget as HTMLElement).closest('[data-lane-wave]') as HTMLElement | null;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const dur = laneDurations[lane.id] || duration || 30;
    const move = (ev: PointerEvent) => {
      const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
      if (which === 'in') updateLane(lane.id, { fadeIn: Math.min(frac * dur, dur / 2) });
      else updateLane(lane.id, { fadeOut: Math.min((1 - frac) * dur, dur / 2) });
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // --- Show/Hide lanes: Shift-H hides the selected lane, Shift-Alt-H shows all ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (!e.shiftKey || e.key.toLowerCase() !== 'h') return;
      e.preventDefault();
      if (e.altKey) {
        setLanes(prev => prev.map(l => (l.hidden ? { ...l, hidden: false } : l)));
        setMidiLanes(prev => prev.map(l => (l.hidden ? { ...l, hidden: false } : l)));
        showToast('All hidden lanes are visible again.');
      } else if (selectedMidiLaneId) {
        updateMidiLane(selectedMidiLaneId, { hidden: true });
        showToast('MIDI lane hidden — it keeps playing in the mix. Shift-Alt-H brings it back.');
      } else if (selectedLaneId) {
        updateLane(selectedLaneId, { hidden: true });
        showToast('Lane hidden — it keeps playing in the mix. Shift-Alt-H brings it back.');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLaneId, selectedMidiLaneId]);

  // --- Step sequencer: tempo-synced synthesized drums ---
  const stopSequencer = () => {
    if (seqRef.current.timer) { clearInterval(seqRef.current.timer); seqRef.current.timer = null; }
    setSeqPlaying(false);
    setSeqStep(-1);
  };
  const startSequencer = () => {
    const ctx = ensureGraph();
    if (!ctx || !masterGainRef.current) return;
    if (ctx.state === 'suspended') void ctx.resume();
    if (seqRef.current.timer) return;
    seqRef.current.step = 0;
    seqRef.current.nextTime = ctx.currentTime + 0.06;
    setSeqPlaying(true);
    seqRef.current.timer = setInterval(() => {
      const c = ctxRef.current; const master = masterGainRef.current;
      if (!c || !master) return;
      const stepDur = 60 / bpmRef.current / 4; // 16th notes
      while (seqRef.current.nextTime < c.currentTime + 0.14) {
        const step = seqRef.current.step;
        const swing = step % 2 === 1 ? ((qSwingRef.current - 50) / 100) * stepDur : 0;
        const when = seqRef.current.nextTime + swing;
        (Object.keys(patternRef.current) as DrumKind[]).forEach(kind => {
          if (patternRef.current[kind][step]) {
            playDrum(c, master, kind, when, (seqVolumeRef.current / 100) * (step % 4 === 0 ? 1 : 0.85));
          }
        });
        const delayMs = Math.max(0, (when - c.currentTime) * 1000);
        window.setTimeout(() => setSeqStep(step), delayMs);
        seqRef.current.nextTime += stepDur;
        seqRef.current.step = (step + 1) % 16;
      }
    }, 27);
  };
  useEffect(() => () => { if (seqRef.current.timer) clearInterval(seqRef.current.timer); }, []);
  const toggleStep = (kind: DrumKind, step: number) => {
    setPattern(prev => ({ ...prev, [kind]: prev[kind].map((v, i) => (i === step ? !v : v)) }));
    const ctx = ensureGraph();
    if (ctx && masterGainRef.current && !pattern[kind][step]) {
      if (ctx.state === 'suspended') void ctx.resume();
      playDrum(ctx, masterGainRef.current, kind, ctx.currentTime, seqVolume / 100);
    }
  };
  /** Render the pattern (4 bars) to a WAV lane that loops with the mix. */
  const addPatternAsTrack = async (patternOverride?: DrumPattern, nameOverride?: string) => {
    const patternToRender = patternOverride || pattern;
    try {
      const stepDur = 60 / bpm / 4;
      const bars = 4;
      const dur = stepDur * 16 * bars + 0.4;
      const off = new OfflineAudioContext(2, Math.ceil(dur * 44100), 44100);
      const gain = off.createGain(); gain.gain.value = seqVolume / 100; gain.connect(off.destination);
      for (let bar = 0; bar < bars; bar++) {
        for (let step = 0; step < 16; step++) {
          const swing = step % 2 === 1 ? ((qSwing - 50) / 100) * stepDur : 0;
          const when = (bar * 16 + step) * stepDur + swing;
          (Object.keys(patternToRender) as DrumKind[]).forEach(kind => {
            if (patternToRender[kind][step]) playDrum(off, gain, kind, when, step % 4 === 0 ? 1 : 0.85);
          });
        }
      }
      const rendered = await off.startRendering();
      const blob = encodeWav(rendered.getChannelData(0), rendered.getChannelData(1), 44100);
      const url = URL.createObjectURL(blob);
      const lane: Lane = {
        id: `drums-${Date.now()}`, name: nameOverride || `Drums ${bpm} BPM`, color: '#e8c766', kind: 'upload',
        audioUrl: url, volume: 85, pan: 0, muted: false, solo: false,
        ...defaultClipProps(), loop: true,
      };
      setLanes(prev => [...prev, lane]);
      setSelectedLaneId(lane.id);
      void computePeaks(lane.id, url);
      showToast(`Drum pattern added as a looping track at ${bpm} BPM.`);
    } catch {
      showToast('Could not render the drum pattern in this browser.');
    }
  };


  /* ============ Pro batch: WAM plugins, undo, players, pack, flex, split ============ */

  /** WAM insert chain for a lane (created on demand, output -> analyser). */
  const ensureWamChain = (laneId: string, analyser: AnalyserNode) => {
    const ctx = ctxRef.current;
    if (!ctx) return null;
    let chain = wamChainsRef.current.get(laneId);
    if (!chain) {
      const input = ctx.createGain();
      const output = ctx.createGain();
      input.connect(output);
      output.connect(analyser);
      chain = { input, output, loaded: new Map() };
      wamChainsRef.current.set(laneId, chain);
    }
    return chain;
  };

  /** Rewire a lane's WAM chain to match its insert list (load async). */
  const syncWamChain = async (laneId: string, inserts: WamInsert[]) => {
    const ctx = ensureGraph();
    if (!ctx) return;
    // Make sure the lane has live nodes so the chain has somewhere to sit.
    const audioLane = lanesRef.current.find(l => l.id === laneId);
    const midiLane = midiLanesRef.current.find(l => l.id === laneId);
    if (audioLane) ensureLaneNode(audioLane, lanesRef.current[0]?.id === laneId);
    if (midiLane) ensureMidiNodes(midiLane);
    const analyser = nodesRef.current.get(laneId)?.analyser || midiNodesRef.current.get(laneId)?.analyser;
    if (!analyser) return;
    const chain = ensureWamChain(laneId, analyser);
    if (!chain) return;
    // Load any enabled inserts not yet loaded.
    for (const ins of inserts) {
      if (ins.enabled && !chain.loaded.has(ins.id)) {
        setWamBusy(ins.id);
        try {
          const loaded = await loadWamPlugin(ctx, ins.url);
          if (ins.state != null) await loaded.setState(ins.state);
          chain.loaded.set(ins.id, loaded);
          showToast(`WAM plugin live on track: ${ins.name}`);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'WAM plugin failed to load.');
          // Mark disabled so we do not retry in a loop.
          const off = inserts.map(x => (x.id === ins.id ? { ...x, enabled: false } : x));
          if (audioLane) updateLane(laneId, { wamPlugins: off });
          else if (midiLane) updateMidiLane(laneId, { wamPlugins: off });
        } finally { setWamBusy(null); }
      }
    }
    // Drop removed inserts.
    chain.loaded.forEach((loaded, id) => {
      if (!inserts.some(x => x.id === id)) { loaded.destroy(); chain.loaded.delete(id); }
    });
    // Series-wire enabled, loaded inserts between input and output.
    try { chain.input.disconnect(); } catch { /* noop */ }
    chain.loaded.forEach(loaded => { try { loaded.node.disconnect(); } catch { /* noop */ } });
    let prev: AudioNode = chain.input;
    inserts.forEach(ins => {
      const loaded = chain.loaded.get(ins.id);
      if (ins.enabled && loaded) { prev.connect(loaded.node); prev = loaded.node; }
    });
    prev.connect(chain.output);
  };

  const targetWamInserts = (): { laneId: string; kind: 'audio' | 'midi'; inserts: WamInsert[] } | null => {
    if (selectedLaneId) {
      const l = lanesRef.current.find(x => x.id === selectedLaneId);
      if (l) return { laneId: l.id, kind: 'audio', inserts: l.wamPlugins || [] };
    }
    if (selectedMidiLaneId) {
      const l = midiLanesRef.current.find(x => x.id === selectedMidiLaneId);
      if (l) return { laneId: l.id, kind: 'midi', inserts: l.wamPlugins || [] };
    }
    return null;
  };
  const setTargetWamInserts = (inserts: WamInsert[]) => {
    const t = targetWamInserts();
    if (!t) { showToast('Select a track first, then add the plugin to it.'); return; }
    if (t.kind === 'audio') updateLane(t.laneId, { wamPlugins: inserts });
    else updateMidiLane(t.laneId, { wamPlugins: inserts });
    void syncWamChain(t.laneId, inserts);
  };
  const addWamToTrack = (name: string, url: string) => {
    const t = targetWamInserts();
    if (!t) { showToast('Select a track first, then add the plugin to it.'); return; }
    const ins: WamInsert = { id: `wam-${Date.now()}`, name: name || 'WAM Plugin', url: url.trim(), enabled: true };
    setTargetWamInserts([...t.inserts, ins]);
    showToast(`Loading WAM plugin "${ins.name}" onto the selected track…`);
  };
  const saveWamPresetFor = async (ins: WamInsert) => {
    const t = targetWamInserts();
    const loaded = t ? wamChainsRef.current.get(t.laneId)?.loaded.get(ins.id) : undefined;
    let state: unknown = ins.state ?? null;
    try { if (loaded) state = await loaded.getState(); } catch { /* keep old */ }
    const preset: WamPreset = { id: `preset-${Date.now()}`, name: `${ins.name} — ${new Date().toLocaleTimeString()}`, url: ins.url, state, savedAt: Date.now() };
    const next = [preset, ...wamPresets].slice(0, 60);
    setWamPresets(next); saveWamPresets(next);
    // Also store state on the insert so project save keeps the sound.
    if (t) setTargetWamInserts(t.inserts.map(x => (x.id === ins.id ? { ...x, state } : x)));
    showToast(`Preset saved for ${ins.name}.`);
  };
  const applyWamPreset = async (preset: WamPreset) => {
    const t = targetWamInserts();
    if (!t) { showToast('Select a track first.'); return; }
    const existing = t.inserts.find(x => x.url === preset.url);
    if (existing) {
      const loaded = wamChainsRef.current.get(t.laneId)?.loaded.get(existing.id);
      try { if (loaded) await loaded.setState(preset.state); } catch { /* noop */ }
      setTargetWamInserts(t.inserts.map(x => (x.id === existing.id ? { ...x, state: preset.state, enabled: true } : x)));
      showToast(`Preset applied: ${preset.name}`);
    } else {
      const ins: WamInsert = { id: `wam-${Date.now()}`, name: preset.name, url: preset.url, enabled: true, state: preset.state };
      setTargetWamInserts([...t.inserts, ins]);
    }
  };
  const openWamGui = async (ins: WamInsert) => {
    const t = targetWamInserts();
    const loaded = t ? wamChainsRef.current.get(t.laneId)?.loaded.get(ins.id) : undefined;
    if (!loaded) { showToast('Plugin is not loaded yet — enable it first.'); return; }
    if (!loaded.createGui) { showToast(`${ins.name} does not expose a GUI element — use its presets/state instead.`); return; }
    try {
      const el = await loaded.createGui();
      setWamGuiFor(ins.id);
      window.setTimeout(() => {
        if (wamGuiRef.current) { wamGuiRef.current.innerHTML = ''; wamGuiRef.current.appendChild(el); }
      }, 30);
    } catch {
      showToast('That plugin GUI would not open in this browser.');
    }
  };

  /* --- Undo / redo: debounced snapshots of the editable session --- */
  const historySnapshot = (): string => JSON.stringify({
    lanes: lanesRef.current, midiLanes: midiLanesRef.current,
    bpm: bpmRef.current, pattern: patternRef.current,
    chords: chordsRef.current, markers, arrSections, masterVolume,
  });
  useEffect(() => {
    const t = window.setTimeout(() => {
      const snap = historySnapshot();
      if (applyingHistoryRef.current) { lastSnapshotRef.current = snap; return; }
      if (lastSnapshotRef.current === null) { lastSnapshotRef.current = snap; return; }
      if (snap !== lastSnapshotRef.current) {
        undoStackRef.current.push(lastSnapshotRef.current);
        if (undoStackRef.current.length > 60) undoStackRef.current.shift();
        redoStackRef.current = [];
        lastSnapshotRef.current = snap;
        setUndoCount(undoStackRef.current.length);
        setRedoCount(0);
      }
    }, 700);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lanes, midiLanes, bpm, pattern, chords, markers, arrSections, masterVolume]);
  const applyHistory = (snap: string) => {
    try {
      const data = JSON.parse(snap) as {
        lanes: Lane[]; midiLanes: MidiLane[]; bpm: number; pattern: DrumPattern;
        chords: ChordEvent[]; markers: Marker[]; arrSections: ArrSection[]; masterVolume: number;
      };
      applyingHistoryRef.current = true;
      pauseAll();
      teardownGraph();
      setLanes(data.lanes || []);
      setMidiLanes(data.midiLanes || []);
      setBpm(data.bpm || 120);
      if (data.pattern) setPattern({ ...emptyPattern(), ...data.pattern });
      setChords(data.chords || []);
      setMarkers(data.markers || []);
      setArrSections(data.arrSections || []);
      setMasterVolume(data.masterVolume ?? 80);
      setSelectedLaneId((data.lanes || [])[0]?.id || null);
      setSelectedMidiLaneId(null);
      window.setTimeout(() => { applyingHistoryRef.current = false; lastSnapshotRef.current = historySnapshot(); }, 900);
    } catch { applyingHistoryRef.current = false; }
  };
  const undo = () => {
    const prev = undoStackRef.current.pop();
    if (!prev) { showToast('Nothing to undo.'); return; }
    redoStackRef.current.push(historySnapshot());
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    applyHistory(prev);
    showToast('Undo.');
  };
  const redo = () => {
    const next = redoStackRef.current.pop();
    if (!next) { showToast('Nothing to redo.'); return; }
    undoStackRef.current.push(historySnapshot());
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    applyHistory(next);
    showToast('Redo.');
  };

  /* --- Session players: generate parts following the chord track --- */
  const playerChords = (): ChordEvent[] =>
    chords.length > 0 ? chords : progressionChords(playerKey, playerProg, playerBars);
  const addSessionLane = (name: string, notes: MidiNote[], instrument: InstrumentVoice = 'grand-piano') => {
    const lane: MidiLane = {
      id: `midi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name,
      color: LANE_COLORS[(lanes.length + midiLanes.length) % LANE_COLORS.length],
      notes, volume: 85, pan: 0, muted: false, solo: false, hidden: false, effects: [], instrument,
    };
    setMidiLanes(prev => [...prev, lane]);
    setSelectedMidiLaneId(lane.id); setSelectedLaneId(null);
    return lane;
  };
  const generatePlayers = (which: 'bass' | 'keys' | 'drums' | 'all') => {
    const parts = generateSessionParts({
      style: playerStyle, chords: playerChords(), bpm, bars: playerBars,
      beatsPerBar, complexity: playerCx, seed: playerSeed,
    });
    if (which === 'bass' || which === 'all') addSessionLane(`Session Bass (${playerStyle})`, parts.bass, 'electric-bass');
    if (which === 'keys' || which === 'all') addSessionLane(`Session Keys (${playerStyle})`, parts.keys, playerStyle === 'Gospel' ? 'hammond-organ' : 'electric-piano');
    if (which === 'drums' || which === 'all') {
      setPattern(parts.pattern);
      void addPatternAsTrack(parts.pattern, `Session Drums (${playerStyle})`);
    }
    showToast(`Session ${which === 'all' ? 'band' : which} generated — ${playerBars} bars following ${chords.length > 0 ? 'your chord track' : `${playerProg} in ${playerKey}`}. Edit any note in the piano roll.`);
  };

  /* --- Loop / one-shot pack (synthesized, preview + add as track) --- */
  const previewPackItem = (item: PackItem) => {
    const ctx = ensureGraph();
    if (!ctx || !masterGainRef.current) return;
    if (ctx.state === 'suspended') void ctx.resume();
    item.render(ctx, masterGainRef.current, bpm, ctx.currentTime + 0.03);
  };
  const addPackItemAsTrack = async (item: PackItem) => {
    try {
      const barDurLocal = (60 / bpm) * beatsPerBar;
      const dur = item.kind === 'loop' ? barDurLocal * item.bars : 2;
      const off = new OfflineAudioContext(2, Math.ceil((dur + 0.3) * 44100), 44100);
      const gain = off.createGain(); gain.gain.value = 0.9; gain.connect(off.destination);
      item.render(off, gain, bpm, 0);
      const rendered = await off.startRendering();
      const blob = encodeWav(rendered.getChannelData(0), rendered.getChannelData(1), 44100);
      const url = URL.createObjectURL(blob);
      const lane: Lane = {
        id: `pack-${Date.now()}`, name: item.name, color: '#c9a227', kind: 'upload',
        audioUrl: url, volume: 85, pan: 0, muted: false, solo: false,
        ...defaultClipProps(), loop: item.kind === 'loop',
        trimEnd: item.kind === 'loop' ? dur : undefined,
      };
      setLanes(prev => [...prev, lane]);
      setSelectedLaneId(lane.id); setSelectedMidiLaneId(null);
      void computePeaks(lane.id, url);
      showToast(`${item.name} added as ${item.kind === 'loop' ? 'a looping track at your BPM' : 'a one-shot track'}.`);
    } catch {
      showToast('Could not render that pack item in this browser.');
    }
  };

  /* --- CC0 sample pack (real files in public/samples/cc0) --- */
  const cc0BufferCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const previewCc0 = async (sample: Cc0Sample) => {
    const ctx = ensureGraph();
    if (!ctx || !masterGainRef.current) return;
    if (ctx.state === 'suspended') void ctx.resume();
    try {
      let buffer = cc0BufferCacheRef.current.get(sample.id);
      if (!buffer) {
        const res = await fetch(sample.url);
        buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        cc0BufferCacheRef.current.set(sample.id, buffer);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      // Loops preview tempo-matched to the Studio BPM (pitch will shift
      // in preview; the added track uses Flex to hold pitch).
      if (sample.kind === 'loop' && sample.bpm) src.playbackRate.value = bpm / sample.bpm;
      src.connect(masterGainRef.current);
      src.start();
    } catch {
      showToast(`Could not preview ${sample.name} — sample file not reachable yet (deploy pending?).`);
    }
  };
  const addCc0AsTrack = (sample: Cc0Sample) => {
    const stretch = sample.kind === 'loop' && sample.bpm ? Math.max(0.5, Math.min(2, bpm / sample.bpm)) : 1;
    const lane: Lane = {
      id: `cc0-${sample.id}-${Date.now()}`, name: sample.name, color: '#e8c766', kind: 'upload',
      audioUrl: sample.url, volume: 85, pan: 0, muted: false, solo: false,
      ...defaultClipProps(), loop: sample.kind === 'loop', stretch, flex: sample.kind === 'loop',
    };
    setLanes(prev => [...prev, lane]);
    setSelectedLaneId(lane.id); setSelectedMidiLaneId(null);
    void computePeaks(lane.id, sample.url);
    showToast(sample.kind === 'loop'
      ? `${sample.name} added as a looping track — Flex tempo-matched from ${sample.bpm} to ${bpm} BPM (CC0, yours to use commercially).`
      : `${sample.name} added as a one-shot track (CC0, yours to use commercially).`);
  };

  /* --- Flex apply / revert (granular render, session WAV) --- */
  const applyFlex = async (lane: Lane) => {
    if (flexBusyId) return;
    setFlexBusyId(lane.id);
    try {
      const res = await fetch(lane.audioUrl);
      const arr = await res.arrayBuffer();
      const decodeCtx = new OfflineAudioContext(2, 1, 44100);
      const decoded = await decodeCtx.decodeAudioData(arr);
      if (decoded.duration > 600) { showToast('Flex render is capped at 10 minutes per clip in the browser.'); return; }
      const channels = [decoded.getChannelData(0), decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0)];
      // stretch slider = rate; duration factor is its inverse.
      const [left, right] = flexChannels(channels, 1 / Math.max(0.25, lane.stretch), lane.pitch);
      const blob = encodeWav(left, right, decoded.sampleRate);
      const url = URL.createObjectURL(blob);
      const nodes = nodesRef.current.get(lane.id);
      if (nodes) { nodes.el.src = url; nodes.el.load(); }
      updateLane(lane.id, {
        audioUrl: url, flexOriginalUrl: lane.flexOriginalUrl || lane.audioUrl,
        pitch: 0, stretch: 1, trimStart: 0, trimEnd: undefined,
      });
      setPitchText('0.00');
      void computePeaks(lane.id, url);
      showToast(`Flex applied to ${lane.name} — pitch/time baked into a session WAV. Revert is in Clip Settings.`);
    } catch {
      showToast('Flex render failed — the clip audio could not be decoded here.');
    } finally { setFlexBusyId(null); }
  };
  const revertFlex = (lane: Lane) => {
    if (!lane.flexOriginalUrl) return;
    const nodes = nodesRef.current.get(lane.id);
    if (nodes) { nodes.el.src = lane.flexOriginalUrl; nodes.el.load(); }
    updateLane(lane.id, { audioUrl: lane.flexOriginalUrl, flexOriginalUrl: undefined });
    void computePeaks(lane.id, lane.flexOriginalUrl);
    showToast('Flex reverted to the original clip.');
  };

  /* --- Stem splitter (spectral approximation, labeled) --- */
  const splitSelectedStems = async () => {
    const lane = lanesRef.current.find(l => l.id === selectedLaneId) || lanesRef.current[0];
    if (!lane) { showToast('Load or select a song lane first, then split it.'); return; }
    if (splitBusy) return;
    setSplitBusy(true);
    try {
      const res = await fetch(lane.audioUrl);
      const arr = await res.arrayBuffer();
      const decodeCtx = new OfflineAudioContext(2, 1, 44100);
      const decoded = await decodeCtx.decodeAudioData(arr);
      const stems = await splitStemsApprox(decoded);
      const newLanes: Lane[] = stems.map((stem, i) => {
        const blob = encodeWav(stem.left, stem.right, decoded.sampleRate);
        const url = URL.createObjectURL(blob);
        return {
          id: `split-${Date.now()}-${i}`, name: `${lane.name} — ${stem.name}`,
          color: LANE_COLORS[i % LANE_COLORS.length], kind: 'upload' as const,
          audioUrl: url, volume: 80, pan: 0, muted: false, solo: false,
          ...defaultClipProps(),
        };
      });
      setLanes(prev => [...prev, ...newLanes]);
      newLanes.forEach(l => void computePeaks(l.id, l.audioUrl));
      showToast('Split into 4 approximate stems (center/bass/bright/sides). Bleed is expected — this is filter math, not a trained model. Mute the original to hear them.');
    } catch {
      showToast('Stem split failed — the audio could not be decoded here.');
    } finally { setSplitBusy(false); }
  };

  /* --- Hum to Instrument: mic -> pitch track -> MIDI lane --- */
  const finishHum = async (blob: Blob) => {
    try {
      setHumStatus('Analyzing your hum (autocorrelation pitch tracking)…');
      const decodeCtx = new OfflineAudioContext(1, 1, 44100);
      const decoded = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
      const qBeats = humQuantize === 'Off' ? 0 : humQuantize === '1/4' ? 1 : humQuantize === '1/8' ? 0.5 : 0.25;
      const { notes } = analyzeHum(decoded.getChannelData(0), decoded.sampleRate, {
        quantizeBeats: qBeats, bpm, octaveShift: humOctave,
      });
      if (notes.length === 0) {
        setHumStatus('No clear notes found — hum louder, one note at a time, closer to the mic.');
        showToast('Hum analysis found no clear notes. Try again, one steady note at a time.');
        return;
      }
      const lane = addSessionLane(`Hum — ${instrumentLabel(humInstrument).replace(/^\S+\s/, '')}`, notes, humInstrument);
      setEditingMidiLaneId(lane.id);
      setHumStatus(`Created ${notes.length} notes on "${lane.name}"${qBeats ? `, quantized ${humQuantize}` : ''}. Edit them in the piano roll, or press play.`);
      showToast(`Hum turned into ${notes.length} MIDI notes (${instrumentLabel(humInstrument)}). Piano roll is open for edits.`);
    } catch {
      setHumStatus('Could not analyze that recording in this browser.');
    }
  };
  const toggleHumRecording = async () => {
    if (humRecRef.current) {
      const { rec, stream, timer } = humRecRef.current;
      clearInterval(timer);
      humRecRef.current = null;
      setHumRecording(false);
      setHumLiveNote('—');
      rec.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        void finishHum(new Blob(humChunksRef.current, { type: rec.mimeType || 'audio/webm' }));
      };
      rec.stop();
      return;
    }
    try {
      const ctx = ensureGraph();
      if (!ctx) return;
      if (ctx.state === 'suspended') void ctx.resume();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      const rec = new MediaRecorder(stream);
      humChunksRef.current = [];
      rec.ondataavailable = e => { if (e.data.size > 0) humChunksRef.current.push(e.data); };
      const buf = new Float32Array(2048);
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        const { freq } = detectPitch(buf, ctx.sampleRate);
        setHumLiveNote(freq > 0 ? midiName(Math.round(freqToMidi(freq))) : '—');
      }, 90);
      humRecRef.current = { rec, stream, chunks: humChunksRef.current, timer };
      rec.start();
      setHumRecording(true);
      setHumStatus('Recording… hum one note at a time. Headphones help if the track is playing.');
      window.setTimeout(() => { if (humRecRef.current) void toggleHumRecording(); }, 60000);
    } catch {
      setHumStatus('Mic access was blocked — allow microphone permission and try again.');
      showToast('Microphone blocked. Allow mic access to hum into Studio.');
    }
  };
  const humFromFile = async (file: File) => { await finishHum(file); };

  /* --- Chord track / markers / arrangement helpers --- */
  const currentBar = Math.floor(currentTime / ((60 / bpm) * beatsPerBar));
  const addChordAtPlayhead = (name = 'Cmaj7') => {
    setChords(prev => {
      const rest = prev.filter(c => c.bar !== currentBar);
      return [...rest, { id: `ch-${Date.now()}`, bar: currentBar, name }].sort((a, b) => a.bar - b.bar);
    });
  };
  const addMarkerAtPlayhead = () => {
    const label = `Marker ${markers.length + 1}`;
    setMarkers(prev => [...prev, { id: `mk-${Date.now()}`, time: currentTime, label }].sort((a, b) => a.time - b.time));
    showToast(`${label} dropped at ${fmtTime(currentTime)}. Rename it in Arrange.`);
  };
  const addSectionAtPlayhead = () => {
    const label = ['Intro', 'Verse', 'Chorus', 'Bridge', 'Outro'][arrSections.length % 5];
    setArrSections(prev => [...prev, { id: `sec-${Date.now()}`, label, startBar: currentBar, bars: 4 }].sort((a, b) => a.startBar - b.startBar));
  };
  const jumpToSection = (sec: ArrSection) => {
    const barDurLocal = (60 / bpm) * beatsPerBar;
    seekAll(sec.startBar * barDurLocal);
    setLoopStart(sec.startBar * barDurLocal);
    setLoopEnd((sec.startBar + sec.bars) * barDurLocal);
    setLoopOn(true);
  };

  // --- Project save / load / export / import (localStorage + JSON file) ---
  const serializeProject = (name: string) => ({
    app: 'swcafe-studio', version: 1, name, savedAt: Date.now(),
    bpm, timeSignature, speed, masterVolume, loopOn, loopStart, loopEnd,
    quantize, qSwing, snapOn, pattern, seqVolume, seqSync,
    chords, markers, arrSections,
    playerStyle, playerKey, playerProg, playerBars, playerCx, playerSeed,
    bounceFormat, bounceRate, bounceMono,
    loadedSongId: loadedSong?.id || null, loadedSongTitle: loadedSong?.title || null,
    genTitle, genStyle, genLyrics, genLength,
    lanes: lanes.map(l => ({
      ...l,
      takes: undefined, activeTakeId: undefined, armed: false,
      audioUrl: l.audioUrl.startsWith('blob:') ? null : l.audioUrl,
      originalUrl: l.originalUrl && !l.originalUrl.startsWith('blob:') ? l.originalUrl : undefined,
      missingFile: l.audioUrl.startsWith('blob:') ? l.name : undefined,
    })),
    midiLanes,
  });
  type SerializedProject = ReturnType<typeof serializeProject>;
  const applyProject = (proj: SerializedProject) => {
    pauseAll();
    teardownGraph();
    setBpm(proj.bpm || 120); setTimeSignature(proj.timeSignature || '4/4');
    setSpeed(proj.speed || 1); setMasterVolume(proj.masterVolume ?? 80);
    setLoopOn(!!proj.loopOn); setLoopStart(proj.loopStart || 0); setLoopEnd(proj.loopEnd || 0);
    setQuantize(proj.quantize || 'Off'); setQSwing(proj.qSwing ?? 50); setSnapOn(proj.snapOn !== false);
    if (proj.pattern) setPattern({ ...emptyPattern(), ...proj.pattern });
    setSeqVolume(proj.seqVolume ?? 85); setSeqSync(proj.seqSync !== false);
    setChords(proj.chords || []); setMarkers(proj.markers || []); setArrSections(proj.arrSections || []);
    if (proj.playerStyle) setPlayerStyle(proj.playerStyle);
    if (proj.playerKey) setPlayerKey(proj.playerKey);
    if (proj.playerProg) setPlayerProg(proj.playerProg);
    if (proj.playerBars) setPlayerBars(proj.playerBars);
    if (proj.playerCx !== undefined) setPlayerCx(proj.playerCx);
    if (proj.playerSeed !== undefined) setPlayerSeed(proj.playerSeed);
    if (proj.bounceFormat) setBounceFormat(proj.bounceFormat);
    if (proj.bounceRate) setBounceRate(proj.bounceRate);
    setBounceMono(!!proj.bounceMono);
    setGenTitle(proj.genTitle || ''); setGenStyle(proj.genStyle || 'atmospheric, cinematic soul');
    setGenLyrics(proj.genLyrics || '[Intro]\n[Verse]\n[Chorus]\n[Outro]'); setGenLength(proj.genLength || 30);
    const song = proj.loadedSongId ? library.find(s2 => s2.id === proj.loadedSongId) || null : null;
    setLoadedSong(song);
    const restored = (proj.lanes || []).filter(l => l.audioUrl) as Lane[];
    const missing = (proj.lanes || []).filter(l => !l.audioUrl).map(l => l.name);
    setLanes(restored);
    setMidiLanes(proj.midiLanes || []);
    setSelectedLaneId(restored[0]?.id || null);
    setSelectedMidiLaneId(null);
    setCurrentTime(0); setDuration(0);
    restored.forEach(l => void computePeaks(l.id, l.audioUrl));
    setProjectName(proj.name || '');
    showToast(missing.length > 0
      ? `Project loaded. Re-add uploaded file lane(s): ${missing.join(', ')} (uploads are session-only).`
      : `Project loaded: ${proj.name}`);
  };
  const readProjects = (): SerializedProject[] => {
    try { return JSON.parse(localStorage.getItem('swcafe-studio-projects-v1') || '[]'); } catch { return []; }
  };
  const saveProject = () => {
    const name = (projectName.trim() || loadedSong?.title || 'Untitled Project');
    try {
      const all = readProjects().filter(p2 => p2.name !== name);
      all.unshift(serializeProject(name));
      localStorage.setItem('swcafe-studio-projects-v1', JSON.stringify(all.slice(0, 30)));
      setSavedProjects(all.map(p2 => ({ name: p2.name, savedAt: p2.savedAt })));
      setProjectName(name);
      showToast(`Project saved in this browser: ${name}`);
    } catch {
      showToast('Save failed — browser storage may be full. Export the project JSON instead.');
    }
  };
  const loadProject = (name: string) => {
    const proj = readProjects().find(p2 => p2.name === name);
    if (proj) applyProject(proj);
  };
  const deleteProject = (name: string) => {
    const all = readProjects().filter(p2 => p2.name !== name);
    try { localStorage.setItem('swcafe-studio-projects-v1', JSON.stringify(all)); } catch { /* noop */ }
    setSavedProjects(all.map(p2 => ({ name: p2.name, savedAt: p2.savedAt })));
  };
  const exportProjectJson = () => {
    const name = (projectName.trim() || loadedSong?.title || 'swcafe-project');
    const blob = new Blob([JSON.stringify(serializeProject(name), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${name.replace(/[^\w-]+/g, '_')}.swcafe.json`; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('Project file exported — keep it with your bounce and stems.');
  };
  const importProjectJson = async (file: File) => {
    try {
      const proj = JSON.parse(await file.text()) as SerializedProject;
      if (proj.app !== 'swcafe-studio') { showToast('That is not a SwCafe Studio project file.'); return; }
      applyProject(proj);
    } catch {
      showToast('Could not read that project file.');
    }
  };
  // Autosave session + restore once on mount.
  const autosaveReadyRef = useRef(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem('swcafe-studio-autosave-v1');
      if (raw) {
        const proj = JSON.parse(raw) as SerializedProject;
        if ((proj.lanes && proj.lanes.some(l => l.audioUrl)) || (proj.midiLanes && proj.midiLanes.length > 0)) {
          // Library may not be loaded yet; loadedSong resolves by title lane anyway.
          window.setTimeout(() => applyProject(proj), 350);
        }
      }
    } catch { /* fresh session */ }
    autosaveReadyRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!autosaveReadyRef.current) return;
    const t = window.setTimeout(() => {
      try { localStorage.setItem('swcafe-studio-autosave-v1', JSON.stringify(serializeProject(projectName.trim() || loadedSong?.title || 'Autosave'))); } catch { /* storage full */ }
    }, 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lanes, midiLanes, bpm, timeSignature, pattern, masterVolume, quantize, qSwing, chords, markers, arrSections]);

  // --- Beginner guide progress + one-tap actions ---
  const toggleGuideStep = (id: string) => {
    setGuideDone(prev => {
      const next = { ...prev, [id]: !prev[id] };
      try { localStorage.setItem('swcafe-studio-guide-v1', JSON.stringify(next)); } catch { /* session only */ }
      return next;
    });
  };
  const runGuideAction = (action?: string) => {
    if (!action) return;
    if (action === 'browser') { if (!leftOpen) toggleBrowser(); setPanel(null); }
    else if (action === 'mixer') { if (!mixerOpen) toggleMixer(); setPanel(null); }
    else if (action === 'inspector') { setInspectorOpen(true); setPanel(null); }
    else if (action === 'add-inst') { addMidiTrack(); setPanel(null); }
    else if (action === 'typing') { setTypingOn(true); setPanel(null); }
    else if (action === 'loop') { if (!loopOn && loopEnd <= loopStart) { setLoopStart(0); setLoopEnd(effDurationRef.current || 16); } setLoopOn(!loopOn); }
    else if (action === 'sequencer') setPanel('sequencer');
    else if (action === 'project') setPanel('project');
    else if (action === 'bounce') { setPanel(null); void bounceMix(); }
    else if (action === 'players') setPanel('players');
    else if (action === 'arrange') setPanel('arrange');
    else if (action === 'plugins') setPanel('plugins');
    else if (action === 'hum') setPanel('hum');
  };
  const exportAllStems = async () => {
    const targets = [
      ...lanesRef.current.map(l => ({ kind: 'audio' as const, id: l.id, name: l.name })),
      ...midiLanesRef.current.filter(l => l.notes.length > 0).map(l => ({ kind: 'midi' as const, id: l.id, name: l.name })),
    ];
    if (targets.length === 0) { showToast('No lanes to export as stems.'); return; }
    showToast(`Exporting ${targets.length} stem file(s) — allow multiple downloads if your browser asks.`);
    for (const t of targets) {
      // Sequential so each download lands cleanly.
      // eslint-disable-next-line no-await-in-loop
      await bounceMix(t);
    }
  };
  // Space = play/pause (documented in the guide; ignore while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, lanes, midiLanes, seqSync]);
  // Keyboard shortcuts: undo/redo + transport/panel keys (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod || e.altKey) return;
      const barDurLocal = (60 / bpmRef.current) * beatsPerBar;
      if (e.key === 'Home') { e.preventDefault(); seekAll(0); }
      else if (e.key === ',') seekAll(Math.max(0, currentTimeRef.current - barDurLocal));
      else if (e.key === '.') seekAll(currentTimeRef.current + barDurLocal);
      else if (typingOn) return; // letter keys are piano keys while Keys is on
      else if (e.key.toLowerCase() === 'l') setLoopOn(v => !v);
      else if (e.key.toLowerCase() === 'm') addMarkerAtPlayhead();
      else if (e.key.toLowerCase() === 'b') toggleBrowser();
      else if (e.key.toLowerCase() === 'x') toggleMixer();
      else if (e.key.toLowerCase() === 'i') setInspectorOpen(v => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typingOn, beatsPerBar, markers, currentTime, bpm]);
  // Transport ticker: clock, cycle wrap, metronome, clip-region element
  // sync, automation/fade tracking. Runs for audio, MIDI-only, recording.
  useEffect(() => {
    if (!isPlaying) return;
    const t = setInterval(() => {
      const now = transportNow();
      const loop = loopRef.current;
      if (loop.on && loop.end > loop.start && now >= loop.end) {
        seekAll(loop.start);
        return;
      }
      currentTimeRef.current = now;
      setCurrentTime(now);
      if (metronomeRef.current) {
        const beatIdx = Math.floor(now / (60 / bpmRef.current));
        if (beatIdx !== lastBeatRef.current) {
          lastBeatRef.current = beatIdx;
          const ctx = ctxRef.current;
          if (ctx) playClick(ctx.currentTime, beatIdx % beatsPerBar === 0);
        }
      }
      // Keep media elements inside their clip region and in sync.
      nodesRef.current.forEach((n, id) => {
        const lane = lanesRef.current.find(l => l.id === id);
        if (!lane) return;
        if (!inClipRegion(lane, now)) {
          if (!n.el.paused) { try { n.el.pause(); } catch { /* noop */ } }
          return;
        }
        const expected = sourceTimeFor(lane, now);
        if (n.el.paused) {
          try { n.el.currentTime = Math.min(expected, n.el.duration || expected); } catch { /* noop */ }
          n.el.play().catch(() => undefined);
        } else if (Math.abs(n.el.currentTime - expected) > 0.4) {
          try { n.el.currentTime = Math.min(expected, n.el.duration || expected); } catch { /* noop */ }
        }
      });
      applyMix();
      const eff = effDurationRef.current;
      if (!loop.on && !isRecordingRef.current && eff > 0 && now >= eff + 0.05 && lanesRef.current.length + midiLanesRef.current.length > 0) {
        pauseAll();
        seekAll(0);
      }
    }, 50);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, beatsPerBar]);

  // Level meters: analyser peaks -> state ~12fps (only while graph exists).
  useEffect(() => {
    const buf = new Float32Array(512);
    const peak = (an: AnalyserNode | null): number => {
      if (!an) return 0;
      an.getFloatTimeDomainData(buf);
      let m = 0;
      for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > m) m = v; }
      return Math.min(1, m);
    };
    const t = setInterval(() => {
      if (!ctxRef.current) return;
      const next: Record<string, number> = { master: peak(masterAnalyserRef.current), mic: peak(micAnalyserRef.current) };
      nodesRef.current.forEach((n, id) => { next[id] = peak(n.analyser); });
      midiNodesRef.current.forEach((n, id) => { next[id] = peak(n.analyser); });
      setLevels(prev => {
        const keys = Object.keys(next);
        if (keys.length === Object.keys(prev).length && keys.every(k => Math.abs((prev[k] || 0) - next[k]) < 0.02)) return prev;
        return next;
      });
    }, 80);
    return () => clearInterval(t);
  }, []);

  // --- Export: real audio download + real mix bounce ---
  const downloadMaster = async () => {
    const master = lanes[0];
    if (!master) { showToast('No audio loaded to download.'); return; }
    try {
      const res = await fetch(master.audioUrl);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${(loadedSong?.title || master.name).replace(/[^\w-]+/g, '_')}.mp3`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      window.open(master.audioUrl, '_blank');
    }
  };

  const encodeWav = (left: Float32Array, right: Float32Array, sampleRate: number): Blob => {
    const len = left.length;
    const buffer = new ArrayBuffer(44 + len * 4);
    const view = new DataView(buffer);
    const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF'); view.setUint32(4, 36 + len * 4, true); writeStr(8, 'WAVE');
    writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
    writeStr(36, 'data'); view.setUint32(40, len * 4, true);
    let off = 44;
    for (let i = 0; i < len; i++) {
      const l = Math.max(-1, Math.min(1, left[i]));
      const r = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(off, l * 32767, true); off += 2;
      view.setInt16(off, r * 32767, true); off += 2;
    }
    return new Blob([view], { type: 'audio/wav' });
  };

  /** Bounce the live lane mix (levels, pan, mute/solo) to a single WAV file.
   *  Audio lanes are rendered from their buffers; MIDI lanes are rendered
   *  with the same simple synth preview voice used for live playback. */
  const bounceMix = async (stem?: { kind: 'audio' | 'midi'; id: string; name: string }) => {
    const srcLanes = stem ? (stem.kind === 'audio' ? lanesRef.current.filter(l => l.id === stem.id) : []) : lanesRef.current;
    const srcMidi = stem ? (stem.kind === 'midi' ? midiLanesRef.current.filter(l => l.id === stem.id) : []) : midiLanesRef.current;
    if (srcLanes.length === 0 && srcMidi.length === 0) { showToast(stem ? 'That lane has nothing to export.' : 'No lanes to bounce.'); return; }
    setIsBouncing(true);
    try {
      const decodeCtx = new OfflineAudioContext(1, 1, 44100);
      const decoded: { buffer: AudioBuffer; lane: Lane }[] = [];
      for (const lane of srcLanes) {
        const res = await fetch(lane.audioUrl);
        const arr = await res.arrayBuffer();
        const buffer = await decodeCtx.decodeAudioData(arr);
        decoded.push({ buffer, lane });
      }
      const sampleRate = bounceRate || 44100;
      const audioDur = decoded.length > 0 ? Math.max(...decoded.map(d => (d.lane.clipStart || 0) + Math.max(0, ((d.lane.trimEnd ?? d.buffer.duration) - (d.lane.trimStart || 0))))) : 0;
      const midiDur = srcMidi.reduce((m, l) => Math.max(m, ...l.notes.map(n => n.end)), 0);
      const maxDur = Math.max(audioDur, midiDur, 1);
      const off = new OfflineAudioContext(2, Math.ceil(maxDur * sampleRate), sampleRate);
      const anySolo = lanesRef.current.some(l => l.solo) || midiLanesRef.current.some(l => l.solo);
      decoded.forEach(({ buffer, lane }) => {
        const src = off.createBufferSource();
        src.buffer = buffer;
        // Reverse + pitch/stretch are rate-based live; the bounce renders the
        // stored (already reversed, if reversed) file at its native rate.
        // Fades ARE rendered here with the clip's curve shape.
        const gain = off.createGain();
        const pan = off.createStereoPanner();
        const effective = stem ? lane.volume / 100 : (lane.muted ? 0 : (anySolo && !lane.solo ? 0 : lane.volume / 100));
        const baseGain = effective * (masterVolume / 100);
        gain.gain.value = baseGain;
        pan.pan.value = lane.pan / 100;
        const clipAt = lane.clipStart || 0;
        const trimIn = lane.trimStart || 0;
        const clipDur = Math.max(0.01, (lane.trimEnd ?? buffer.duration) - trimIn);
        if (lane.fadeIn > 0 && baseGain > 0) {
          const fi = Math.min(lane.fadeIn, clipDur / 2);
          gain.gain.setValueAtTime(0.0001, clipAt);
          if (lane.fadeCurve === 'exp') {
            gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, baseGain), clipAt + fi);
          } else if (lane.fadeCurve === 'log') {
            for (let i = 1; i <= 8; i++) {
              const x = i / 8;
              gain.gain.linearRampToValueAtTime(Math.max(0.0001, baseGain * (1 - (1 - x) * (1 - x))), clipAt + fi * x);
            }
          } else {
            gain.gain.linearRampToValueAtTime(Math.max(0.0001, baseGain), clipAt + fi);
          }
        }
        if (lane.fadeOut > 0 && baseGain > 0) {
          const fo = Math.min(lane.fadeOut, clipDur / 2);
          const start = clipAt + Math.max(0, clipDur - fo);
          gain.gain.setValueAtTime(Math.max(0.0001, baseGain), start);
          if (lane.fadeCurve === 'exp') {
            gain.gain.exponentialRampToValueAtTime(0.0001, clipAt + clipDur);
          } else if (lane.fadeCurve === 'log') {
            for (let i = 1; i <= 8; i++) {
              const x = i / 8;
              gain.gain.linearRampToValueAtTime(Math.max(0.0001, baseGain * (1 - x * x)), start + fo * x);
            }
          } else {
            gain.gain.linearRampToValueAtTime(0.0001, clipAt + clipDur);
          }
        }
        // Volume automation is rendered as gain ramps (absolute 0..100).
        if (lane.automation && lane.automation.length > 0 && !(lane.muted && !stem)) {
          const pts = [...lane.automation].sort((a, b) => a.t - b.t);
          const gAt = (v: number) => Math.max(0.0001, (v / 100) * (masterVolume / 100));
          gain.gain.cancelScheduledValues(0);
          gain.gain.setValueAtTime(gAt(pts[0].v), 0);
          pts.forEach(pt => gain.gain.linearRampToValueAtTime(gAt(pt.v), Math.min(pt.t, clipAt + clipDur)));
        }
        // Lane effects are rendered in the bounce too (same chain as live).
        const fx = createEffectChain(off, lane.effects);
        src.connect(gain); gain.connect(pan);
        pan.connect(fx.input); fx.output.connect(off.destination);
        src.start(clipAt, trimIn, clipDur);
      });
      srcMidi.forEach(lane => {
        const audible = stem ? true : (!lane.muted && (!anySolo || lane.solo));
        if (!audible || lane.notes.length === 0) return;
        const gain = off.createGain();
        const pan = off.createStereoPanner();
        gain.gain.value = (lane.volume / 100) * (masterVolume / 100);
        if (lane.automation && lane.automation.length > 0) {
          const pts = [...lane.automation].sort((a, b) => a.t - b.t);
          gain.gain.setValueAtTime(Math.max(0.0001, (pts[0].v / 100) * (masterVolume / 100)), 0);
          pts.forEach(pt => gain.gain.linearRampToValueAtTime(Math.max(0.0001, (pt.v / 100) * (masterVolume / 100)), pt.t));
        }
        pan.pan.value = lane.pan / 100;
        const fx = createEffectChain(off, lane.effects);
        gain.connect(pan);
        pan.connect(fx.input); fx.output.connect(off.destination);
        lane.notes.forEach(note => {
          playSynthNote(off, gain, { midi: note.pitch, velocity: note.velocity, when: note.start, duration: Math.max(0.05, note.end - note.start), instrument: lane.instrument || 'grand-piano' });
        });
      });
      const rendered = await off.startRendering();
      const blob = encodeWavFormat(rendered.getChannelData(0), rendered.getChannelData(1), sampleRate, bounceFormat, bounceMono);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = stem ? `${stem.name.replace(/[^\w-]+/g, '_')}_stem.wav` : `${(loadedSong?.title || 'swcafe-mix').replace(/[^\w-]+/g, '_')}_mix.wav`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      const fmtLabel = `${bounceFormat === 'wav16' ? '16-bit' : bounceFormat === 'wav24' ? '24-bit' : '32-bit float'} WAV ${sampleRate / 1000}k${bounceMono ? ' mono' : ''}`;
      showToast(stem ? `Stem exported: ${stem.name} (${fmtLabel}, automation included).` : `Mix bounced (${fmtLabel}). MIDI lanes use the preview synth voice; WAM inserts are live-only and not in the bounce.`);
    } catch {
      if (stem) showToast('Stem export needs decodable audio for that lane.');
      else { showToast('Bounce needs decodable audio — downloading the master file instead.'); await downloadMaster(); }
    } finally {
      setIsBouncing(false);
    }
  };

  const selectedLane = lanes.find(l => l.id === selectedLaneId) || null;

  // --- Effects rack: per-lane plugins (audio + MIDI lanes) ---
  const fxTarget = selectedLane
    ? { kind: 'audio' as const, id: selectedLane.id, name: selectedLane.name, effects: selectedLane.effects }
    : (() => {
        const m = midiLanes.find(l => l.id === selectedMidiLaneId);
        return m ? { kind: 'midi' as const, id: m.id, name: m.name, effects: m.effects } : null;
      })();

  const setFxForTarget = (effects: PluginInstance[]) => {
    if (!fxTarget) return;
    if (fxTarget.kind === 'audio') updateLane(fxTarget.id, { effects });
    else updateMidiLane(fxTarget.id, { effects });
  };

  const addPlugin = (type: PluginType, preset?: Record<string, number>) => {
    if (!fxTarget) { showToast('Select a lane first, then add an effect.'); return; }
    const existing = fxTarget.effects.find(p => p.type === type);
    if (existing) {
      // One slot per effect type: re-apply the preset and enable it.
      setFxForTarget(fxTarget.effects.map(p => (p.type === type ? { ...p, enabled: true, params: { ...p.params, ...(preset || {}) } } : p)));
      showToast(`${PLUGIN_DEFS[type].label} is already on this lane — preset re-applied and enabled.`);
      return;
    }
    setFxForTarget([...fxTarget.effects, createPluginInstance(type, preset)]);
    showToast(`${PLUGIN_DEFS[type].label} added to ${fxTarget.name}.`);
  };

  const updatePluginParam = (pluginId: string, key: string, value: number) => {
    if (!fxTarget) return;
    setFxForTarget(fxTarget.effects.map(p => (p.id === pluginId ? { ...p, params: { ...p.params, [key]: value } } : p)));
  };

  const togglePlugin = (pluginId: string) => {
    if (!fxTarget) return;
    setFxForTarget(fxTarget.effects.map(p => (p.id === pluginId ? { ...p, enabled: !p.enabled } : p)));
  };

  const removePlugin = (pluginId: string) => {
    if (!fxTarget) return;
    setFxForTarget(fxTarget.effects.filter(p => p.id !== pluginId));
  };

  /** Plugin Builder: match the prompt to presets from the built-in library.
   *  Honest by design — this is preset-matching, not generated DSP. */
  const handlePluginPrompt = () => {
    const text = pluginPrompt.trim();
    if (!text) {
      setPluginPromptNote('Describe an effect — e.g. "warm hall reverb" or "sweeping auto-pan".');
      return;
    }
    if (!fxTarget) {
      setPluginPromptNote('Select a lane first — the built effect goes on the selected lane.');
      return;
    }
    const { matches, notes } = matchPluginsFromPrompt(text);
    if (matches.length === 0) {
      setPluginPromptNote(
        `No match for that — I can build chorus, auto-pan, delay, or reverb from words. Try "add a warm hall reverb".${notes.length > 0 ? ` ${notes.join(' ')}` : ''}`
      );
      return;
    }
    // Apply all matches to one fresh effects list (one state write, so a
    // prompt matching two effects keeps both).
    let effects = [...fxTarget.effects];
    matches.forEach(m => {
      const existing = effects.find(p => p.type === m.type);
      if (existing) {
        effects = effects.map(p => (p.type === m.type ? { ...p, enabled: true, params: { ...p.params, ...m.preset } } : p));
      } else {
        effects = [...effects, createPluginInstance(m.type, m.preset)];
      }
    });
    setFxForTarget(effects);
    setPluginPromptNote(
      `Built from your words (preset match, not generated DSP): ${matches.map(m => m.why).join(' · ')}.${notes.length > 0 ? ` ${notes.join(' ')}` : ''}`
    );
  };

  const barDur = (60 / bpm) * beatsPerBar;
  const effDuration = Math.max(
    duration,
    ...lanes.map(l => clipEndOf(l)),
    ...midiLanes.flatMap(l => l.notes.map(n => n.end)),
    loopEnd,
    isRecording ? currentTime + barDur : 0,
    0,
  );
  effDurationRef.current = effDuration;
  const playheadPct = 0; // computed after gridDur below
  const totalBars = effDuration > 0 ? Math.max(17, Math.ceil(effDuration / barDur)) : 17;
  const gridDur = Math.max(effDuration, totalBars * barDur);
  gridDurRef.current = gridDur;
  const loopBand = loopEnd > loopStart ? { left: (loopStart / gridDur) * 100, width: ((loopEnd - loopStart) / gridDur) * 100 } : null;
  const barStep = totalBars > 64 ? 8 : totalBars > 32 ? 4 : totalBars > 20 ? 2 : 1;
  const barPct = (barDur / gridDur) * 100;
  const beatPct = ((60 / bpm) / gridDur) * 100;
  const gridBg = { backgroundImage: `repeating-linear-gradient(to right, rgba(212,175,55,.28) 0 1px, transparent 1px ${barPct}%), repeating-linear-gradient(to right, rgba(255,255,255,.06) 0 1px, transparent 1px ${beatPct}%)` };
  const playheadPctReal = gridDur > 0 ? Math.min((currentTime / gridDur) * 100, 100) : 0;
  const seekFromRuler = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressSeekRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1);
    const raw = frac * gridDur; const beat = 60 / bpm; seekAll(snapOn ? Math.round(raw / beat) * beat : raw);
  };

  return (
    <div className="h-full flex flex-col text-[#f3ead2] font-sans select-none overflow-hidden text-left relative" style={{background:"radial-gradient(900px 500px at 15% -10%, rgba(212,175,55,.20), transparent 60%), radial-gradient(800px 500px at 90% 110%, rgba(212,175,55,.12), transparent 55%), linear-gradient(160deg,#101012,#070708 55%,#0c0b09)"}}>
      {toast && (
        <div className="fixed top-5 right-4 sm:right-6 z-[70] max-w-[min(420px,92vw)] bg-white/[0.045] backdrop-blur-xl border border-amber-400/50 text-amber-200 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 text-xs font-bold animate-in slide-in-from-top-3 backdrop-blur-md">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-300 animate-pulse"></span>
          <span>{toast}</span>
          <button onClick={() => setToast(null)} className="ml-2 text-zinc-400 hover:text-white text-sm">✕</button>
        </div>
      )}

      {/* MENU BAR — mirrors the picture's top strip, SwCafe's own actions */}
      <div className="min-h-6 bg-black/70 backdrop-blur-xl border-b border-white/5 flex items-center gap-4 px-3 z-40 shrink-0 text-[11px] text-zinc-300 overflow-x-auto whitespace-nowrap custom-scrollbar">
        <span className="font-black text-amber-200">☕ SwCafe Studio</span>
        <button onClick={() => void bounceMix()} title="File — bounce the mix to WAV" className="hover:text-amber-200">File</button>
        <button onClick={() => setTypingOn(!typingOn)} title="Edit — musical typing keyboard" className="hover:text-amber-200">Edit</button>
        <button onClick={addMidiTrack} title="Track — add a new Inst (MIDI) track" className="hover:text-amber-200">Track</button>
        <button onClick={toggleBrowser} title="Navigate — show/hide Browser" className="hover:text-amber-200">Navigate</button>
        <button onClick={toggleMixer} title="Mix — collapse/expand mixer" className="hover:text-amber-200">Mix</button>
        <button onClick={() => setInspectorOpen(!inspectorOpen)} title="View — show/hide Inspector" className="hover:text-amber-200">View</button>
        <button onClick={() => setPanel(panel === 'learn' ? null : 'learn')} title="Learn — beginner guide, shortcuts, glossary" className="hover:text-amber-200 font-bold text-amber-200/90">🎓 Learn</button>
        <button onClick={() => setPanel(panel === 'sequencer' ? null : 'sequencer')} title="Step Sequencer — build a drum pattern" className="hover:text-amber-200 font-bold text-amber-200/90">🥁 Sequencer</button>
        <button onClick={() => setPanel(panel === 'project' ? null : 'project')} title="Project — save, load, export, stems" className="hover:text-amber-200 font-bold text-amber-200/90">💾 Project</button>
        <button onClick={() => setPanel(panel === 'players' ? null : 'players')} title="Session Players — generated bass/keys/drums following your chord track" className="hover:text-amber-200 font-bold text-amber-200/90">🎸 Players</button>
        <button onClick={() => setPanel(panel === 'arrange' ? null : 'arrange')} title="Arrange — chord track, markers, sections" className="hover:text-amber-200 font-bold text-amber-200/90">🧭 Arrange</button>
        <button onClick={() => setPanel(panel === 'hum' ? null : 'hum')} title="Hum to Instrument — hum a melody, get editable MIDI" className="hover:text-amber-200 font-bold text-amber-200/90">🎤 Hum</button>
        <button onClick={() => setPanel(panel === 'plugins' ? null : 'plugins')} title="Plugins — third-party WAM web plugins by URL (VST/AU cannot run in a browser)" className="hover:text-amber-200 font-bold text-amber-200/90">🔌 Plugins</button>
        <button onClick={undo} disabled={undoCount === 0} title="Undo (Ctrl+Z)" className="hover:text-amber-200 disabled:opacity-35">↩ Undo</button>
        <button onClick={redo} disabled={redoCount === 0} title="Redo (Ctrl+Shift+Z)" className="hover:text-amber-200 disabled:opacity-35">↪ Redo</button>
        <span className="ml-auto pl-4 text-[10px] text-zinc-500 truncate max-w-[180px] shrink-0">{loadedSong ? loadedSong.title : 'Untitled — Tracks'}</span>
      </div>
      {/* CONTROL BAR — transport left, LCD dead-center like the picture */}
      <div className="relative bg-white/[0.045] backdrop-blur-xl border-b border-white/5 flex flex-wrap items-center justify-between px-3 sm:px-4 py-1.5 z-40 shrink-0 gap-x-3 gap-y-1.5">
        <div className="flex items-center gap-2 min-w-0 shrink-0 order-1">
          <h1 className="text-sm font-extrabold tracking-[0.22em] text-white uppercase font-mono flex items-center gap-1.5 shrink-0">
            <span className="text-amber-300 text-base">☕</span> swcafe studio
          </h1>
          <span className="text-[10px] text-zinc-400 truncate max-w-[140px] xl:max-w-[220px] hidden lg:block">
            {loadedSong ? loadedSong.title : 'No song loaded'}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 min-w-0 flex-1 order-3 lg:order-2 basis-full lg:basis-auto">
          <button onClick={stopAll} title="Stop / back to start" className="w-8 h-8 rounded-full hover:bg-white/10 text-zinc-300 flex items-center justify-center transition-colors">
            <RotateCcw size={14} />
          </button>
          <button
            onClick={togglePlay}
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-all shadow-md ${isPlaying ? 'bg-red-500 text-white' : 'bg-gradient-to-r from-amber-200 via-[#d4af37] to-yellow-600 text-black hover:scale-105'}`}
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={16} className="fill-current text-white" /> : <Play size={16} className="fill-current text-black ml-0.5" />}
          </button>
          <button
            onClick={() => void startRecording()}
            title={isRecording ? 'Stop recording' : 'Record — mic take on the armed audio track (or new Vocal track); armed Inst track captures MIDI notes'}
            className={`w-10 h-10 rounded-full flex items-center justify-center border transition-all ${isRecording ? 'bg-red-500 border-red-300 animate-pulse' : 'bg-white/[0.06] border-white/10 hover:border-red-400/60'}`}
          >
            <span className={`w-3.5 h-3.5 rounded-full ${isRecording ? 'bg-white' : 'bg-red-500'}`} />
          </button>
          {counting !== null && <span className="text-[11px] font-black text-amber-200 animate-pulse" title="Count-in">Count {counting}…</span>}
          {isRecording && <span className="hidden md:flex items-center gap-1.5 text-[9px] font-black uppercase text-red-300"><span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> Rec <LevelMeter level={levels.mic || 0} height={22} /></span>}
          <button
            onClick={() => {
              if (!loopOn && loopEnd <= loopStart) { setLoopStart(0); setLoopEnd(effDuration || barDur * 4); }
              setLoopOn(!loopOn);
            }}
            title="Cycle / loop region — set In/Out at the playhead with the bracket buttons"
            className={`px-2 py-1 rounded text-[9px] font-black uppercase border transition-colors ${loopOn ? 'bg-amber-400/10 text-amber-300 border-amber-400/25' : 'bg-white/[0.06] backdrop-blur-md border-white/5 text-zinc-500 hover:text-zinc-300'}`}
          >
            <span className="flex items-center gap-1"><Repeat size={10} /> Cycle</span>
          </button>
          <button
            onClick={() => setTypingOn(!typingOn)}
            title="Musical typing — play notes with your computer keyboard (A–K rows)"
            className={`px-2 py-1 rounded text-[9px] font-black uppercase border transition-colors ${typingOn ? 'bg-amber-400/10 text-amber-300 border-amber-400/25' : 'bg-white/[0.06] backdrop-blur-md border-white/5 text-zinc-500 hover:text-zinc-300'}`}
          >
            <span className="flex items-center gap-1"><Keyboard size={10} /> Keys</span>
          </button>
          <button onClick={() => { setLoopStart(Math.round(currentTime / barDur) * barDur); if (loopEnd <= currentTime) setLoopEnd(Math.round(currentTime / barDur) * barDur + barDur * 4); setLoopOn(true); }} title="Set cycle In at playhead (snapped to bar)" className="px-2 py-1 shrink-0 rounded text-[9px] font-black bg-white/[0.06] border border-white/10 text-zinc-400 hover:text-amber-200">[ In</button>
          <button onClick={() => { const out = Math.max(loopStart + barDur, Math.round(currentTime / barDur) * barDur); setLoopEnd(out); setLoopOn(true); }} title="Set cycle Out at playhead (snapped to bar)" className="px-2 py-1 shrink-0 rounded text-[9px] font-black bg-white/[0.06] border border-white/10 text-zinc-400 hover:text-amber-200">Out ]</button>
          {[['Click',metronomeOn,()=>setMetronomeOn(!metronomeOn),'Metronome click on every beat, accent on the bar'],['Count-in',countInOn,()=>setCountInOn(!countInOn),'One-bar count-in before play/record'],['Snap',snapOn,()=>setSnapOn(!snapOn),'Snap ruler clicks to the nearest beat'],['Mixer',mixerOpen,toggleMixer,'Collapse/expand the mixer'],['Browser',leftOpen,toggleBrowser,'Collapse/expand Browser (loops, session, generate)'],['Inspector',inspectorOpen,()=>setInspectorOpen(!inspectorOpen),'Show/hide channel inspector']].map(([label,on,fn,title]) => (
            <button key={label as string} onClick={fn as () => void} title={title as string} className={`px-2 py-1 rounded-full text-[9px] font-black uppercase border backdrop-blur-md transition-colors shrink-0 ${on ? 'bg-amber-400/15 text-amber-200 border-amber-400/30' : 'bg-white/[0.05] border-white/10 text-zinc-500 hover:text-zinc-200'}`}>{label as string}</button>
          ))}
          {/* LCD — timecode · bar/beat · tempo · signature, like Stephen's Logic shot */}
          <div className="flex max-w-full min-w-0 bg-black/70 backdrop-blur-xl rounded-lg border border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,.08),0_0_18px_rgba(212,175,55,.12)] py-1 px-2 sm:px-3 items-center gap-2 sm:gap-3 shrink" title="Transport LCD: timecode, bar.beat, tempo, time signature">
            <span className="text-[16px] sm:text-[20px] xl:text-[22px] leading-none font-mono text-zinc-100 font-extrabold tabular-nums tracking-tight whitespace-nowrap">{`01:${String(Math.floor(currentTime/60)).padStart(2,'0')}:${String(Math.floor(currentTime%60)).padStart(2,'0')}.${String(Math.floor((currentTime%1)*100)).padStart(2,'0')}`}</span>
            <span className="hidden md:block text-[11px] font-mono text-zinc-400 tabular-nums whitespace-nowrap">{barBeat(currentTime, bpm, beatsPerBar)}<span className="block text-[7px] text-zinc-600 uppercase tracking-widest">bar.beat</span></span>
            <span className="text-[13px] leading-none font-mono text-amber-200 font-extrabold tabular-nums">{bpm.toFixed(4)}<span className="block text-[7px] text-zinc-600 uppercase tracking-widest font-sans">Keep Tempo</span></span>
            <span className="text-[13px] leading-none font-mono text-zinc-200 font-bold">{timeSignature}<span className="block text-[8px] text-zinc-500">/16</span></span>
            <span className="hidden xl:block text-[8px] font-mono text-zinc-500 leading-tight whitespace-nowrap">{loopOn ? `In ${fmtTime(loopStart)}` : 'No In'}<br/>{loopOn ? `Out ${fmtTime(loopEnd)}` : 'No Out'}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 min-w-0 shrink order-2 lg:order-3 ml-auto lg:ml-0">
          <label className="hidden xl:flex items-center gap-1 text-[9px] font-bold text-zinc-500 uppercase">
            BPM
            <input type="number" value={bpm} onChange={(e) => setBpm(Math.max(40, Math.min(240, parseInt(e.target.value) || 120)))} className="bg-white/[0.06] backdrop-blur-md border border-white/5 rounded px-1.5 py-1 text-[11px] font-mono text-zinc-200 w-14 text-center outline-none" />
          </label>
          <select value={timeSignature} onChange={(e) => setTimeSignature(e.target.value)} className="hidden xl:block bg-white/[0.06] backdrop-blur-md border border-white/5 rounded px-1.5 py-1 text-[11px] font-mono text-zinc-300 outline-none cursor-pointer">
            <option value="4/4">4/4</option>
            <option value="3/4">3/4</option>
            <option value="6/8">6/8</option>
          </select>
          <select value={String(speed)} onChange={(e) => { const s = parseFloat(e.target.value); setSpeed(s); nodesRef.current.forEach((n, id) => { const lane = lanesRef.current.find(l => l.id === id); if (lane) n.el.playbackRate = effectiveRate(lane, s); }); }} className="bg-white/[0.06] backdrop-blur-md border border-white/5 rounded px-1.5 py-1 text-[11px] font-mono text-zinc-300 outline-none cursor-pointer" title="Playback speed (real)">
            <option value="0.5">0.5×</option>
            <option value="1">1×</option>
            <option value="2">2×</option>
          </select>
          <div className="hidden md:flex items-center gap-1.5">
            <Volume2 size={12} className="text-zinc-500 shrink-0" />
            <input type="range" min="0" max="100" value={masterVolume} onChange={(e) => setMasterVolume(parseInt(e.target.value))} className="w-12 xl:w-16 accent-[#d4af37] h-1 cursor-pointer" />
            <span className="text-[9px] font-mono font-black text-zinc-400 w-7 text-right">{masterVolume}%</span>
          </div>
          <button onClick={downloadMaster} title="Download the master audio file" className="h-8 px-2.5 rounded-lg bg-white/[0.06] backdrop-blur-md hover:bg-white/10 border border-white/5 flex items-center gap-1.5 text-[10px] font-bold text-zinc-300 transition-colors">
            <Download size={11} /> <span className="hidden sm:inline">Master</span>
          </button>
          <button onClick={() => void bounceMix()} disabled={isBouncing} title="Bounce all lanes to one WAV mix file" className="h-8 px-2.5 rounded-lg bg-gradient-to-r from-amber-200 via-[#d4af37] to-yellow-600 hover:brightness-110 text-white font-bold text-[10px] uppercase flex items-center gap-1.5 transition-all disabled:opacity-50">
            {isBouncing ? 'Bouncing…' : 'Bounce Mix'}
          </button>
        </div>
      </div>

      {/* THREE-PANE WORKSPACE */}
      <div className="flex-1 flex overflow-hidden min-h-0 relative">

        {/* LEFT: SOURCE + GENERATE */}
        {!leftOpen && (
          <button onClick={toggleBrowser} aria-expanded={false} title="Expand Browser — loops, session songs, generate" className="w-9 border-r border-amber-400/20 bg-white/[0.045] backdrop-blur-xl shrink-0 flex flex-col items-center py-3 gap-3 hover:bg-amber-400/10 transition-colors z-30">
            <span className="text-amber-300 text-xs">▸</span>
            <span className="text-[9px] font-black uppercase tracking-[0.3em] text-amber-200" style={{writingMode:'vertical-rl'}}>Browser · Loops</span>
          </button>
        )}
        {leftOpen && (<div className="w-[clamp(232px,23%,420px)] border-r border-white/10 bg-black/35 backdrop-blur-xl flex flex-col shrink-0 min-h-0 z-30">
          <div className="flex-1 overflow-y-auto p-3 space-y-4 custom-scrollbar">
            <div className="space-y-2">
              <div className="flex items-center justify-between"><button onClick={toggleBrowser} aria-expanded={true} title="Collapse Browser" className="flex items-center gap-1.5"><span className="text-amber-300 text-[10px]">▾</span><span className="text-[12px] font-bold text-zinc-100">Browser</span></button><span className="text-[8px] font-mono text-zinc-500">{library.length} items · Collapse</span></div>
              <input type="search" value={browserSearch} onChange={e=>setBrowserSearch(e.target.value)} placeholder="🔍 Search" className="w-full bg-black/40 backdrop-blur-md border border-white/10 rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-200 outline-none focus:border-amber-400/50" />
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-0.5">
                  {['All','Loops & One-Shots','Instruments','Effects','Plug-in Presets','Sound Library'].map(c=>(
                    <button key={c} onClick={()=>{setBrowserCat(c); if(c==='Instruments') addMidiTrack(); if(c==='Effects'||c==='Plug-in Presets'){setInspectorOpen(true); setInspectorTab('channel');}}} className={`w-full text-left px-2 py-1 rounded-md text-[10px] font-bold ${browserCat===c?'bg-amber-400/20 text-amber-100 border border-amber-400/30':'text-zinc-400 hover:bg-white/5 border border-transparent'}`}>{c}</button>
                  ))}
                </div>
                <div className="space-y-2">
                  <div className="flex rounded-full bg-black/40 border border-white/10 p-0.5">{(['Loops','One-Shots'] as const).map(t=><button key={t} onClick={()=>setBrowserTab(t)} className={`flex-1 py-1 rounded-full text-[9px] font-black ${browserTab===t?'bg-gradient-to-r from-amber-200 to-[#d4af37] text-black':'text-zinc-400'}`}>{t}</button>)}</div>
                  <p className="text-[9px] text-zinc-500 leading-snug">{browserCat==='Instruments'?'Added a new Inst track — synth preview voice, edit it in the piano roll.':browserCat==='Effects'||browserCat==='Plug-in Presets'?'Effects live in the Inspector rack on the selected track (real Web Audio inserts).':`${browserTab}: CC0 808 samples + built-in synthesized pack below (preview ▶, add as track ＋), plus your saved songs.`}</p>
                </div>
              </div>
            </div>
            <div className="space-y-2 border-t border-white/5 pt-4">
              <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">{browserTab} — CC0 samples (808)</span>
              <div className="space-y-1 max-h-52 overflow-y-auto custom-scrollbar pr-1">
                {CC0_SAMPLES.filter(item => (browserTab === 'Loops' ? item.kind === 'loop' : item.kind === 'one-shot') && (!browserSearch || `${item.name} ${item.category}`.toLowerCase().includes(browserSearch.toLowerCase()))).map(item => (
                  <div key={item.id} className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-amber-400/[0.05] border border-amber-400/15">
                    <button onClick={() => void previewCc0(item)} title={`Preview ${item.name}${item.bpm ? ` (tempo-matched to ${bpm} BPM)` : ''}`} className="w-6 h-6 shrink-0 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-200 text-[9px] hover:bg-amber-400/30">▶</button>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[10px] font-bold text-zinc-200 truncate">{item.name}</span>
                      <span className="block text-[8px] text-zinc-500">{item.category}{item.bpm ? ` · ${item.bpm} BPM · ${item.bars || 2} bars` : ''} · CC0</span>
                    </span>
                    <button onClick={() => addCc0AsTrack(item)} title="Add as track" className="shrink-0 px-2 py-1 rounded-md bg-white/10 hover:bg-amber-400/25 text-[9px] font-black uppercase text-zinc-100">＋ Track</button>
                  </div>
                ))}
              </div>
              <p className="text-[8px] text-zinc-600 leading-snug">CC0 1.0 public-domain 808 samples — free for commercial use, no attribution required. Loops Flex-match to your BPM when added.</p>
              <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 block pt-1">{browserTab} Pack — synthesized</span>
              <div className="space-y-1 max-h-52 overflow-y-auto custom-scrollbar pr-1">
                {LOOP_PACK.filter(item => (browserTab === 'Loops' ? item.kind === 'loop' : item.kind === 'one-shot') && (!browserSearch || `${item.name} ${item.genre}`.toLowerCase().includes(browserSearch.toLowerCase()))).map(item => (
                  <div key={item.id} className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-white/[0.04] border border-white/5">
                    <button onClick={() => previewPackItem(item)} title={`Preview ${item.name} at ${bpm} BPM`} className="w-6 h-6 shrink-0 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-200 text-[9px] hover:bg-amber-400/30">▶</button>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[10px] font-bold text-zinc-200 truncate">{item.name}</span>
                      <span className="block text-[8px] text-zinc-500">{item.genre}{item.kind === 'loop' ? ` · ${item.bars} bars · loops` : ' · one-shot'}</span>
                    </span>
                    <button onClick={() => void addPackItemAsTrack(item)} title="Add as track" className="shrink-0 px-2 py-1 rounded-md bg-white/10 hover:bg-amber-400/25 text-[9px] font-black uppercase text-zinc-100">＋ Track</button>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-2 border-t border-white/5 pt-4">
              <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">Session — Load a Song</span>
              {library.length === 0 && <p className="text-[11px] text-zinc-500">Your library is empty. Generate a track below.</p>}
              <div className="space-y-1 max-h-44 overflow-y-auto custom-scrollbar pr-1">
                {library.filter(song => !browserSearch || `${song.title} ${song.genre}`.toLowerCase().includes(browserSearch.toLowerCase())).map(song => {
                  const isLoaded = loadedSong?.id === song.id;
                  return (
                    <button
                      key={song.id}
                      onClick={() => loadSong(song)}
                      className={`w-full text-left px-2.5 py-2 rounded-lg border transition-all ${isLoaded ? 'bg-amber-400/10 border-amber-400/30 text-white' : 'bg-white/[0.06] backdrop-blur-md border-white/5 text-zinc-300 hover:bg-white/5'}`}
                    >
                      <span className="block text-[11px] font-bold truncate">{song.title}</span>
                      <span className="block text-[9px] text-zinc-500 truncate">{song.genre}{song.audioUrl ? ' · ▶ audio' : ' · lyrics only'}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[9px] text-zinc-600 leading-snug">Songs without audio load their lyrics + style into the generate form instead — generate them to hear them here.</p>
            </div>

            <div className="space-y-2 border-t border-white/5 pt-4">
              <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">Generate</span>
              <input type="text" value={genTitle} onChange={(e) => setGenTitle(e.target.value)} placeholder="Song title (optional)" className="w-full bg-white/[0.06] backdrop-blur-md border border-white/5 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-400/40" />
              <input type="text" value={genStyle} onChange={(e) => setGenStyle(e.target.value)} placeholder="Style of music" className="w-full bg-white/[0.06] backdrop-blur-md border border-white/5 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-400/40" />
              <div className="relative border border-white/5 bg-white/[0.06] backdrop-blur-md rounded-xl overflow-hidden focus-within:border-amber-400/30">
                <textarea value={genLyrics} onChange={(e) => setGenLyrics(e.target.value)} className="w-full h-28 bg-transparent p-3 text-xs text-zinc-300 leading-normal focus:outline-none resize-none custom-scrollbar" style={{ caretColor: '#d4af37' }} />
                <div className="absolute bottom-2 left-2.5 right-2.5 flex justify-between items-center">
                  <button onClick={() => void handleAILyrics()} className="p-1.5 rounded-md hover:bg-white/10 text-zinc-400 hover:text-amber-300 transition-colors" title="Generate lyrics with AI">
                    <Sparkles size={11} />
                  </button>
                  <span className="text-[9px] text-zinc-600 font-mono">{genLyrics.length} chr</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {['[Intro]', '[Verse]', '[Chorus]', '[Bridge]', '[Outro]'].map(tag => (
                  <button key={tag} onClick={() => setGenLyrics(prev => (prev.trim() ? `${prev.trimEnd()}\n${tag}\n` : `${tag}\n`))} className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-white/[0.06] backdrop-blur-md text-zinc-400 border border-white/5 hover:text-white transition-all">{tag}</button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[9px] font-bold text-zinc-500 uppercase mr-1">Length</span>
                {[15, 30, 60, 120].map(len => (
                  <button key={len} onClick={() => setGenLength(len)} className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all ${genLength === len ? 'bg-amber-400/10 text-amber-300 border-amber-400/25' : 'bg-white/[0.06] backdrop-blur-md text-zinc-400 border-white/5 hover:text-white'}`}>{len}s</button>
                ))}
              </div>
              {isGenerating ? (
                <div className="space-y-2">
                  <div className="w-full py-2.5 rounded-lg bg-white/10 text-zinc-200 text-[10px] font-black uppercase tracking-wider text-center">{genStatus || 'Composing…'}</div>
                  <button onClick={() => void cancelGeneration()} className="w-full py-2 rounded-lg bg-white/[0.06] backdrop-blur-md hover:bg-white/10 border border-white/5 text-[10px] font-black uppercase tracking-wider text-zinc-300 transition-colors">Cancel</button>
                </div>
              ) : (
                <button onClick={handleGenerate} className="w-full h-10 bg-gradient-to-r from-amber-200 via-[#d4af37] to-yellow-600 hover:brightness-110 text-white font-black rounded-lg text-xs uppercase tracking-widest shadow-lg shadow-black/40 active:scale-[0.98] transition-all">
                  Create ♪
                </button>
              )}
              <button onClick={handleExtend} disabled={!loadedSong || isGenerating} className="w-full py-2.5 rounded-lg bg-white/[0.06] backdrop-blur-md hover:bg-white/10 border border-white/5 text-[10px] font-black uppercase tracking-wider text-zinc-200 transition-all disabled:opacity-40 flex items-center justify-center gap-1.5">
                <Plus size={11} /> Extend current song
              </button>
              <p className="text-[9px] text-zinc-600 leading-snug">Extend generates a new continuation track — it does not append audio to the current file. MusicGen is instrumental-only: lyrics shape the mood, they are not sung.</p>
            </div>

            <div className="space-y-2 border-t border-white/5 pt-4">
              <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">About these lanes</span>
              <p className="text-[10px] text-zinc-500 leading-relaxed">Stem split (Project panel) is a spectral approximation — center/bass/bright/sides with bleed, not a trained model. Uploaded lanes live in this session only; they are not saved to the library.</p>
              <p className="text-[10px] text-zinc-500 leading-relaxed">MIDI lanes play a simple synth preview voice — not a sampled instrument. Double-click any clip for its Clip Settings (volume, pitch, loop, reverse, stretch, fades). Right-click a clip to rename it. Shift-H hides a lane, Shift-Alt-H shows hidden lanes again.</p>
              <button onClick={onOpenVoice} className="w-full py-2 rounded-lg bg-white/[0.06] backdrop-blur-md hover:bg-white/10 border border-white/5 text-[10px] font-black uppercase tracking-wider text-amber-200 transition-colors">+ Voice</button>
            </div>
          </div>
          <div className="min-h-9 py-1 border-t border-white/10 flex items-center justify-between gap-2 px-3 shrink-0"><span className="text-[10px] text-zinc-400">Sorted by: <b className="text-zinc-200">Relevance</b><span className="block text-[9px] text-zinc-600">{library.length} items</span></span><button onClick={addMidiTrack} title="Add Inst track" className="w-6 h-6 rounded bg-white/10 hover:bg-amber-400/30 text-zinc-200">+</button></div>
        </div>

        )}

        {/* CLIP SETTINGS — sidebar left of the timeline (double-click a clip to open) */}
        {clipPanelOpen && selectedLane && (
          <div className="w-[216px] xl:w-[240px] border-r border-white/5 bg-white/[0.045] backdrop-blur-xl flex flex-col shrink-0 min-h-0 z-30">
            <div className="flex items-center justify-between px-3.5 py-3 border-b border-white/5 shrink-0">
              <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
                <SlidersHorizontal size={11} className="text-amber-300" /> Clip Settings
              </span>
              <button onClick={() => setClipPanelOpen(false)} className="text-zinc-500 hover:text-white transition-colors" title="Close Clip Settings">
                <X size={13} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3.5 space-y-4 custom-scrollbar">
              <div className="space-y-1">
                <span className="text-[9px] font-extrabold text-zinc-500 uppercase block">Clip name</span>
                <input
                  type="text"
                  value={selectedLane.name}
                  onChange={(e) => updateLane(selectedLane.id, { name: e.target.value })}
                  className="w-full bg-white/[0.06] backdrop-blur-md border border-white/5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-amber-400/40"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[9px] font-extrabold text-zinc-500 uppercase"><span>Volume</span><span className="text-zinc-300 font-mono">{selectedLane.volume}%</span></div>
                <input type="range" min="0" max="100" value={selectedLane.volume} onChange={(e) => updateLane(selectedLane.id, { volume: parseInt(e.target.value) })} className="w-full accent-[#d4af37] cursor-pointer h-1" />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[9px] font-extrabold text-zinc-500 uppercase"><span>Fine pitch</span><span className="text-zinc-300 font-mono">{formatPitch(selectedLane.pitch)} st</span></div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={pitchText}
                    onChange={(e) => {
                      setPitchText(e.target.value);
                      const p = parsePitchText(e.target.value);
                      if (p !== null && Math.abs(p) <= 24) updateLane(selectedLane.id, { pitch: p });
                    }}
                    className="w-20 bg-white/[0.06] backdrop-blur-md border border-white/5 rounded-lg px-2 py-1.5 text-[11px] font-mono text-zinc-200 outline-none focus:border-amber-400/40 text-center"
                    title="Semitones.cents — e.g. 2.38 means 2 semitones and 38 cents"
                  />
                  <input
                    type="range" min="-12" max="12" step="0.1" value={selectedLane.pitch}
                    onChange={(e) => { const p = parseFloat(e.target.value); setPitchText(formatPitch(p)); updateLane(selectedLane.id, { pitch: p }); }}
                    className="flex-1 accent-[#d4af37] cursor-pointer h-1"
                  />
                </div>
                <p className="text-[9px] text-zinc-600 leading-snug">Type semitones.cents — 2.38 = 2 semitones + 38 cents. Pitch uses playback rate, so it also shifts tempo.</p>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[9px] font-extrabold text-zinc-500 uppercase"><span>Timestretch</span><span className="text-zinc-300 font-mono">{selectedLane.stretch.toFixed(2)}×</span></div>
                <input
                  type="range" min="0.5" max="2" step="0.05" value={selectedLane.stretch}
                  onChange={(e) => updateLane(selectedLane.id, { stretch: parseFloat(e.target.value) })}
                  className="w-full accent-[#d4af37] cursor-pointer h-1"
                />
                <p className="text-[9px] text-zinc-600 leading-snug">Tape-style stretch moves tempo and pitch together. Turn on Flex preview below to hold pitch, or Apply Flex to bake pitch/time independently.</p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => updateLane(selectedLane.id, { loop: !selectedLane.loop })}
                  className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase transition-colors ${selectedLane.loop ? 'bg-amber-400/20 text-amber-200 border border-amber-400/30' : 'bg-white/5 text-zinc-400 hover:bg-white/10 border border-white/5'}`}
                  title="Restart this clip when it ends"
                >
                  Loop {selectedLane.loop ? 'On' : 'Off'}
                </button>
                <button
                  onClick={() => void toggleReverse(selectedLane)}
                  disabled={reversingLaneId === selectedLane.id}
                  className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase transition-colors disabled:opacity-50 ${selectedLane.reverse ? 'bg-amber-400/20 text-amber-200 border border-amber-400/30' : 'bg-white/5 text-zinc-400 hover:bg-white/10 border border-white/5'}`}
                  title="Play this clip backwards (re-encoded as WAV for this session)"
                >
                  {reversingLaneId === selectedLane.id ? 'Reversing…' : selectedLane.reverse ? 'Reversed ✓' : 'Reverse'}
                </button>
              </div>
              <div className="space-y-2 border-t border-white/5 pt-3">
                <span className="text-[9px] font-extrabold text-zinc-500 uppercase block">Fades (seconds)</span>
                <div className="flex items-center gap-2">
                  <label className="flex-1">
                    <span className="text-[9px] text-zinc-600 block mb-0.5">Fade in</span>
                    <input type="number" min="0" max="30" step="0.1" value={selectedLane.fadeIn} onChange={(e) => updateLane(selectedLane.id, { fadeIn: Math.max(0, parseFloat(e.target.value) || 0) })} className="w-full bg-white/[0.06] backdrop-blur-md border border-white/5 rounded-lg px-2 py-1.5 text-[11px] font-mono text-zinc-200 outline-none focus:border-amber-400/40" />
                  </label>
                  <label className="flex-1">
                    <span className="text-[9px] text-zinc-600 block mb-0.5">Fade out</span>
                    <input type="number" min="0" max="30" step="0.1" value={selectedLane.fadeOut} onChange={(e) => updateLane(selectedLane.id, { fadeOut: Math.max(0, parseFloat(e.target.value) || 0) })} className="w-full bg-white/[0.06] backdrop-blur-md border border-white/5 rounded-lg px-2 py-1.5 text-[11px] font-mono text-zinc-200 outline-none focus:border-amber-400/40" />
                  </label>
                </div>
                <label className="block">
                  <span className="text-[9px] text-zinc-600 block mb-0.5">Fade curve — drag the fade handles on the clip, or pick a shape here</span>
                  <select
                    value={selectedLane.fadeCurve}
                    onChange={(e) => updateLane(selectedLane.id, { fadeCurve: e.target.value as FadeCurve })}
                    className="w-full bg-white/[0.06] backdrop-blur-md border border-white/5 rounded-lg px-2 py-1.5 text-[11px] text-zinc-200 outline-none cursor-pointer"
                  >
                    <option value="linear">Linear</option>
                    <option value="exp">Exponential (slow start)</option>
                    <option value="log">Logarithmic (fast start)</option>
                  </select>
                </label>
                <p className="text-[9px] text-zinc-600 leading-snug">Fades are real gain automation on the clip edges, and they are included when you bounce the mix.</p>
              </div>
              <div className="space-y-1 border-t border-white/5 pt-3">
                <span className="text-[9px] font-extrabold text-zinc-500 uppercase block">Honest limits</span>
                <div className="space-y-1.5 rounded-lg bg-amber-400/[0.06] border border-amber-400/20 p-2">
                  <span className="text-[9px] font-black uppercase tracking-widest text-amber-200 block">Flex time / pitch</span>
                  <button
                    onClick={() => updateLane(selectedLane.id, { flex: !selectedLane.flex })}
                    className={`w-full py-1.5 rounded-lg text-[10px] font-black uppercase border transition-colors ${selectedLane.flex ? 'bg-amber-400/20 text-amber-200 border-amber-400/40' : 'bg-white/5 text-zinc-400 border-white/10 hover:bg-white/10'}`}
                    title="Flex preview: stretch keeps pitch (browser pitch-preserving playback)"
                  >Flex preview {selectedLane.flex ? 'On — pitch held' : 'Off — tape style'}</button>
                  <button
                    onClick={() => void applyFlex(selectedLane)}
                    disabled={flexBusyId === selectedLane.id || (Math.abs(selectedLane.pitch) < 0.01 && Math.abs(selectedLane.stretch - 1) < 0.01)}
                    className="w-full py-1.5 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[10px] font-black uppercase disabled:opacity-40"
                    title="Render pitch + stretch into the clip (granular, pitch and tempo independent)"
                  >{flexBusyId === selectedLane.id ? 'Rendering Flex…' : 'Apply Flex to clip'}</button>
                  {selectedLane.flexOriginalUrl && (
                    <button onClick={() => revertFlex(selectedLane)} className="w-full py-1 rounded-lg bg-white/5 border border-white/10 text-[9px] font-black uppercase text-zinc-300">Revert Flex</button>
                  )}
                  <p className="text-[8px] text-zinc-500 leading-snug">Set Fine pitch + Timestretch above, then Apply: pitch moves without tempo, tempo moves without pitch (granular render — extreme moves warble). Flex preview holds pitch live while you audition stretch.</p>
                </div>
                <p className="text-[9px] text-zinc-600 leading-relaxed">Without Flex, pitch and timestretch use playback rate (tempo and pitch move together, tape-style). Reverse re-encodes the clip as a WAV file for this session only.</p>
              </div>
            </div>
          </div>
        )}

        {/* INSPECTOR — left-center, Region Defaults / Track, like the picture */}
        {inspectorOpen && (<div className="w-[206px] xl:w-[238px] border-r border-white/10 bg-white/[0.045] backdrop-blur-xl flex flex-col shrink-0 min-h-0 z-30">
          <div className="m-3 mb-0 shrink-0"><span className="block text-center py-1.5 text-[10px] font-black uppercase tracking-wider rounded-md bg-white/10 text-amber-300">Channel</span></div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4 custom-scrollbar">
            <>
                <div className="space-y-2 bg-black/30 backdrop-blur-xl border border-white/10 rounded-2xl p-3.5">
                  <span className="text-[10px] font-black text-zinc-300 uppercase tracking-widest block">Region Defaults: MIDI</span>
                  <label className="flex items-center justify-between text-[10px] text-zinc-400">Quantize
                    <select value={quantize} onChange={e=>{setQuantize(e.target.value); setSnapOn(e.target.value!=='Off');}} className="bg-white/[0.06] border border-white/10 rounded px-1.5 py-1 text-[10px] font-mono text-amber-200 outline-none"><option>Off</option><option>1/4</option><option>1/8</option><option>1/16</option></select>
                  </label>
                  <label className="flex items-center justify-between text-[10px] text-zinc-400">Q-Swing <span className="font-mono text-zinc-300">{qSwing} %</span></label>
                  <input type="range" min="0" max="100" value={qSwing} onChange={e=>setQSwing(parseInt(e.target.value))} className="w-full accent-[#d4af37] h-1 cursor-pointer" />
                  <p className="text-[8px] text-zinc-600 leading-snug">Quantize sets ruler snap. Q-Swing swings the Step Sequencer's off-beats for real; piano-roll notes are not swung yet. Piano-roll Quantize 1/4 edits notes for real.</p>
                  <div className="border-t border-white/5 pt-2 space-y-1.5">
                    <span className="text-[10px] font-black text-zinc-300 uppercase tracking-widest block">Track: {fxTarget?.name || '—'}</span>
                    {fxTarget?.kind === 'midi' && (() => {
                      const ml = midiLanes.find(l => l.id === fxTarget.id);
                      const current = ml?.instrument || 'grand-piano';
                      return (
                        <div className="space-y-1">
                          <label className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">Instrument
                            <select value={current} onChange={e => { const v = e.target.value as InstrumentVoice; updateMidiLane(fxTarget.id, { instrument: v }); previewInstrument(v); }}
                              className="flex-1 min-w-0 bg-white/[0.06] border border-white/10 rounded px-1.5 py-1 text-[10px] text-amber-200 outline-none" title="Synthesized instrument for this MIDI track (32 in the library)">
                              {[...new Set(INSTRUMENT_LIBRARY.map(i => i.family))].map(fam => (
                                <optgroup key={fam} label={fam}>
                                  {INSTRUMENT_LIBRARY.filter(i => i.family === fam).map(i => <option key={i.id} value={i.id}>{i.label}</option>)}
                                </optgroup>
                              ))}
                            </select>
                          </label>
                          <button onClick={() => previewInstrument(current)} className="w-full py-1 rounded-lg bg-white/5 border border-white/10 text-[9px] font-black uppercase text-zinc-300 hover:text-amber-200">▶ Preview {instrumentLabel(current)}</button>
                        </div>
                      );
                    })()}
                    <div className="flex items-center justify-between text-[10px] text-zinc-400"><span>Color</span><span className="flex gap-1">{LANE_COLORS.map(c=><button key={c} title="Set track color" onClick={()=>{if(selectedLane)updateLane(selectedLane.id,{color:c}); else if(selectedMidiLaneId)updateMidiLane(selectedMidiLaneId,{color:c});}} className="w-4 h-4 rounded" style={{background:c}} />)}</span></div>
                    <div className="flex justify-between text-[10px] text-zinc-400"><span>Icon</span><span>{selectedLane?'♪ audio':'🎹 MIDI'}</span></div>
                    <div className="flex justify-between text-[10px] text-zinc-400"><span>Default Region Type</span><span className="font-mono">{selectedLane?'Audio':'MIDI'}</span></div>
                    <div className="flex justify-between text-[10px] text-zinc-400"><span>Delay</span><span className="font-mono">0.0 ms</span></div>
                  </div>
                </div>
                {selectedLane ? (
                  <div className="space-y-3 bg-white/[0.05] backdrop-blur-xl border border-white/5 rounded-2xl p-3.5">
                    <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest block font-mono">Channel Strip — {selectedLane.name}</span>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[9px] font-extrabold text-zinc-500 uppercase"><span>Volume</span><span className="text-zinc-300 font-mono">{selectedLane.volume}%</span></div>
                      <input type="range" min="0" max="100" value={selectedLane.volume} onChange={(e) => updateLane(selectedLane.id, { volume: parseInt(e.target.value) })} className="w-full accent-[#d4af37] cursor-pointer h-1" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[9px] font-extrabold text-zinc-500 uppercase"><span>Pan</span><span className="text-zinc-300 font-mono">{selectedLane.pan > 0 ? `R${selectedLane.pan}` : selectedLane.pan < 0 ? `L${Math.abs(selectedLane.pan)}` : 'C'}</span></div>
                      <input type="range" min="-100" max="100" value={selectedLane.pan} onChange={(e) => updateLane(selectedLane.id, { pan: parseInt(e.target.value) })} className="w-full accent-[#d4af37] cursor-pointer h-1" />
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => updateLane(selectedLane.id, { solo: !selectedLane.solo })} className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase transition-colors ${selectedLane.solo ? 'bg-yellow-500 text-black' : 'bg-white/10 text-zinc-300 hover:bg-white/15'}`}>Solo</button>
                      <button onClick={() => updateLane(selectedLane.id, { muted: !selectedLane.muted })} className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase transition-colors ${selectedLane.muted ? 'bg-red-500 text-white' : 'bg-white/10 text-zinc-300 hover:bg-white/15'}`}>Mute</button>
                    </div>
                    <div className="space-y-1 pt-1">
                      <span className="text-[9px] font-extrabold text-zinc-500 uppercase block">Playback speed (all lanes)</span>
                      <div className="flex gap-1">
                        {[0.5, 1, 2].map(s => (
                          <button key={s} onClick={() => { setSpeed(s); nodesRef.current.forEach((n, id) => { const lane = lanesRef.current.find(l => l.id === id); if (lane) n.el.playbackRate = effectiveRate(lane, s); }); }} className={`flex-1 py-1 rounded-lg text-[10px] font-black transition-all ${speed === s ? 'bg-white/10 text-amber-200' : 'bg-white/[0.045] backdrop-blur-xl text-zinc-500 hover:text-zinc-300'}`}>{s}×</button>
                        ))}
                      </div>
                    </div>
                    {selectedLane.kind === 'upload' && (
                      <button onClick={() => removeLane(selectedLane.id)} className="w-full py-1.5 rounded-lg bg-white/5 hover:bg-red-500/10 border border-white/5 text-[10px] font-black uppercase text-zinc-400 hover:text-red-400 transition-colors">Remove lane</button>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-zinc-500">Select a lane to edit its channel strip.</p>
                )}

                {/* Effects Rack — real Web Audio inserts on the selected lane */}
                <div className="space-y-3 bg-white/[0.05] backdrop-blur-xl border border-white/5 rounded-2xl p-3.5">
                  <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest block">
                    🎛️ Effects Rack{fxTarget ? ` — ${fxTarget.name}` : ''}
                  </span>
                  {!fxTarget ? (
                    <p className="text-[10px] text-zinc-500 leading-relaxed">Select an audio or MIDI lane to add effects to it.</p>
                  ) : (
                    <>
                      {fxTarget.effects.length === 0 ? (
                        <p className="text-[10px] text-zinc-500 leading-relaxed">No effects on this lane yet. Add one below, or describe one in the Plugin Builder.</p>
                      ) : (
                        <div className="space-y-2">
                          {fxTarget.effects.map(plugin => (
                            <div key={plugin.id} className="bg-white/[0.045] backdrop-blur-xl border border-white/5 rounded-xl p-2.5 space-y-2">
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={plugin.enabled}
                                  onChange={() => togglePlugin(plugin.id)}
                                  className="accent-[#d4af37] cursor-pointer"
                                  title={plugin.enabled ? 'Bypass this effect' : 'Enable this effect'}
                                />
                                <span className="text-[10px] font-black uppercase tracking-wider text-white flex-1">{PLUGIN_DEFS[plugin.type].label}</span>
                                <button onClick={() => removePlugin(plugin.id)} className="text-zinc-500 hover:text-red-400 text-xs px-1" title="Remove effect">✕</button>
                              </div>
                              <p className="text-[9px] text-zinc-600 leading-snug">{PLUGIN_DEFS[plugin.type].blurb}</p>
                              {PLUGIN_DEFS[plugin.type].params.map(param => (
                                <div key={param.key} className="space-y-0.5">
                                  <div className="flex justify-between text-[9px] font-extrabold text-zinc-500 uppercase">
                                    <span>{param.label}</span>
                                    <span className="text-zinc-300 font-mono">{plugin.params[param.key]}{param.unit || ''}</span>
                                  </div>
                                  <input
                                    type="range"
                                    min={param.min}
                                    max={param.max}
                                    step={param.step}
                                    value={plugin.params[param.key]}
                                    onChange={(e) => updatePluginParam(plugin.id, param.key, parseFloat(e.target.value))}
                                    className="w-full accent-[#d4af37] cursor-pointer h-1"
                                  />
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {PLUGIN_ORDER.map(type => (
                          <button
                            key={type}
                            onClick={() => addPlugin(type)}
                            className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/5 text-[9px] font-black uppercase tracking-wider text-zinc-300 transition-colors"
                          >
                            + {PLUGIN_DEFS[type].label}
                          </button>
                        ))}
                      </div>
                      {/* Plugin Builder — preset-matching from words */}
                      <div className="pt-2 border-t border-white/5 space-y-2">
                        <label className="text-[9px] font-black uppercase tracking-wider text-zinc-500 block">Plugin Builder — describe it in words</label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={pluginPrompt}
                            onChange={(e) => setPluginPrompt(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handlePluginPrompt(); }}
                            placeholder='e.g. "warm hall reverb" or "sweeping auto-pan"'
                            className="flex-1 min-w-0 bg-white/[0.045] backdrop-blur-xl border border-white/10 rounded-lg px-2.5 py-2 text-[11px] text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-amber-400/40"
                          />
                          <button
                            onClick={handlePluginPrompt}
                            className="px-3 py-2 rounded-lg bg-gradient-to-r from-amber-200 via-[#d4af37] to-yellow-600 text-white text-[9px] font-black uppercase tracking-wider transition-all whitespace-nowrap"
                          >
                            Build
                          </button>
                        </div>
                        {pluginPromptNote && <p className="text-[9px] text-zinc-400 leading-snug">{pluginPromptNote}</p>}
                        <p className="text-[9px] text-zinc-600 leading-snug">
                          Preset-matching: your words are matched to the built-in library (chorus, auto-pan, delay, reverb). This does not generate new DSP code. For pitch/time moves use Flex in Clip Settings. Third-party WAM web plugins load in the Plugins panel (live-only). Built-in effects are live on the lane and included in Bounce Mix.
                        </p>
                      </div>
                    </>
                  )}
                </div>

                {/* Volume automation — points ride the selected track's fader */}
                <div className="space-y-2 bg-white/[0.05] backdrop-blur-xl border border-white/5 rounded-2xl p-3.5">
                  <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest block">📈 Volume Automation{fxTarget ? ` — ${fxTarget.name}` : ''}</span>
                  {!fxTarget ? <p className="text-[10px] text-zinc-500">Select a track, move the playhead, add points — Studio rides the fader between them, live and in the bounce.</p> : (() => {
                    const pts = [...((fxTarget.kind === 'audio' ? selectedLane?.automation : midiLanes.find(l => l.id === fxTarget.id)?.automation) || [])].sort((a, b) => a.t - b.t);
                    const setPts = (next: AutomationPoint[]) => { if (fxTarget.kind === 'audio') updateLane(fxTarget.id, { automation: next }); else updateMidiLane(fxTarget.id, { automation: next }); };
                    const curVol = fxTarget.kind === 'audio' ? (selectedLane?.volume ?? 80) : (midiLanes.find(l => l.id === fxTarget.id)?.volume ?? 80);
                    return (
                      <>
                        {pts.length === 0 && <p className="text-[10px] text-zinc-500 leading-snug">No points yet — the fader stays where you set it. Add a point at the playhead to start riding it.</p>}
                        {pts.map((pt, i) => (
                          <div key={`${pt.t}-${i}`} className="flex items-center gap-1.5">
                            <span className="font-mono text-[9px] text-zinc-400 w-10 shrink-0">{fmtTime(pt.t)}</span>
                            <input type="range" min="0" max="100" value={pt.v} onChange={e => setPts(pts.map((x, j) => (j === i ? { ...x, v: parseInt(e.target.value) } : x)))} className="flex-1 accent-[#d4af37] h-1 cursor-pointer" title="Automation volume at this point" />
                            <span className="font-mono text-[9px] text-amber-200 w-8 text-right">{pt.v}%</span>
                            <button onClick={() => setPts(pts.filter((_, j) => j !== i))} className="text-zinc-500 hover:text-red-300 text-[10px] px-0.5" title="Delete point">✕</button>
                          </div>
                        ))}
                        <div className="flex gap-1.5">
                          <button onClick={() => setPts([...pts.filter(x => Math.abs(x.t - currentTime) > 0.05), { t: Math.round(currentTime * 10) / 10, v: curVol }])} className="flex-1 py-1.5 rounded-lg bg-amber-400/15 border border-amber-400/30 text-amber-100 text-[9px] font-black uppercase">＋ Point @ {fmtTime(currentTime)}</button>
                          {pts.length > 0 && <button onClick={() => setPts([])} className="px-2.5 py-1.5 rounded-lg bg-white/5 text-zinc-400 hover:text-red-300 text-[9px] font-black uppercase">Clear</button>}
                        </div>
                        {pts.length > 0 && <p className="text-[9px] text-zinc-600 leading-snug">Automation overrides the fader while points exist. Dip the bed under a vocal, lift the chorus.</p>}
                      </>
                    );
                  })()}
                </div>

                <div className="space-y-2 bg-white/[0.05] backdrop-blur-xl border border-white/5 rounded-2xl p-3.5">
                  <span className="text-[10px] font-black text-[#d4af37] uppercase tracking-wider block">🎹 Copilot Signal Assist</span>
                  <button onClick={() => void handleCopilot()} disabled={isAskingCopilot || !selectedLane} className="w-full py-2 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 border border-white/5 text-[9px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 disabled:opacity-40">
                    {isAskingCopilot ? 'Scanning…' : 'Run Neural Mix Scan'}
                  </button>
                  {copilotAdvice && <p className="text-[10px] text-zinc-300 leading-relaxed italic whitespace-pre-wrap">{copilotAdvice}</p>}
                </div>

                <div className="space-y-2 bg-white/[0.05] backdrop-blur-xl border border-white/5 rounded-2xl p-3.5">
                  <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest block">Session notes</span>
                  <p className="text-[10px] text-zinc-500 leading-relaxed">BPM and time signature set the bar grid only — they do not retime audio. Speed (0.5×/1×/2×) changes real playback rate. Clip pitch/timestretch are tape-style by default; Flex preview holds pitch live and Apply Flex renders pitch/time independently (granular). MIDI lanes play a simple synth preview voice, not a sampled instrument. Lane effects (chorus, auto-pan, delay, reverb) are real Web Audio inserts — live on the lane and included in Bounce Mix. The Plugin Builder matches your words to presets from that library; it does not generate new DSP. Third-party WAM plugins (Plugins panel) are live-only; native VST/AU cannot run in a browser.</p>
                </div>
            </>
            {(
              <div className="grid grid-cols-2 gap-2">
                {[{label: fxTarget?.name || 'Inst', vol: selectedLane?.volume ?? midiLanes.find(l=>l.id===selectedMidiLaneId)?.volume ?? 0, set: (v:number)=>{ if(selectedLane) updateLane(selectedLane.id,{volume:v}); else if(selectedMidiLaneId) updateMidiLane(selectedMidiLaneId,{volume:v}); }},
                  {label: 'Stereo Out', vol: masterVolume, set: (v:number)=>setMasterVolume(v)}].map(strip => (
                  <div key={strip.label} className="rounded-md border border-white/10 bg-black/40 px-2 py-2 flex flex-col items-center gap-1">
                    <span className="text-[9px] font-bold text-zinc-300 truncate w-full text-center">{strip.label}</span>
                    <span className="text-[8px] text-zinc-500">Group</span><span className="text-[8px] font-bold text-amber-300">Read</span>
                    <div className="h-[110px] flex items-center justify-center gap-0.5 overflow-hidden"><DbScale height={110} /><LevelMeter level={levels[strip.label === 'Stereo Out' ? 'master' : (selectedLane?.id || selectedMidiLaneId || '')] || 0} height={110} /><span className="relative block w-[30px] h-[110px] shrink-0"><input type="range" min="0" max="100" value={strip.vol} onChange={e=>strip.set(parseInt(e.target.value))} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90 w-[110px] accent-[#d4af37] cursor-pointer" title={`${strip.label} fader — ${volToDb(strip.vol)}`} /></span></div>
                    <span className="text-[9px] font-mono text-amber-100">{volToDb(strip.vol)} <span className="text-zinc-500">· {strip.vol}%</span></span>
                  </div>))}
              </div>
            )}
          </div>
        </div>)}
        {/* RIGHT COLUMN — tracks over mixer, like the picture */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* CENTER: TIMELINE */}
        <div className={`${mixerOpen ? 'h-[42%] shrink-0' : 'flex-1 min-h-0'} bg-black/25 backdrop-blur-xl flex flex-col min-w-0 overflow-hidden relative border-b border-white/10`}>
          <div className="min-h-10 py-1 bg-white/[0.045] backdrop-blur-xl border-b border-white/5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 shrink-0 z-20">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-[10px] font-black text-amber-200 uppercase tracking-widest font-mono">Song Grid</span>{duration > 0 && <span className="text-[9px] font-mono text-zinc-500">{totalBars} bars · {bpm} BPM · {timeSignature}{snapOn ? " · snap: beat" : ""}</span>}
              {loadedSong && <span className="text-[10px] font-bold text-zinc-300 truncate max-w-[150px] xl:max-w-[300px]">{loadedSong.title} · {loadedSong.genre}</span>}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
              <span className="hidden lg:flex items-center gap-1 text-[9px] font-black uppercase text-zinc-500" title="Timeline horizontal zoom">
                Zoom
                <button onClick={() => setZoomPx(z => (z === 0 ? 24 : Math.max(4, Math.round(z / 1.5))))} className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">−</button>
                <input type="range" min="0" max="80" value={zoomPx} onChange={e => setZoomPx(parseInt(e.target.value))} className="w-20 accent-[#d4af37] h-1 cursor-pointer" />
                <button onClick={() => setZoomPx(z => Math.min(80, z === 0 ? 24 : Math.round(z * 1.5)))} className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">+</button>
                <button onClick={() => setZoomPx(0)} className={`px-1.5 py-0.5 rounded ${zoomPx === 0 ? 'bg-amber-400/25 text-amber-100' : 'bg-white/10 text-zinc-300'}`}>Fit</button>
              </span>
              {selectedLane && (
                <>
                  <button onClick={() => splitLaneAtPlayhead(selectedLane)} title="Split selected clip at the playhead" className="h-7 px-2 bg-white/[0.06] hover:bg-white/10 text-[10px] font-black uppercase text-zinc-200 rounded border border-white/10 flex items-center gap-1"><Scissors size={11} /> Split</button>
                  <button onClick={() => duplicateLane(selectedLane)} title="Duplicate selected clip right after itself" className="h-7 px-2 bg-white/[0.06] hover:bg-white/10 text-[10px] font-black uppercase text-zinc-200 rounded border border-white/10">Duplicate</button>
                  {selectedLane.takes && selectedLane.takes.length > 0 && (
                    <select value={selectedLane.activeTakeId || ''} onChange={e => selectTake(selectedLane, e.target.value)} title="Comp: pick which take plays on this track" className="h-7 bg-red-500/10 border border-red-400/30 rounded px-1.5 text-[10px] font-bold text-red-200 outline-none cursor-pointer">
                      {selectedLane.takes.map(t => <option key={t.id} value={t.id} className="bg-zinc-900">{t.name} · {fmtTime(t.clipStart)}</option>)}
                    </select>
                  )}
                </>
              )}
              <input ref={fileInputRef} type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) addUploadLane(f); }} />
              <input ref={midiFileInputRef} type="file" accept=".mid,.midi,audio/midi" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importMidiFile(f); }} />
              <button onClick={() => fileInputRef.current?.click()} className="h-7 px-2.5 bg-white/[0.06] backdrop-blur-md hover:bg-white/10 text-[10px] font-black uppercase tracking-wider text-zinc-300 rounded border border-white/5 flex items-center gap-1 transition-colors">
                <Upload size={11} /> + Audio track
              </button>
              <button onClick={addMidiTrack} className="h-7 px-2.5 bg-amber-400/15 hover:bg-amber-400/25 text-[10px] font-black uppercase tracking-wider text-amber-200 rounded-full border border-amber-400/30 flex items-center gap-1 transition-colors" title="New empty MIDI track — opens the piano roll">
                <Plus size={11} /> MIDI track
              </button>
              <button onClick={() => midiFileInputRef.current?.click()} title="Import a .mid file as a MIDI lane" className="h-7 px-2.5 bg-white/[0.06] backdrop-blur-md hover:bg-white/10 text-[10px] font-black uppercase tracking-wider text-zinc-300 rounded border border-white/5 flex items-center gap-1 transition-colors">
                <Music size={11} /> Import MIDI
              </button>
              {(lanes.some(l => l.hidden) || midiLanes.some(l => l.hidden)) && (
                <button
                  onClick={() => {
                    setLanes(prev => prev.map(l => (l.hidden ? { ...l, hidden: false } : l)));
                    setMidiLanes(prev => prev.map(l => (l.hidden ? { ...l, hidden: false } : l)));
                  }}
                  title="Hidden lanes keep playing — click to show them again (or Shift-Alt-H)"
                  className="h-7 px-2.5 bg-amber-400/10 hover:bg-amber-400/20 text-[10px] font-black uppercase tracking-wider text-amber-200 rounded border border-amber-400/25 flex items-center gap-1 transition-colors"
                >
                  <EyeOff size={11} /> {lanes.filter(l => l.hidden).length + midiLanes.filter(l => l.hidden).length} hidden
                </button>
              )}
              {onPlay && loadedSong?.audioUrl && (
                <button
                  onClick={() => { pauseAll(); onPlay(loadedSong.title, 'MusicGen', `https://picsum.photos/seed/${loadedSong.coverId}/200/200`, loadedSong.audioUrl); }}
                  className="h-7 px-2.5 bg-white/[0.06] backdrop-blur-md hover:bg-white/10 text-[10px] font-black uppercase tracking-wider text-zinc-300 rounded border border-white/5 flex items-center gap-1 transition-colors"
                  title="Hand this track to the bottom player bar"
                >
                  <Send size={11} /> Bottom player
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-auto custom-scrollbar flex flex-col">
          <div className="flex flex-col min-h-full" style={{ width: zoomPx > 0 ? `${Math.max(900, 292 + gridDur * zoomPx)}px` : '100%' }}>
          {/* Ruler — click to seek; cycle band + playhead overlay */}
          <div className="h-9 bg-white/[0.03] backdrop-blur-xl border-b border-white/5 flex relative shrink-0 select-none">
            <div className="w-[214px] xl:w-[292px] h-full border-r border-white/5 bg-[#121110] shrink-0 flex items-center px-3 sticky left-0 z-30">
              <span className="text-[9px] font-black text-zinc-500 uppercase tracking-widest font-mono">Tracks · bars</span>
            </div>
            <div className="flex-1 h-full relative cursor-pointer" onClick={seekFromRuler}>
              <div className="absolute inset-0" style={gridBg} />
              {Array.from({ length: Math.floor((totalBars - 1) / barStep) + 1 }).map((_, i) => { const bar = i * barStep; return (
                <div key={bar} className="absolute top-0 bottom-0 flex flex-col justify-center pl-1" style={{ left: `${(bar * barDur / gridDur) * 100}%` }}>
                  <span className="text-[9px] font-mono text-amber-200/90 font-black">{bar + 1}</span>
                  <span className="text-[7px] font-mono text-zinc-600">{fmtTime(bar * barDur)}</span>
                </div> ); })}
              {loopBand && (
                <div className="absolute top-0 bottom-0 bg-amber-400/15 border-x border-amber-400/40 pointer-events-none" style={{ left: `${loopBand.left}%`, width: `${loopBand.width}%` }}>
                  <span className="absolute top-0.5 left-1 text-[7px] font-black text-amber-300 uppercase tracking-widest">Loop</span>
                </div>
              )}
              <div className="absolute top-0 bottom-0 w-[1.5px] bg-red-500 z-20 pointer-events-none shadow-[0_0_12px_rgba(239,68,68,0.7)]" style={{ left: `${playheadPctReal}%` }}>
                <div className="w-2.5 h-2.5 bg-red-500 rounded-full -ml-[4.5px] -mt-0.5 border border-white/20 shadow-md"></div>
              </div>
            </div>
          </div>

          {/* Chord track + markers strip */}
          <div className="h-9 bg-amber-400/[0.04] border-b border-white/5 flex relative shrink-0 select-none">
            <button onClick={() => setPanel('arrange')} className="w-[214px] xl:w-[292px] h-full border-r border-white/5 bg-[#121110] shrink-0 flex items-center px-3 sticky left-0 z-30 text-left" title="Open Arrange — chord track, markers, sections">
              <span className="text-[9px] font-black text-amber-200/80 uppercase tracking-widest font-mono">Chords · Markers</span>
            </button>
            <div className="flex-1 h-full relative">
              {chords.length === 0 && markers.length === 0 && (
                <button onClick={() => setPanel('arrange')} className="text-[9px] text-zinc-500 hover:text-amber-200 px-3 h-full">Add a chord track + markers in Arrange — session players follow the chords. (M drops a marker)</button>
              )}
              {[...chords].sort((a, b) => a.bar - b.bar).map((ch, i, arr) => {
                const nextBar = arr[i + 1]?.bar ?? Math.max(ch.bar + 1, totalBars);
                const left = (ch.bar * barDur / gridDur) * 100;
                const width = Math.max(1.5, ((nextBar - ch.bar) * barDur / gridDur) * 100);
                const active = chordAtBar(chords, Math.floor(currentTime / barDur))?.id === ch.id;
                return (
                  <button key={ch.id} onClick={() => seekAll(ch.bar * barDur)} title={`Bar ${ch.bar + 1}: ${ch.name}${parseChord(ch.name) ? '' : ' (unrecognized chord — players skip it)'}`}
                    className={`absolute top-0 h-[22px] border-r border-amber-400/20 px-1.5 text-left truncate ${active ? 'bg-amber-400/25 text-amber-100' : 'bg-amber-400/[0.07] text-amber-200/80 hover:bg-amber-400/15'}`}
                    style={{ left: `${left}%`, width: `${width}%` }}>
                    <span className="text-[9px] font-black truncate block">{ch.name}</span>
                  </button>
                );
              })}
              {markers.map(mk => (
                <button key={mk.id} onClick={() => seekAll(mk.time)} title={`${mk.label} — ${fmtTime(mk.time)}`}
                  className="absolute bottom-0 h-[14px] flex items-center gap-0.5 text-[8px] font-bold text-red-300 hover:text-red-100"
                  style={{ left: `${Math.min(98, (mk.time / gridDur) * 100)}%` }}>
                  <span className="text-red-400">▼</span><span className="truncate max-w-[70px]">{mk.label}</span>
                </button>
              ))}
              {arrSections.map(sec => (
                <button key={sec.id} onClick={() => jumpToSection(sec)} title={`${sec.label} — bars ${sec.startBar + 1}–${sec.startBar + sec.bars} (click: jump + loop)`}
                  className="absolute top-0 h-[22px] border border-dashed border-white/25 rounded-sm px-1 text-[8px] font-black uppercase text-zinc-300 bg-white/[0.04] hover:bg-white/10 truncate"
                  style={{ left: `${(sec.startBar * barDur / gridDur) * 100}%`, width: `${Math.max(2, (sec.bars * barDur / gridDur) * 100)}%`, marginTop: 0, opacity: chords.length ? 0.55 : 1 }}>
                  {sec.label}
                </button>
              ))}
            </div>
          </div>

          {/* Section strip — Suno-style structure overlaid on the timeline */}
          <div className="h-9 bg-white/[0.03] border-b border-white/5 flex relative shrink-0 select-none">
            <div className="w-[214px] xl:w-[292px] h-full border-r border-white/5 bg-[#121110] shrink-0 flex items-center px-3 sticky left-0 z-30">
              <span className="text-[9px] font-black text-zinc-500 uppercase tracking-widest font-mono">Sections</span>
            </div>
            <div className="flex-1 h-full relative flex">
              {duration > 0 && sections.map(sec => (
                <button
                  key={sec.id}
                  onClick={() => seekAll(sec.start)}
                  title={`Seek to ${sec.label} (${fmtTime(sec.start)}) — timing approximate`}
                  className={`h-full border-r border-white/5 px-2 text-left truncate transition-colors ${activeSection?.id === sec.id ? 'bg-amber-400/20 text-amber-200' : 'text-zinc-400 hover:bg-white/5'}`}
                  style={{ width: `${Math.max(2, ((sec.end - sec.start) / gridDur) * 100)}%` }}
                >
                  <span className="text-[9px] font-black uppercase tracking-wide truncate block">{sec.label}</span>
                </button>
              ))}
              {duration === 0 && <span className="text-[9px] text-zinc-600 px-3 self-center">Load a song to see its sections — or arm a track and record.</span>}
            </div>
          </div>

          {/* Lanes */}
          <div className="flex-1 relative">
            {lanes.length === 0 && midiLanes.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center text-center gap-2 p-4" style={gridBg}>
                <Music size={28} className="text-zinc-700" />
                <p className="text-xs font-bold uppercase tracking-widest text-zinc-500">Studio empty</p>
                <p className="text-[11px] text-zinc-600 max-w-sm leading-relaxed">Press ● to record a vocal take, add an Inst track, load a song from the Browser, or upload audio — every lane plays in sync through one mix bus.</p>
              </div>
            )}
            {lanes.filter(l => !l.hidden).map((lane, laneIdx) => {
              const isSelected = selectedLaneId === lane.id;
              const lanePeaks = peaks[lane.id] || seededPeaks(lane.id, 96);
              const laneDur = laneDurations[lane.id] || duration || 30;
              const fadeInPct = lane.fadeIn > 0 ? Math.min(50, (lane.fadeIn / Math.max(0.1, clipLenOf(lane) || laneDur)) * 100) : 0;
              const fadeOutPct = lane.fadeOut > 0 ? Math.min(50, (lane.fadeOut / Math.max(0.1, clipLenOf(lane) || laneDur)) * 100) : 0;
              return (
                <div
                  key={lane.id}
                  onClick={() => { setSelectedLaneId(lane.id); setSelectedMidiLaneId(null); }}
                  onDoubleClick={() => { setSelectedLaneId(lane.id); setClipPanelOpen(true); }}
                  onContextMenu={(e) => { e.preventDefault(); setSelectedLaneId(lane.id); setRenamingLaneId(lane.id); setRenameText(lane.name); }}
                  className={`h-[68px] border-b border-white/5 flex cursor-pointer transition-colors ${isSelected ? 'bg-white/[0.035]' : 'hover:bg-white/[0.015]'}`}
                  title="Double-click for Clip Settings · Right-click to rename"
                >
                  <div className={`w-[214px] xl:w-[292px] h-full border-r border-white/5 flex shrink-0 select-none sticky left-0 z-30 ${isSelected ? 'bg-[#1c1a14]' : 'bg-[#121110]'}`}>
                    <div className="w-[18px] shrink-0 flex items-start justify-center pt-2 text-[10px] font-bold text-black" style={{ background: lane.color }}>{laneIdx + 1}</div>
                    <div className="flex-1 min-w-0 flex flex-col justify-center px-2.5 gap-1">
                    <div className="flex items-center justify-between gap-1">
                      {renamingLaneId === lane.id ? (
                        <input
                          autoFocus
                          type="text"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename();
                            if (e.key === 'Escape') setRenamingLaneId(null);
                          }}
                          className="w-full bg-white/[0.045] backdrop-blur-xl border border-amber-400/40 rounded px-1.5 py-0.5 text-[10px] font-bold text-zinc-100 outline-none"
                        />
                      ) : (
                        <span className="flex items-center gap-1.5 min-w-0"><span className="w-5 h-5 rounded shrink-0 flex items-center justify-center text-[11px] text-black" style={{ background: lane.color }}>♪</span><span className="text-[12px] font-bold truncate text-zinc-100">{lane.name}</span></span>
                      )}
                      {lane.kind === 'upload' && (
                        <button
                          onClick={(e) => { e.stopPropagation(); removeLane(lane.id); }}
                          className="text-zinc-500 hover:text-red-400 transition-colors shrink-0"
                          title="Remove lane"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); updateLane(lane.id, { muted: !lane.muted }); }}
                        className={`w-6 h-5 rounded text-[8px] font-black transition-colors ${lane.muted ? 'bg-red-500 text-white' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}
                      >
                        M
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); updateLane(lane.id, { solo: !lane.solo }); }}
                        className={`w-6 h-5 rounded text-[8px] font-black transition-colors ${lane.solo ? 'bg-yellow-500 text-black' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}
                      >
                        S
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); setLanes(prev => prev.map(l => ({ ...l, armed: l.id === lane.id ? !l.armed : false }))); }} title="Record-arm this track for mic takes (● in transport records)" className={`w-6 h-5 rounded text-[8px] font-black shrink-0 transition-colors ${lane.armed ? 'bg-red-500 text-white animate-pulse' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}>R</button>
                      <button onClick={(e) => { e.stopPropagation(); setMicMonitorOn(!micMonitorOn); showToast(!micMonitorOn ? 'Input monitoring on for the next recording — use headphones to avoid feedback.' : 'Input monitoring off.'); }} title="Input monitoring while recording (headphones recommended)" className={`w-6 h-5 rounded text-[8px] font-black shrink-0 transition-colors ${micMonitorOn && lane.armed ? 'bg-amber-400 text-black' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}>I</button>
                      <input
                        type="range" min="0" max="100" value={lane.volume}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => updateLane(lane.id, { volume: parseInt(e.target.value) })}
                        className="flex-1 accent-[#d4af37] h-1 cursor-pointer"
                      />
                      <span className="text-[8px] font-mono text-zinc-500 w-7 text-right">{lane.volume}%</span>
                    </div>
                    </div>
                  </div>
                  <div className="flex-1 relative bg-black/25 overflow-hidden h-full" style={gridBg} data-lane-wave onClick={seekFromRuler}>
                    {(() => {
                      const cStart = clipStartOf(lane);
                      const cLen = Math.max(0.1, clipLenOf(lane) || laneDur);
                      const srcDur = laneDurations[lane.id] || laneDur || 1;
                      const trimL = trimStartOf(lane) / srcDur;
                      const trimR = Math.min(1, trimEndOf(lane) / srcDur || 1);
                      const visPeaks = lanePeaks.slice(Math.floor(trimL * lanePeaks.length), Math.max(Math.floor(trimL * lanePeaks.length) + 1, Math.ceil(trimR * lanePeaks.length)));
                      return (
                    <div
                      className={`absolute top-1 bottom-1 rounded-md border ${isSelected ? 'border-amber-300/70' : 'border-white/15'} bg-black/35 overflow-hidden cursor-grab active:cursor-grabbing`}
                      style={{ left: `${(cStart / gridDur) * 100}%`, width: `${Math.max(1.2, (cLen / gridDur) * 100)}%` }}
                      onPointerDown={startClipDrag(lane, 'move')}
                      title={`${lane.name} — drag to move · edge handles trim · Split button cuts at playhead`}
                    >
                      <span className="absolute top-0.5 left-1.5 z-10 text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-black/50 border border-white/10 backdrop-blur-md pointer-events-none" style={{ color: lane.color }}>{lane.name}{lane.takes && lane.takes.length > 1 ? ` · ${lane.takes.find(t => t.id === lane.activeTakeId)?.name || ''}` : ''}</span>
                      <div className="absolute inset-0 flex items-center px-1 gap-[1.5px] pointer-events-none">
                        {visPeaks.map((pk, i) => {
                          const tAt = cStart + (i / Math.max(1, visPeaks.length)) * cLen;
                          const played = currentTime >= tAt;
                          return <div key={i} className="flex-1 rounded-sm" style={{ height: `${Math.max(8, pk * 46)}px`, backgroundColor: played ? lane.color : `${lane.color}55`, opacity: lane.muted ? 0.25 : 1 }} />;
                        })}
                      </div>
                      {fadeInPct > 0 && <div className="absolute top-0 bottom-0 left-0 bg-white/[0.06] border-r border-amber-300/50 pointer-events-none" style={{ width: `${fadeInPct}%` }} />}
                      {fadeOutPct > 0 && <div className="absolute top-0 bottom-0 right-0 bg-white/[0.06] border-l border-amber-300/50 pointer-events-none" style={{ width: `${fadeOutPct}%` }} />}
                      <div onPointerDown={startClipDrag(lane, 'trim-l')} title="Trim clip start" className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize z-20 bg-gradient-to-r from-amber-300/50 to-transparent hover:from-amber-300/80" />
                      <div onPointerDown={startClipDrag(lane, 'trim-r')} title="Trim clip end" className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize z-20 bg-gradient-to-l from-amber-300/50 to-transparent hover:from-amber-300/80" />
                    </div>
                      );
                    })()}
                    <div className="absolute top-0 bottom-0 w-[1.5px] bg-red-500/80 pointer-events-none z-10" style={{ left: `${playheadPctReal}%` }}></div>
                  </div>
                </div>
              );
            })}
            {/* MIDI LANES */}
            {midiLanes.filter(l => !l.hidden).map((lane, midiIdx) => {
              const isSelected = selectedMidiLaneId === lane.id;
              const pitches = lane.notes.map(n => n.pitch);
              const low = pitches.length > 0 ? Math.min(...pitches) - 1 : 48;
              const high = pitches.length > 0 ? Math.max(...pitches) + 1 : 71;
              const laneLen = gridDur;
              return (
                <div
                  key={lane.id}
                  onClick={() => { setSelectedMidiLaneId(lane.id); setSelectedLaneId(null); }}
                  onDoubleClick={() => setEditingMidiLaneId(lane.id)}
                  className={`h-[68px] border-b border-white/5 flex cursor-pointer transition-colors ${isSelected ? 'bg-white/[0.035]' : 'hover:bg-white/[0.015]'}`}
                  title="MIDI lane — double-click to open the piano roll"
                >
                  <div className={`w-[214px] xl:w-[292px] h-full border-r border-white/5 flex shrink-0 select-none sticky left-0 z-30 ${isSelected ? 'bg-[#1c1a14]' : 'bg-[#121110]'}`}>
                    <div className="w-[18px] shrink-0 flex items-start justify-center pt-2 text-[10px] font-bold text-black" style={{ background: lane.color }}>{lanes.filter(l => !l.hidden).length + midiIdx + 1}</div>
                    <div className="flex-1 min-w-0 flex flex-col justify-center px-2.5 gap-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 min-w-0"><span className="w-5 h-5 rounded shrink-0 flex items-center justify-center text-[11px] text-black" style={{ background: lane.color }}>♪</span><span className="text-[12px] font-bold truncate text-zinc-100">{lane.name}</span></span>
                      <button
                        onClick={(e) => { e.stopPropagation(); removeMidiLane(lane.id); }}
                        className="text-zinc-500 hover:text-red-400 transition-colors shrink-0"
                        title="Remove MIDI lane"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); updateMidiLane(lane.id, { muted: !lane.muted }); }}
                        className={`w-6 h-5 rounded text-[8px] font-black transition-colors ${lane.muted ? 'bg-red-500 text-white' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}
                      >
                        M
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); updateMidiLane(lane.id, { solo: !lane.solo }); }}
                        className={`w-6 h-5 rounded text-[8px] font-black transition-colors ${lane.solo ? 'bg-yellow-500 text-black' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}
                      >
                        S
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); setMidiLanes(prev => prev.map(l => ({ ...l, armed: l.id === lane.id ? !l.armed : false }))); if (!typingOn) setTypingOn(true); }} title="Record-arm: typing keys / MIDI controller notes are captured into this track while transport plays" className={`w-6 h-5 rounded text-[8px] font-black shrink-0 transition-colors ${lane.armed ? 'bg-red-500 text-white animate-pulse' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}>R</button>
                      <button onClick={(e) => { e.stopPropagation(); setTypingOn(true); }} title="Input: musical typing + Web MIDI controller (connect below)" className={`w-6 h-5 rounded text-[8px] font-black shrink-0 transition-colors ${typingOn ? 'bg-amber-400 text-black' : 'bg-white/10 hover:bg-zinc-700 text-zinc-400'}`}>I</button>
                      <input
                        type="range" min="0" max="100" value={lane.volume}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => updateMidiLane(lane.id, { volume: parseInt(e.target.value) })}
                        className="flex-1 accent-[#d4af37] h-1 cursor-pointer"
                      />
                      <span className="text-[8px] font-mono text-zinc-500 w-7 text-right">{lane.volume}%</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); setEditingMidiLaneId(editingMidiLaneId === lane.id ? null : lane.id); }}
                        className="flex-1 py-0.5 rounded text-[8px] font-black uppercase bg-white/10 hover:bg-white/15 text-zinc-300 transition-colors"
                      >
                        Piano roll
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); exportMidiLane(lane); }}
                        className="flex-1 py-0.5 rounded text-[8px] font-black uppercase bg-white/10 hover:bg-white/15 text-zinc-300 transition-colors flex items-center justify-center gap-0.5"
                        title="Download this lane as a .mid file"
                      >
                        <FileDown size={9} /> .mid
                      </button>
                    </div>
                    </div>
                  </div>
                  <div className="flex-1 relative bg-black/25 overflow-hidden h-full" style={gridBg} onClick={() => setEditingMidiLaneId(lane.id)}>
                    <span className="absolute top-1 left-2 z-10 text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-black/50 border border-white/10 backdrop-blur-md" style={{ color: lane.color }}>{lane.name} · MIDI clip · {lane.notes.length} notes</span>
                    {lane.notes.map(note => (
                      <div
                        key={note.id}
                        className="absolute rounded-[2px]"
                        style={{
                          left: `${(note.start / laneLen) * 100}%`,
                          width: `${Math.max(0.6, ((note.end - note.start) / laneLen) * 100)}%`,
                          top: `${((high - note.pitch) / (high - low + 1)) * 100}%`,
                          height: `${100 / (high - low + 1)}%`,
                          backgroundColor: lane.color,
                          opacity: lane.muted ? 0.25 : 0.9,
                        }}
                        title={`${midiName(note.pitch)} · ${note.start.toFixed(2)}s`}
                      />
                    ))}
                    <div className="absolute top-0 bottom-0 w-[1.5px] bg-red-500/80 pointer-events-none" style={{ left: `${playheadPctReal}%` }}></div>
                    {lane.notes.length === 0 && <span className="absolute inset-0 flex items-center justify-center text-[9px] text-zinc-600">No notes — open the piano roll to add some.</span>}
                  </div>
                </div>
              );
            })}
            {lanes.length > 0 && lanes.every(l => l.hidden) && midiLanes.every(l => l.hidden) && (
              <div className="px-4 py-4 text-center">
                <p className="text-[11px] text-zinc-500">All lanes are hidden — they keep playing in the mix. Press <span className="font-mono text-zinc-300">Shift-Alt-H</span> to show them again.</p>
              </div>
            )}
            {/* MIDI CONTROLLER */}
            <div className="px-4 py-3 border-t border-white/5 flex flex-wrap items-center gap-2">
              <span className="text-[9px] font-black text-zinc-500 uppercase tracking-widest">MIDI controller</span>
              {midiStatus === 'on' ? (
                <span className="text-[10px] text-emerald-400 font-bold">Connected: {midiInputs.join(', ')}</span>
              ) : midiStatus === 'connecting' ? (
                <span className="text-[10px] text-zinc-400">Connecting…</span>
              ) : midiStatus === 'unsupported' ? (
                <span className="text-[10px] text-zinc-500">Web MIDI is not supported in this browser.</span>
              ) : (
                <button
                  onClick={() => void connectMidiController()}
                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/5 text-[9px] font-black uppercase text-zinc-300 transition-colors"
                >
                  Connect controller
                </button>
              )}
              <span className="text-[9px] text-zinc-600 leading-snug">Plays the synth preview voice live — arm an Inst track (R), press play/●, and controller + typing notes record into the piano roll.</span>
            </div>
            <p className="text-[9px] text-zinc-600 px-4 py-3 leading-relaxed">
              Waveforms show real decoded peaks when the file can be read; otherwise a placeholder pattern is drawn. Section timings are proportional to the lyrics and approximate — the audio itself is the truth. MIDI lanes use a simple synth preview voice, not a sampled instrument.
            </p>
          </div>

          </div>
          </div>
          {/* PIANO ROLL — edits the selected MIDI lane */}
          {editingMidiLaneId && (() => {
            const lane = midiLanes.find(l => l.id === editingMidiLaneId);
            if (!lane) return null;
            const laneMaxEnd = Math.max(0, ...lane.notes.map(n => n.end));
            const prDuration = Math.max(duration || 0, laneMaxEnd, 8);
            return (
              <div className="border-t border-white/10 bg-white/[0.045] backdrop-blur-xl shrink-0 max-h-[46%] overflow-y-auto custom-scrollbar">
                <div className="flex items-center justify-between px-3 py-2 border-b border-white/5 sticky top-0 bg-white/[0.045] backdrop-blur-xl z-10">
                  <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                    Piano roll — <span style={{ color: lane.color }}>{lane.name}</span>
                    <span className="normal-case font-bold text-zinc-600 ml-2">MIDI edits are session-only (export .mid to keep them)</span>
                  </span>
                  <button onClick={() => setEditingMidiLaneId(null)} className="text-zinc-500 hover:text-white transition-colors" title="Close piano roll">
                    <X size={13} />
                  </button>
                </div>
                <PianoRoll
                  notes={lane.notes}
                  onChange={(notes) => updateMidiLane(lane.id, { notes })}
                  duration={prDuration}
                  color={lane.color}
                  onPreviewNote={previewMidiNote}
                  bpm={bpm}
                  beatsPerBar={beatsPerBar}
                  playheadTime={currentTime}
                />
              </div>
            );
          })()}

          {/* MUSICAL TYPING STRIP */}
          {typingOn && (
            <div className="border-t border-white/10 bg-white/[0.045] backdrop-blur-xl shrink-0 px-3 py-2 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[9px] font-black text-zinc-500 uppercase tracking-widest">Musical typing</span>
                <span className="text-[9px] font-mono text-zinc-400">Octave {typingOctave >= 0 ? '+' : ''}{typingOctave} (Z / X to shift) · base {midiName(60 + typingOctave * 12)}</span>
                <button
                  onClick={() => setArpOn(!arpOn)}
                  className={`px-2 py-0.5 rounded text-[9px] font-black uppercase transition-colors ${arpOn ? 'bg-amber-400/20 text-amber-200 border border-amber-400/30' : 'bg-white/5 text-zinc-400 border border-white/5'}`}
                >
                  Arpeggiator {arpOn ? 'On' : 'Off'}
                </button>
                <button
                  onClick={() => setChordOn(!chordOn)}
                  className={`px-2 py-0.5 rounded text-[9px] font-black uppercase transition-colors ${chordOn ? 'bg-amber-400/20 text-amber-200 border border-amber-400/30' : 'bg-white/5 text-zinc-400 border border-white/5'}`}
                >
                  Chord mode {chordOn ? 'On' : 'Off'}
                </button>
                <span className="text-[9px] text-zinc-600">Hold keys to play — the typing keyboard is a simple synth preview voice, not a sampled instrument.</span>
              </div>
              <div className="flex gap-1 overflow-x-auto custom-scrollbar">
                {TYPING_KEYS.map(k => {
                  const offset = TYPING_MAP[k];
                  const midi = 60 + typingOctave * 12 + offset;
                  const isBlack = [1, 3, 6, 8, 10, 13].includes(offset % 12);
                  const isHeld = heldKeys.includes(k);
                  return (
                    <button
                      key={k}
                      onPointerDown={() => { if (arpOn) { arpHeldRef.current.set(k, midi); startArpTimer(); } else { playTypingNote(k, midi); captureNoteOn(`type-${k}`, midi, 90); } setHeldKeys(prev => (prev.includes(k) ? prev : [...prev, k])); }}
                      onPointerUp={() => {
                        if (arpOn) { arpHeldRef.current.delete(k); } else {
                          const stops = typingVoicesRef.current.get(k);
                          stops?.forEach(s => { try { s(); } catch { /* noop */ } });
                          typingVoicesRef.current.delete(k);
                          captureNoteOff(`type-${k}`);
                        }
                        setHeldKeys(prev => prev.filter(x => x !== k));
                      }}
                      onPointerLeave={() => {
                        if (arpOn) { arpHeldRef.current.delete(k); } else {
                          const stops = typingVoicesRef.current.get(k);
                          stops?.forEach(s => { try { s(); } catch { /* noop */ } });
                          typingVoicesRef.current.delete(k);
                          captureNoteOff(`type-${k}`);
                        }
                        setHeldKeys(prev => prev.filter(x => x !== k));
                      }}
                      className={`shrink-0 w-9 h-12 rounded-b-md border flex flex-col items-center justify-end pb-1 transition-colors ${isHeld ? 'bg-amber-400 border-amber-300' : isBlack ? 'bg-[#222226] border-black/40 text-zinc-400' : 'bg-[#e8e8e8] border-black/20 text-zinc-700'}`}
                      title={`${midiName(midi)} — press "${k.toUpperCase()}"`}
                    >
                      <span className="text-[9px] font-black font-mono">{k.toUpperCase()}</span>
                      <span className="text-[7px] font-mono opacity-70">{midiName(midi)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

      {/* MIXER — real faders/pan/mute/solo for every track + master */}
      {(
        <div className={`${mixerOpen ? 'flex-1 min-h-0' : 'shrink-0'} border-t border-white/10 bg-black/35 backdrop-blur-2xl px-3 py-2 z-40 flex flex-col overflow-hidden`}>
          <button onClick={toggleMixer} aria-expanded={mixerOpen} title={mixerOpen?'Collapse mixer':'Expand mixer'} className="w-full flex flex-wrap items-center gap-x-2 gap-y-1 mb-1.5 text-left">
            <span className="text-amber-300 text-[10px]">{mixerOpen?'▾':'▸'}</span>
            <span className="text-[11px] font-bold text-zinc-200 whitespace-nowrap">Edit ▾&nbsp;&nbsp;Options ▾&nbsp;&nbsp;View ▾</span><span className="text-[10px] text-zinc-500 hidden xl:inline">Sends on Faders: Off</span><span className="hidden md:flex rounded bg-black/50 border border-white/10 p-0.5 text-[10px]"><span className="px-2 py-0.5 text-zinc-400">Single</span><span className="px-2 py-0.5 rounded bg-gradient-to-r from-amber-200 to-[#d4af37] text-black font-bold">Tracks</span><span className="px-2 py-0.5 text-zinc-400">All</span></span><span className="text-[9px] font-black uppercase tracking-[0.25em] text-amber-200">Mixer</span>
            <span className="text-[9px] text-zinc-500">{mixerOpen?'Faders, pan, mute, solo & live analyser level meters are on the mix bus.':`${lanes.length+midiLanes.length} tracks + Stereo Out / Master — tap to expand`}</span>
            <span className="ml-auto text-[9px] font-black uppercase text-zinc-400">{mixerOpen?'Collapse':'Expand'}</span>
          </button>
          {mixerOpen && (<>
          <div className="flex gap-1.5 overflow-x-auto overflow-y-auto custom-scrollbar pb-1 flex-1 min-h-0 items-stretch">
            <div className="w-[76px] shrink-0 flex flex-col justify-between py-2 text-right text-[9px] text-zinc-500"><span>Setting</span><span>EQ</span><span>MIDI FX</span><span>Input</span><span>Audio FX</span><span>Sends</span><span>Output</span><span>Group</span><span>Automation</span><span>Track Icon</span><span>Pan</span><span>dB</span><span className="flex-1" /><span>Mute / Solo</span><span>Name</span></div>
            {lanes.map(lane => (
              <div key={lane.id} onClick={() => { setSelectedLaneId(lane.id); setSelectedMidiLaneId(null); }} className={`w-[104px] shrink-0 rounded-md border backdrop-blur-xl px-1.5 py-2 flex flex-col items-center gap-1 cursor-pointer ${selectedLaneId === lane.id ? 'border-amber-400/50 bg-amber-400/10' : 'border-white/10 bg-white/[0.04]'}`}>
                <span className="w-full h-4 rounded-sm bg-white/[0.07]" /><span className="w-full text-center text-[8px] font-bold rounded-sm bg-amber-400/25 text-amber-100 py-0.5">Audio In</span><span className="w-full h-4 rounded-sm bg-white/[0.05]" />
                <span className="text-[10px] font-bold truncate w-full text-center" style={{ color: lane.color }}>{lane.name}</span>
                <span className="text-[8px] text-zinc-400">Stereo Out</span><span className="text-[8px] font-bold text-amber-300">Read</span><span className="w-5 h-5 rounded flex items-center justify-center text-[11px] text-black" style={{ background: lane.color }}>♪</span><div className="flex-1 min-h-[84px] flex items-center justify-center gap-0.5"><DbScale height="clamp(84px,16vh,150px)" /><LevelMeter level={levels[lane.id] || 0} height="clamp(84px,16vh,150px)" /><span className="relative block w-[30px] shrink-0" style={{ height: 'clamp(84px,16vh,150px)' }}><input type="range" min="0" max="100" value={lane.volume} onClick={e => e.stopPropagation()} onChange={e => updateLane(lane.id, { volume: parseInt(e.target.value) })} style={{ width: 'clamp(84px,16vh,150px)' }} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90 accent-[#d4af37] cursor-pointer" title={`${lane.name} fader — ${volToDb(lane.volume)}`} /></span></div>
                <span className="text-[9px] font-mono text-amber-100">{volToDb(lane.volume)} <span className="text-zinc-500">· {lane.volume}%</span></span>
                <input type="range" min="-100" max="100" value={lane.pan} onClick={e => e.stopPropagation()} onChange={e => updateLane(lane.id, { pan: parseInt(e.target.value) })} className="w-full accent-[#d4af37] cursor-pointer h-1" title="Pan" />
                <span className="text-[8px] font-mono text-zinc-500">{lane.pan > 0 ? `R${lane.pan}` : lane.pan < 0 ? `L${Math.abs(lane.pan)}` : 'C'}</span>
                <div className="flex gap-1 w-full">
                  <button onClick={e => { e.stopPropagation(); updateLane(lane.id, { solo: !lane.solo }); }} className={`flex-1 py-0.5 rounded-full text-[8px] font-black ${lane.solo ? 'bg-amber-300 text-black' : 'bg-white/10 text-zinc-400'}`}>S</button>
                  <button onClick={e => { e.stopPropagation(); updateLane(lane.id, { muted: !lane.muted }); }} className={`flex-1 py-0.5 rounded-full text-[8px] font-black ${lane.muted ? 'bg-red-500 text-white' : 'bg-white/10 text-zinc-400'}`}>M</button>
                </div>
              </div>
            ))}
            {midiLanes.map(lane => (
              <div key={lane.id} onClick={() => { setSelectedMidiLaneId(lane.id); setSelectedLaneId(null); }} onDoubleClick={() => setEditingMidiLaneId(lane.id)} className={`w-[104px] shrink-0 rounded-md border backdrop-blur-xl px-1.5 py-2 flex flex-col items-center gap-1 cursor-pointer ${selectedMidiLaneId === lane.id ? 'border-amber-400/50 bg-amber-400/10' : 'border-white/10 bg-white/[0.04]'}`} title="Double-click to open piano roll">
                <span className="w-full h-4 rounded-sm bg-white/[0.07]" /><span className="w-full text-center text-[8px] font-bold rounded-sm bg-amber-400/25 text-amber-100 py-0.5">SwCafe Inst</span><span className="w-full h-4 rounded-sm bg-white/[0.05]" />
                <span className="text-[10px] font-bold truncate w-full text-center" style={{ color: lane.color }}>{lane.name}</span>
                <span className="text-[8px] text-zinc-400">Stereo Out</span><span className="text-[8px] font-bold text-amber-300">Read</span><span className="w-5 h-5 rounded flex items-center justify-center text-[11px] text-black" style={{ background: lane.color }}>♪</span><div className="flex-1 min-h-[84px] flex items-center justify-center gap-0.5"><DbScale height="clamp(84px,16vh,150px)" /><LevelMeter level={levels[lane.id] || 0} height="clamp(84px,16vh,150px)" /><span className="relative block w-[30px] shrink-0" style={{ height: 'clamp(84px,16vh,150px)' }}><input type="range" min="0" max="100" value={lane.volume} onClick={e => e.stopPropagation()} onChange={e => updateMidiLane(lane.id, { volume: parseInt(e.target.value) })} style={{ width: 'clamp(84px,16vh,150px)' }} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90 accent-[#d4af37] cursor-pointer" title={`${lane.name} fader — ${volToDb(lane.volume)}`} /></span></div>
                <span className="text-[9px] font-mono text-amber-100">{volToDb(lane.volume)} <span className="text-zinc-500">· {lane.volume}%</span></span>
                <input type="range" min="-100" max="100" value={lane.pan} onClick={e => e.stopPropagation()} onChange={e => updateMidiLane(lane.id, { pan: parseInt(e.target.value) })} className="w-full accent-[#d4af37] cursor-pointer h-1" title="Pan" />
                <span className="text-[8px] font-mono text-zinc-500">{lane.pan > 0 ? `R${lane.pan}` : lane.pan < 0 ? `L${Math.abs(lane.pan)}` : 'C'}</span>
                <div className="flex gap-1 w-full">
                  <button onClick={e => { e.stopPropagation(); updateMidiLane(lane.id, { solo: !lane.solo }); }} className={`flex-1 py-0.5 rounded-full text-[8px] font-black ${lane.solo ? 'bg-amber-300 text-black' : 'bg-white/10 text-zinc-400'}`}>S</button>
                  <button onClick={e => { e.stopPropagation(); updateMidiLane(lane.id, { muted: !lane.muted }); }} className={`flex-1 py-0.5 rounded-full text-[8px] font-black ${lane.muted ? 'bg-red-500 text-white' : 'bg-white/10 text-zinc-400'}`}>M</button>
                </div>
              </div>
            ))}
            <div className="w-[104px] shrink-0 rounded-md border border-amber-400/40 bg-amber-400/[0.08] backdrop-blur-xl px-1.5 py-2 flex flex-col items-center gap-1">
              <span className="text-[8px] font-black uppercase tracking-wider text-amber-200">Master</span>
              <span className="text-[10px] font-bold text-amber-100">Stereo Out</span>
              <div className="flex-1 min-h-[84px] flex items-center justify-center gap-0.5"><DbScale height="clamp(84px,16vh,150px)" /><LevelMeter level={levels.master || 0} height="clamp(84px,16vh,150px)" /><span className="relative block w-[30px] shrink-0" style={{ height: 'clamp(84px,16vh,150px)' }}><input type="range" min="0" max="100" value={masterVolume} onChange={e => setMasterVolume(parseInt(e.target.value))} style={{ width: 'clamp(84px,16vh,150px)' }} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90 accent-[#d4af37] cursor-pointer" title={`Master fader — ${volToDb(masterVolume)}`} /></span></div>
              <span className="text-[9px] font-mono text-amber-100">{volToDb(masterVolume)} <span className="text-zinc-500">· {masterVolume}%</span></span>
              <span className="text-[8px] text-zinc-500 text-center leading-tight">Bounce Mix exports this bus</span>
            </div>
            {lanes.length === 0 && midiLanes.length === 0 && <p className="text-[11px] text-zinc-500 self-center px-2">No tracks yet — load a song, add an audio lane, or add a MIDI track.</p>}
          </div></>)}
        </div>
      )}

        </div>
      </div>

      {/* LEARN / SEQUENCER / PROJECT drawer — overlays right, mirror layout untouched */}
      {panel && (
        <div className="absolute top-0 right-0 bottom-0 w-[min(440px,94vw)] z-50 bg-[#0d0c0a]/95 backdrop-blur-2xl border-l border-amber-400/25 shadow-2xl flex flex-col">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-white/10 shrink-0">
            <span className="text-[12px] font-black uppercase tracking-widest text-amber-200 flex-1">
              {panel === 'learn' ? '🎓 Beginner Guide' : panel === 'sequencer' ? '🥁 Step Sequencer' : panel === 'players' ? '🎸 Session Players' : panel === 'arrange' ? '🧭 Arrange' : panel === 'plugins' ? '🔌 Plugins (WAM)' : panel === 'hum' ? '🎤 Hum to Instrument' : '💾 Project'}
            </span>
            {(['learn', 'sequencer', 'players', 'hum', 'arrange', 'plugins', 'project'] as const).map(t => (
              <button key={t} onClick={() => setPanel(t)} className={`px-2 py-1 rounded-full text-[9px] font-black uppercase border ${panel === t ? 'bg-amber-400/20 text-amber-100 border-amber-400/40' : 'bg-white/5 text-zinc-400 border-white/10 hover:text-zinc-200'}`}>{t}</button>
            ))}
            <button onClick={() => setPanel(null)} className="text-zinc-400 hover:text-white text-sm px-1" title="Close panel">✕</button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
            {panel === 'learn' && (() => {
              const allSteps = GUIDE_SECTIONS.flatMap(sec => sec.steps);
              const doneCount = allSteps.filter(st => guideDone[st.id]).length;
              return (
                <>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[10px] font-bold text-zinc-400"><span>Your progress — saved on this device</span><span className="font-mono text-amber-200">{doneCount}/{allSteps.length}</span></div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-gradient-to-r from-amber-200 to-[#d4af37] transition-all" style={{ width: `${allSteps.length ? (doneCount / allSteps.length) * 100 : 0}%` }} /></div>
                    <p className="text-[9px] text-zinc-500 leading-snug">Original SwCafe walkthrough of standard studio workflow, tied to the real controls in this Studio. Anything not connected yet is labeled — nothing is faked.</p>
                  </div>
                  <div className="flex gap-1.5">
                    {([['steps', 'Steps'], ['shortcuts', 'Shortcuts'], ['glossary', 'Glossary'], ['faq', 'FAQ']] as const).map(([t, label]) => (
                      <button key={t} onClick={() => setGuideTab(t)} className={`flex-1 py-1.5 rounded-lg text-[9px] font-black uppercase border ${guideTab === t ? 'bg-amber-400/20 text-amber-100 border-amber-400/40' : 'bg-white/5 text-zinc-400 border-white/10'}`}>{label}</button>
                    ))}
                  </div>
                  {guideTab === 'steps' && GUIDE_SECTIONS.map(sec => (
                    <div key={sec.id} className="space-y-2">
                      <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">{sec.title}</span>
                      {sec.steps.map(st => (
                        <div key={st.id} className={`rounded-xl border p-3 space-y-1.5 ${guideDone[st.id] ? 'bg-amber-400/[0.07] border-amber-400/25' : 'bg-white/[0.04] border-white/10'}`}>
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input type="checkbox" checked={!!guideDone[st.id]} onChange={() => toggleGuideStep(st.id)} className="accent-[#d4af37] mt-0.5 cursor-pointer" />
                            <span className={`text-[11px] font-bold flex-1 ${guideDone[st.id] ? 'text-zinc-400 line-through' : 'text-zinc-100'}`}>{st.label}</span>
                            {st.notConnected && <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-red-500/15 border border-red-400/30 text-[8px] font-black uppercase text-red-300">Not connected</span>}
                          </label>
                          <p className="text-[10px] text-zinc-400 leading-relaxed pl-6">{st.hint}</p>
                          {st.action && (
                            <div className="pl-6"><button onClick={() => runGuideAction(st.action)} className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[9px] font-black uppercase">{st.actionLabel || 'Do it'}</button></div>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                  {guideTab === 'shortcuts' && (
                    <div className="space-y-1.5">
                      {SHORTCUTS.map(sc => (
                        <div key={sc.keys} className="flex gap-3 rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2">
                          <span className="font-mono text-[10px] font-bold text-amber-200 w-[150px] shrink-0">{sc.keys}</span>
                          <span className="text-[10px] text-zinc-300">{sc.what}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {guideTab === 'glossary' && (
                    <div className="space-y-1.5">
                      {GLOSSARY.map(g => (
                        <div key={g.term} className="rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2">
                          <span className="text-[11px] font-black text-amber-200">{g.term}</span>
                          <p className="text-[10px] text-zinc-400 leading-snug">{g.meaning}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {guideTab === 'faq' && (
                    <div className="space-y-2">
                      {FAQ.map(f => (
                        <div key={f.q} className="rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2.5 space-y-1">
                          <span className="text-[11px] font-bold text-zinc-100 block">{f.q}</span>
                          <p className="text-[10px] text-zinc-400 leading-relaxed">{f.a}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <button onClick={() => { setGuideDone({}); try { localStorage.removeItem('swcafe-studio-guide-v1'); } catch { /* noop */ } }} className="text-[9px] font-black uppercase text-zinc-500 hover:text-red-300">Reset guide progress</button>
                </>
              );
            })()}

            {panel === 'sequencer' && (
              <>
                <p className="text-[10px] text-zinc-400 leading-relaxed">Tap steps to build one bar of drums. It plays at the Studio BPM ({bpm}) with Q-Swing ({qSwing}%), synthesized live — no samples. “Add as track” renders 4 bars to a looping lane you can mix and bounce.</p>
                <div className="flex flex-wrap gap-1.5">
                  {DRUM_PRESETS.map(pst => (
                    <button key={pst.name} onClick={() => setPattern(pst.pattern)} className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-amber-400/15 border border-white/10 hover:border-amber-400/40 text-[9px] font-black uppercase text-zinc-200">{pst.name}</button>
                  ))}
                  <button onClick={() => setPattern(emptyPattern())} className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[9px] font-black uppercase text-zinc-400 hover:text-red-300">Clear</button>
                </div>
                <div className="space-y-1">
                  <div className="grid grid-cols-[64px_repeat(16,1fr)] gap-1 items-center">
                    <span />
                    {Array.from({ length: 16 }, (_, i) => (
                      <span key={i} className={`text-center text-[8px] font-mono ${seqStep === i ? 'text-amber-200 font-black' : i % 4 === 0 ? 'text-zinc-300' : 'text-zinc-600'}`}>{i + 1}</span>
                    ))}
                  </div>
                  {DRUM_ROWS.map(({ kind, label }) => (
                    <div key={kind} className="grid grid-cols-[64px_repeat(16,1fr)] gap-1 items-center">
                      <button onClick={() => { const ctx = ensureGraph(); if (ctx && masterGainRef.current) { if (ctx.state === 'suspended') void ctx.resume(); playDrum(ctx, masterGainRef.current, kind, ctx.currentTime, seqVolume / 100); } }} title={`Hear the ${label}`} className="text-left text-[10px] font-bold text-zinc-300 hover:text-amber-200 truncate">{label}</button>
                      {pattern[kind].map((on, i) => (
                        <button
                          key={i}
                          onClick={() => toggleStep(kind, i)}
                          title={`${label} step ${i + 1}`}
                          className={`h-7 rounded-md border transition-all ${on ? 'bg-gradient-to-b from-amber-200 to-[#d4af37] border-amber-300 shadow-[0_0_8px_rgba(212,175,55,.45)]' : i % 4 === 0 ? 'bg-white/[0.09] border-white/15 hover:bg-white/15' : 'bg-white/[0.04] border-white/10 hover:bg-white/10'} ${seqStep === i ? 'ring-1 ring-amber-200' : ''}`}
                        />
                      ))}
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-3">
                  <button onClick={() => (seqPlaying ? stopSequencer() : startSequencer())} className="px-4 py-2 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[10px] font-black uppercase flex items-center gap-1.5">
                    {seqPlaying ? <Pause size={12} /> : <Play size={12} />} {seqPlaying ? 'Stop drums' : 'Play drums'}
                  </button>
                  <label className="flex items-center gap-2 text-[10px] text-zinc-400 flex-1">Volume
                    <input type="range" min="0" max="100" value={seqVolume} onChange={e => setSeqVolume(parseInt(e.target.value))} className="flex-1 accent-[#d4af37] h-1 cursor-pointer" />
                    <span className="font-mono text-zinc-300">{seqVolume}%</span>
                  </label>
                </div>
                <label className="flex items-center gap-2 text-[10px] text-zinc-300 cursor-pointer">
                  <input type="checkbox" checked={seqSync} onChange={e => setSeqSync(e.target.checked)} className="accent-[#d4af37] cursor-pointer" />
                  Sync with transport — drums start/stop with Studio Play
                </label>
                <button onClick={() => void addPatternAsTrack()} className="w-full py-2.5 rounded-lg bg-white/10 hover:bg-amber-400/20 border border-amber-400/30 text-amber-100 text-[10px] font-black uppercase">＋ Add as track (4-bar loop lane)</button>
                <p className="text-[9px] text-zinc-600 leading-snug">Drums are synthesized in your browser (kick/snare/clap/hats/shaker/tom/rim). Want a full band? Session Players generate bass + keys + drums following your chord track.</p>
              </>
            )}



            {panel === 'hum' && (
              <>
                <p className="text-[10px] text-zinc-400 leading-relaxed">Hum, sing or whistle a melody — Studio tracks the pitch (autocorrelation), segments it into notes, and creates an editable MIDI track played by the instrument you pick. One note at a time; chords confuse it.</p>
                <div className="rounded-2xl bg-black/40 border border-amber-400/25 p-4 text-center space-y-2">
                  <span className="text-[9px] font-black uppercase tracking-widest text-zinc-500 block">Hearing</span>
                  <span className={`block text-4xl font-black font-mono ${humRecording ? 'text-amber-200' : 'text-zinc-600'}`}>{humLiveNote}</span>
                  <button onClick={() => void toggleHumRecording()}
                    className={`w-full py-3 rounded-xl text-[11px] font-black uppercase tracking-widest transition-all ${humRecording ? 'bg-red-500 text-white animate-pulse' : 'bg-gradient-to-r from-amber-200 to-[#d4af37] text-black'}`}>
                    {humRecording ? '● Stop — make my notes' : '🎤 Start humming'}
                  </button>
                  {humStatus && <p className="text-[10px] text-zinc-400 leading-snug">{humStatus}</p>}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[9px] font-bold text-zinc-400 uppercase col-span-2">Play it as
                    <span className="mt-1 flex gap-1.5">
                      <select value={humInstrument} onChange={e => { const v = e.target.value as HumInstrument; setHumInstrument(v); previewInstrument(v); }}
                        className="flex-1 min-w-0 bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none">
                        {[...new Set(HUM_INSTRUMENTS.map(i => i.family))].map(fam => (
                          <optgroup key={fam} label={fam}>
                            {HUM_INSTRUMENTS.filter(i => i.family === fam).map(i => <option key={i.id} value={i.id}>{i.label}</option>)}
                          </optgroup>
                        ))}
                      </select>
                      <button onClick={() => previewInstrument(humInstrument)} className="px-3 rounded-lg bg-white/10 text-[10px] font-black text-zinc-100" title="Preview instrument">▶</button>
                    </span>
                  </label>
                  <label className="text-[9px] font-bold text-zinc-400 uppercase">Quantize notes
                    <select value={humQuantize} onChange={e => setHumQuantize(e.target.value)} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none">
                      <option>Off</option><option>1/4</option><option>1/8</option><option>1/16</option>
                    </select>
                  </label>
                  <label className="text-[9px] font-bold text-zinc-400 uppercase">Octave shift
                    <select value={humOctave} onChange={e => setHumOctave(parseInt(e.target.value))} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none">
                      <option value={-1}>Down 1 (bass)</option>
                      <option value={0}>As hummed</option>
                      <option value={1}>Up 1</option>
                    </select>
                  </label>
                </div>
                <p className="text-[9px] text-zinc-500 leading-snug">32 synthesized instruments in the library — every MIDI/hum track can wear a different one (Inspector → Instrument). Quantize snaps note starts to the {bpm} BPM grid. Notes land in the piano roll for editing; velocity follows how loud you hummed.</p>
                <button onClick={() => humFileRef.current?.click()} className="w-full py-2 rounded-lg bg-white/10 border border-white/10 text-[9px] font-black uppercase text-zinc-100">Or analyze a hum audio file…</button>
                <input ref={humFileRef} type="file" accept="audio/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void humFromFile(f); }} />
                <p className="text-[9px] text-zinc-600 leading-snug">Honest limits: monophonic only, breathy tones can jump octaves, noisy rooms add stray notes. Fix anything in the piano roll — that is what it is for.</p>
              </>
            )}

            {panel === 'players' && (
              <>
                <p className="text-[10px] text-zinc-400 leading-relaxed">A generated band that follows your <b className="text-amber-200">chord track</b> (Arrange panel) — or the progression below if the chord track is empty. Rule-based parts, fully editable in the piano roll. Not a sampled band.</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[9px] font-bold text-zinc-400 uppercase">Style
                    <select value={playerStyle} onChange={e => setPlayerStyle(e.target.value as PlayerStyle)} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none">
                      {PLAYER_STYLES.map(st => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </label>
                  <label className="text-[9px] font-bold text-zinc-400 uppercase">Key
                    <select value={playerKey} onChange={e => setPlayerKey(e.target.value)} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none">
                      {KEY_NAMES.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </label>
                  <label className="text-[9px] font-bold text-zinc-400 uppercase col-span-2">Progression (when chord track is empty)
                    <select value={playerProg} onChange={e => setPlayerProg(e.target.value)} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none">
                      {PROGRESSIONS.map(pr => <option key={pr.name} value={pr.name}>{pr.name}</option>)}
                    </select>
                  </label>
                  <label className="text-[9px] font-bold text-zinc-400 uppercase">Bars
                    <select value={playerBars} onChange={e => setPlayerBars(parseInt(e.target.value))} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none">
                      {[2, 4, 8, 16].map(b => <option key={b} value={b}>{b} bars</option>)}
                    </select>
                  </label>
                  <label className="text-[9px] font-bold text-zinc-400 uppercase">Variation seed
                    <span className="mt-1 flex gap-1">
                      <input type="number" value={playerSeed} onChange={e => setPlayerSeed(parseInt(e.target.value) || 1)} className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[11px] text-zinc-100 outline-none" />
                      <button onClick={() => setPlayerSeed(Math.floor(Math.random() * 9999) + 1)} className="px-2 rounded-lg bg-white/10 text-[10px] font-black text-zinc-200" title="Random seed — new variation">🎲</button>
                    </span>
                  </label>
                </div>
                <label className="flex items-center gap-2 text-[10px] text-zinc-400">Complexity
                  <input type="range" min="0" max="100" value={playerCx} onChange={e => setPlayerCx(parseInt(e.target.value))} className="flex-1 accent-[#d4af37] h-1 cursor-pointer" />
                  <span className="font-mono text-zinc-300">{playerCx}%</span>
                </label>
                <p className="text-[9px] text-zinc-500 leading-snug">{chords.length > 0 ? `Following your chord track (${chords.length} chords).` : `Chord track is empty — using ${playerProg} in ${playerKey}.`} At {bpm} BPM.</p>
                <button onClick={() => generatePlayers('all')} className="w-full py-2.5 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[10px] font-black uppercase">🎸 Generate full band (bass + keys + drums)</button>
                <div className="grid grid-cols-3 gap-2">
                  <button onClick={() => generatePlayers('bass')} className="py-2 rounded-lg bg-white/10 border border-white/10 text-[9px] font-black uppercase text-zinc-100">Bass only</button>
                  <button onClick={() => generatePlayers('keys')} className="py-2 rounded-lg bg-white/10 border border-white/10 text-[9px] font-black uppercase text-zinc-100">Keys only</button>
                  <button onClick={() => generatePlayers('drums')} className="py-2 rounded-lg bg-white/10 border border-white/10 text-[9px] font-black uppercase text-zinc-100">Drums only</button>
                </div>
                <button onClick={() => { setChords(progressionChords(playerKey, playerProg, playerBars)); showToast(`Chord track written: ${playerProg} in ${playerKey}, ${playerBars} bars. Edit it in Arrange.`); }} className="w-full py-2 rounded-lg bg-amber-400/10 border border-amber-400/30 text-amber-100 text-[9px] font-black uppercase">Write this progression to the chord track</button>
              </>
            )}

            {panel === 'arrange' && (
              <>
                <div className="space-y-2 rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Chord track</span>
                  <p className="text-[9px] text-zinc-500 leading-snug">One chord per bar (Cmaj7, F#m7, Bb9, G/B…). Session players follow these. Playhead is at bar {currentBar + 1}.</p>
                  <div className="flex gap-2">
                    <button onClick={() => addChordAtPlayhead()} className="flex-1 py-2 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[9px] font-black uppercase">＋ Chord at bar {currentBar + 1}</button>
                    <button onClick={() => { setChords(progressionChords(playerKey, playerProg, playerBars)); }} className="flex-1 py-2 rounded-lg bg-white/10 border border-white/10 text-[9px] font-black uppercase text-zinc-100">Fill {playerProg} in {playerKey}</button>
                    {chords.length > 0 && <button onClick={() => setChords([])} className="px-2 py-2 rounded-lg bg-white/5 text-[9px] font-black uppercase text-zinc-400 hover:text-red-300">Clear</button>}
                  </div>
                  {[...chords].sort((a, b) => a.bar - b.bar).map(ch => (
                    <div key={ch.id} className="flex items-center gap-2 rounded-lg bg-black/30 border border-white/10 px-2 py-1.5">
                      <span className="text-[9px] font-mono text-zinc-500 w-12 shrink-0">Bar {ch.bar + 1}</span>
                      <input value={ch.name} onChange={e => setChords(prev => prev.map(x => (x.id === ch.id ? { ...x, name: e.target.value } : x)))}
                        className={`flex-1 min-w-0 bg-transparent text-[12px] font-black outline-none ${parseChord(ch.name) ? 'text-amber-100' : 'text-red-300'}`} title={parseChord(ch.name) ? 'Chord recognized' : 'Not recognized — players skip this bar'} />
                      <button onClick={() => seekAll(ch.bar * ((60 / bpm) * beatsPerBar))} className="text-[9px] font-black text-zinc-400 hover:text-amber-200">▶</button>
                      <button onClick={() => setChords(prev => prev.filter(x => x.id !== ch.id))} className="text-zinc-500 hover:text-red-300 text-xs">✕</button>
                    </div>
                  ))}
                  {chords.length === 0 && <p className="text-[10px] text-zinc-500">No chords yet — fill a progression or drop chords at the playhead.</p>}
                </div>
                <div className="space-y-2 rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Markers</span>
                  <button onClick={addMarkerAtPlayhead} className="w-full py-2 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[9px] font-black uppercase">▼ Drop marker at {fmtTime(currentTime)} (M)</button>
                  {markers.map(mk => (
                    <div key={mk.id} className="flex items-center gap-2 rounded-lg bg-black/30 border border-white/10 px-2 py-1.5">
                      <span className="text-[9px] font-mono text-zinc-500 w-10 shrink-0">{fmtTime(mk.time)}</span>
                      <input value={mk.label} onChange={e => setMarkers(prev => prev.map(x => (x.id === mk.id ? { ...x, label: e.target.value } : x)))} className="flex-1 min-w-0 bg-transparent text-[11px] font-bold text-zinc-100 outline-none" />
                      <button onClick={() => seekAll(mk.time)} className="text-[9px] font-black text-zinc-400 hover:text-amber-200">▶</button>
                      <button onClick={() => setMarkers(prev => prev.filter(x => x.id !== mk.id))} className="text-zinc-500 hover:text-red-300 text-xs">✕</button>
                    </div>
                  ))}
                </div>
                <div className="space-y-2 rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Arrangement sections</span>
                  <p className="text-[9px] text-zinc-500 leading-snug">Your own Intro/Verse/Chorus blocks over the grid. Click a section to jump there and loop it.</p>
                  <button onClick={addSectionAtPlayhead} className="w-full py-2 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[9px] font-black uppercase">＋ Section at bar {currentBar + 1} (4 bars)</button>
                  {[...arrSections].sort((a, b) => a.startBar - b.startBar).map(sec => (
                    <div key={sec.id} className="flex items-center gap-2 rounded-lg bg-black/30 border border-white/10 px-2 py-1.5">
                      <input value={sec.label} onChange={e => setArrSections(prev => prev.map(x => (x.id === sec.id ? { ...x, label: e.target.value } : x)))} className="flex-1 min-w-0 bg-transparent text-[11px] font-black uppercase text-zinc-100 outline-none" />
                      <label className="text-[8px] text-zinc-500">bar <input type="number" min="1" value={sec.startBar + 1} onChange={e => setArrSections(prev => prev.map(x => (x.id === sec.id ? { ...x, startBar: Math.max(0, (parseInt(e.target.value) || 1) - 1) } : x)))} className="w-11 bg-black/40 border border-white/10 rounded px-1 py-0.5 text-[10px] text-zinc-100 outline-none" /></label>
                      <label className="text-[8px] text-zinc-500">len <input type="number" min="1" max="64" value={sec.bars} onChange={e => setArrSections(prev => prev.map(x => (x.id === sec.id ? { ...x, bars: Math.max(1, parseInt(e.target.value) || 4) } : x)))} className="w-11 bg-black/40 border border-white/10 rounded px-1 py-0.5 text-[10px] text-zinc-100 outline-none" /></label>
                      <button onClick={() => jumpToSection(sec)} className="text-[9px] font-black text-amber-200" title="Jump + loop section">▶ Loop</button>
                      <button onClick={() => setArrSections(prev => prev.filter(x => x.id !== sec.id))} className="text-zinc-500 hover:text-red-300 text-xs">✕</button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {panel === 'plugins' && (() => {
              const target = targetWamInserts();
              const targetName = selectedLane?.name || midiLanes.find(l => l.id === selectedMidiLaneId)?.name || null;
              return (
              <>
                <div className="rounded-xl bg-amber-400/[0.06] border border-amber-400/25 p-3.5 space-y-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-200 block">Web plugins (WAM) — read this first</span>
                  <p className="text-[10px] text-zinc-300 leading-relaxed">Native <b>VST / AU / AAX plugins cannot run in a browser</b> — they are desktop binaries. What CAN load here are <b>WAM (Web Audio Modules)</b>: web plugins loaded by URL into a track's insert chain. Loading a URL runs that site's code in this page — only add sources you trust. WAM inserts are <b>live-only</b>: they do not render into Bounce Mix.</p>
                </div>
                <div className="space-y-2 rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Add plugin by URL</span>
                  <input value={wamName} onChange={e => setWamName(e.target.value)} placeholder="Plugin name (e.g. My Delay)" className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-[12px] text-zinc-100 outline-none focus:border-amber-400/50" />
                  <input value={wamUrl} onChange={e => setWamUrl(e.target.value)} placeholder="https://…/plugin/index.js (WAM entry module)" className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-[11px] font-mono text-zinc-100 outline-none focus:border-amber-400/50" />
                  <div className="flex gap-2">
                    <button onClick={() => {
                      if (!wamUrl.trim()) { showToast('Paste a WAM plugin URL first.'); return; }
                      const entry: WamLibraryEntry = { id: `lib-${Date.now()}`, name: wamName.trim() || 'WAM Plugin', url: wamUrl.trim(), addedAt: Date.now() };
                      const next = [entry, ...wamLibrary.filter(x => x.url !== entry.url)];
                      setWamLibrary(next); saveWamLibrary(next);
                      setWamName(''); setWamUrl('');
                      showToast(`Saved to plugin library: ${entry.name}`);
                    }} className="flex-1 py-2 rounded-lg bg-white/10 border border-white/10 text-[9px] font-black uppercase text-zinc-100">Save to library</button>
                    <button onClick={() => { if (wamUrl.trim()) addWamToTrack(wamName.trim() || 'WAM Plugin', wamUrl); else showToast('Paste a WAM plugin URL first.'); }} className="flex-1 py-2 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[9px] font-black uppercase">Load on {targetName || 'selected track'}</button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Plugin library</span>
                  {WAM_EXAMPLES.map(ex => (
                    <div key={ex.url} className="rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="flex-1 min-w-0 text-[11px] font-bold text-zinc-100 truncate">{ex.name}</span>
                        <button onClick={() => addWamToTrack(ex.name, ex.url)} className="px-2.5 py-1 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-100 text-[9px] font-black uppercase shrink-0">＋ Track</button>
                      </div>
                      <p className="text-[8px] text-zinc-500 leading-snug">{ex.note}</p>
                    </div>
                  ))}
                  {wamLibrary.map(entry => (
                    <div key={entry.id} className="flex items-center gap-2 rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2">
                      <span className="flex-1 min-w-0">
                        <span className="block text-[11px] font-bold text-zinc-100 truncate">{entry.name}</span>
                        <span className="block text-[8px] font-mono text-zinc-500 truncate">{entry.url}</span>
                      </span>
                      <button onClick={() => addWamToTrack(entry.name, entry.url)} className="px-2.5 py-1 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-100 text-[9px] font-black uppercase shrink-0">＋ Track</button>
                      <button onClick={() => { const next = wamLibrary.filter(x => x.id !== entry.id); setWamLibrary(next); saveWamLibrary(next); }} className="text-zinc-500 hover:text-red-300 text-xs shrink-0" title="Remove from library">✕</button>
                    </div>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Inserts on {targetName || '— select a track —'}</span>
                  {!target && <p className="text-[10px] text-zinc-500">Select an audio or Inst track, then add plugins to its chain (after the built-in effects).</p>}
                  {target && target.inserts.length === 0 && <p className="text-[10px] text-zinc-500">No WAM inserts on this track yet.</p>}
                  {target && target.inserts.map(ins => (
                    <div key={ins.id} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <button onClick={() => setTargetWamInserts(target.inserts.map(x => (x.id === ins.id ? { ...x, enabled: !x.enabled } : x)))}
                          className={`px-2 py-0.5 rounded-full text-[8px] font-black uppercase border ${ins.enabled ? 'bg-amber-400/20 text-amber-100 border-amber-400/40' : 'bg-white/5 text-zinc-500 border-white/10'}`}
                          title={ins.enabled ? 'Bypass plugin' : 'Enable plugin'}>{wamBusy === ins.id ? 'Loading…' : ins.enabled ? 'On' : 'Bypassed'}</button>
                        <span className="flex-1 min-w-0 text-[11px] font-bold text-zinc-100 truncate">{ins.name}</span>
                        <button onClick={() => setTargetWamInserts(target.inserts.filter(x => x.id !== ins.id))} className="text-zinc-500 hover:text-red-300 text-xs" title="Remove insert">✕</button>
                      </div>
                      <div className="flex gap-1.5">
                        <button onClick={() => void openWamGui(ins)} className="flex-1 py-1 rounded-md bg-white/10 text-[8px] font-black uppercase text-zinc-100">Open GUI</button>
                        <button onClick={() => void saveWamPresetFor(ins)} className="flex-1 py-1 rounded-md bg-white/10 text-[8px] font-black uppercase text-zinc-100">Save preset</button>
                      </div>
                      {wamGuiFor === ins.id && (
                        <div className="rounded-lg bg-white border border-white/20 p-2 overflow-auto max-h-[320px]">
                          <div ref={wamGuiRef} />
                          <button onClick={() => setWamGuiFor(null)} className="mt-1 text-[8px] font-black uppercase text-zinc-500">Close GUI</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {wamPresets.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Saved presets</span>
                    {wamPresets.map(preset => (
                      <div key={preset.id} className="flex items-center gap-2 rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2">
                        <span className="flex-1 min-w-0 text-[10px] font-bold text-zinc-200 truncate">{preset.name}</span>
                        <button onClick={() => void applyWamPreset(preset)} className="px-2.5 py-1 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-100 text-[9px] font-black uppercase shrink-0">Apply</button>
                        <button onClick={() => { const next = wamPresets.filter(x => x.id !== preset.id); setWamPresets(next); saveWamPresets(next); }} className="text-zinc-500 hover:text-red-300 text-xs shrink-0">✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </>
              );
            })()}

            {panel === 'project' && (
              <>
                <div className="space-y-2 rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Save this session</span>
                  <input value={projectName} onChange={e => setProjectName(e.target.value)} placeholder={loadedSong?.title || 'Project name'} className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-[12px] text-zinc-100 outline-none focus:border-amber-400/50" />
                  <div className="flex gap-2">
                    <button onClick={saveProject} className="flex-1 py-2 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[10px] font-black uppercase">Save project</button>
                    <button onClick={exportProjectJson} className="flex-1 py-2 rounded-lg bg-white/10 border border-white/10 text-zinc-100 text-[10px] font-black uppercase">Export file</button>
                    <button onClick={() => projectFileRef.current?.click()} className="flex-1 py-2 rounded-lg bg-white/10 border border-white/10 text-zinc-100 text-[10px] font-black uppercase">Import file</button>
                  </div>
                  <input ref={projectFileRef} type="file" accept=".json,application/json" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importProjectJson(f); }} />
                  <p className="text-[9px] text-zinc-500 leading-snug">Saved in this browser + autosaved as you work. Tempo, tracks, MIDI, effects, automation and drum pattern are kept. Uploaded audio files are session-only — the project flags them so you can re-add the file.</p>
                </div>
                <div className="space-y-1.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Saved projects</span>
                  {savedProjects.length === 0 && <p className="text-[10px] text-zinc-500">None yet — name this session and hit Save project.</p>}
                  {savedProjects.map(sp => (
                    <div key={sp.name} className="flex items-center gap-2 rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2">
                      <span className="flex-1 min-w-0"><span className="block text-[11px] font-bold text-zinc-100 truncate">{sp.name}</span><span className="block text-[9px] text-zinc-500">{new Date(sp.savedAt).toLocaleString()}</span></span>
                      <button onClick={() => loadProject(sp.name)} className="px-2.5 py-1 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-100 text-[9px] font-black uppercase">Load</button>
                      <button onClick={() => deleteProject(sp.name)} className="px-2 py-1 rounded-md bg-white/5 text-zinc-400 hover:text-red-300 text-[9px] font-black uppercase">Delete</button>
                    </div>
                  ))}
                </div>
                <div className="space-y-2 rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <span className="text-[11px] font-black text-amber-200 uppercase tracking-wider block">Export audio</span>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[9px] font-bold text-zinc-400 uppercase">Format
                      <select value={bounceFormat} onChange={e => setBounceFormat(e.target.value as BounceFormat)} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[10px] text-zinc-100 outline-none">
                        {BOUNCE_FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                      </select>
                    </label>
                    <label className="text-[9px] font-bold text-zinc-400 uppercase">Sample rate
                      <select value={bounceRate} onChange={e => setBounceRate(parseInt(e.target.value))} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-[10px] text-zinc-100 outline-none">
                        <option value={44100}>44.1 kHz</option>
                        <option value={48000}>48 kHz</option>
                      </select>
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-[10px] text-zinc-300 cursor-pointer">
                    <input type="checkbox" checked={bounceMono} onChange={e => setBounceMono(e.target.checked)} className="accent-[#d4af37] cursor-pointer" />
                    Mono bounce (sum L+R)
                  </label>
                  <button onClick={() => void bounceMix()} disabled={isBouncing} className="w-full py-2 rounded-lg bg-gradient-to-r from-amber-200 to-[#d4af37] text-black text-[10px] font-black uppercase disabled:opacity-50">{isBouncing ? 'Bouncing…' : 'Bounce mix'}</button>
                  <button onClick={() => void exportAllStems()} disabled={isBouncing} className="w-full py-2 rounded-lg bg-white/10 border border-white/10 text-zinc-100 text-[10px] font-black uppercase disabled:opacity-50">Export all stems (one WAV per lane)</button>
                  {fxTarget && (
                    <button onClick={() => void bounceMix({ kind: fxTarget.kind, id: fxTarget.id, name: fxTarget.name })} disabled={isBouncing} className="w-full py-2 rounded-lg bg-white/10 border border-white/10 text-zinc-100 text-[10px] font-black uppercase disabled:opacity-50">Export selected stem — {fxTarget.name}</button>
                  )}
                  <p className="text-[9px] text-zinc-500 leading-snug">Stems render each of your lanes alone with its pan, fades, effects and automation, in the format above. No MP3 encoder is bundled — WAV 16-bit is the shareable one. WAM plugin inserts are live-only and do not render into bounces.</p>
                  <button onClick={() => void splitSelectedStems()} disabled={splitBusy} className="w-full py-2 rounded-lg bg-white/10 border border-amber-400/30 text-amber-100 text-[10px] font-black uppercase disabled:opacity-50">{splitBusy ? 'Splitting…' : '✂ Split selected song into stems (approx)'}</button>
                  <p className="text-[9px] text-zinc-500 leading-snug">Approximate split: Vocal-ish (center), Bass (low), Drums-ish (bright), Other (sides) — mid/side + filter math in your browser, not a trained model. Expect bleed; mute the original lane to hear the split.</p>
                </div>
                <div className="rounded-xl bg-amber-400/[0.06] border border-amber-400/20 p-3.5 space-y-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-200 block">Honest limits</span>
                  <p className="text-[10px] text-zinc-400 leading-relaxed">Flex is granular (extreme moves warble) · stem split is spectral approximation with bleed · session players are rule-based generators, not a sampled band · loop pack is synthesized, no samples · WAM web plugins load by URL and are live-only in the bounce · native VST/AU cannot run in a browser. Recorded/uploaded lanes are session-only (bounce/export to keep them).</p>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 5px; height: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: rgba(0,0,0,0.5); }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.08); border-radius: 4px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.16); }
        input[type=range] { -webkit-appearance: none; background: rgba(255,255,255,0.05); height: 4px; border-radius: 9999px; }
        input[type=range]:focus { outline: none; }
        /* Proper fader cap (Stephen: no little circle ball) — rectangular cap with center line */
        input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; height: 18px; width: 10px; border-radius: 3px; border: 1px solid rgba(0,0,0,.65); background: linear-gradient(to bottom, #3a3a3e 0 42%, #f3d27a 42% 58%, #26262a 58% 100%); cursor: ew-resize; box-shadow: 0 2px 6px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.25); }
        input[type=range]::-moz-range-thumb { height: 18px; width: 10px; border-radius: 3px; border: 1px solid rgba(0,0,0,.65); background: linear-gradient(to bottom, #3a3a3e 0 42%, #f3d27a 42% 58%, #26262a 58% 100%); cursor: ew-resize; box-shadow: 0 2px 6px rgba(0,0,0,.6); }
        /* Mixer faders are rotated -90deg: cap ends up wide + short like a real console */
        input[type=range].-rotate-90::-webkit-slider-thumb { height: 30px; width: 14px; border-radius: 3px; background: linear-gradient(to right, #3a3a3e 0 42%, #f3d27a 42% 58%, #26262a 58% 100%); cursor: ns-resize; }
        input[type=range].-rotate-90::-moz-range-thumb { height: 30px; width: 14px; border-radius: 3px; background: linear-gradient(to right, #3a3a3e 0 42%, #f3d27a 42% 58%, #26262a 58% 100%); cursor: ns-resize; }
        .line-clamp-4 { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
      `}</style>
    </div>
  );
};

export default StudioView;
