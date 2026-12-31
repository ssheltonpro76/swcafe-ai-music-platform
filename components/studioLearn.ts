/**
 * SwCafe Studio — Beginner Guide data, step-sequencer drum synth, and
 * volume-automation helpers.
 *
 * All guide wording here is original SwCafe writing about standard DAW
 * workflow concepts (navigate, tempo, arrange, edit, mix, export). It is
 * tied to the controls that actually exist in StudioView; anything SwCafe
 * cannot do yet is labeled "not connected" instead of being faked.
 */

export interface GuideStep {
  id: string;
  label: string;
  hint: string;
  /** Optional one-tap action key handled by StudioView. */
  action?: string;
  actionLabel?: string;
  /** True when SwCafe does not have this capability connected yet. */
  notConnected?: boolean;
}

export interface GuideSection {
  id: string;
  title: string;
  steps: GuideStep[];
}

export const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'navigate', title: '1 · Find your way around',
    steps: [
      { id: 'nav-panes', label: 'Know the four panes', hint: 'Browser (left) finds songs and sounds, Inspector (left-center) shapes the selected track, Tracks (right) hold your lanes over the bar grid, Mixer (bottom right) balances levels. Browser and Mixer both collapse.', action: 'browser', actionLabel: 'Toggle Browser' },
      { id: 'nav-transport', label: 'Use the transport + LCD', hint: 'Play/Pause and Stop sit left of the center LCD. The LCD shows timecode, bar.beat, tempo (Keep Tempo) and time signature — click the ruler to move the playhead; Snap rounds clicks to the nearest beat.' },
      { id: 'nav-select', label: 'Select a track before you edit it', hint: 'Click a track header or mixer strip. The Inspector, effects rack and automation editor always follow the selected track.' },
    ],
  },
  {
    id: 'tempo', title: '2 · Tempo & time signature',
    steps: [
      { id: 'tempo-bpm', label: 'Set BPM first', hint: 'Type the BPM top-right before you build. The ruler, bar grid, step sequencer and piano roll all follow it. 90s R&B often lives 70–95, gospel 90–120, afrobeats 100–115.' },
      { id: 'tempo-sig', label: 'Pick the time signature', hint: '4/4 is home base. 3/4 for waltz-feel ballads, 6/8 for a rolling triplet sway. Changing it re-counts the bars, it does not stretch your audio.' },
      { id: 'tempo-loop', label: 'Loop a section to work on it', hint: 'Turn Loop on and playback repeats the loop region so you can dial in one chorus at a time.', action: 'loop', actionLabel: 'Toggle Loop' },
    ],
  },
  {
    id: 'project', title: '3 · Save & organize your project',
    steps: [
      { id: 'proj-save', label: 'Save the project', hint: 'Project panel → name it → Save. Tempo, tracks, MIDI notes, effects, automation and your drum pattern are stored in this browser. Uploaded audio files themselves are not stored — re-add them after a reload.', action: 'project', actionLabel: 'Open Project' },
      { id: 'proj-export', label: 'Export a project file', hint: 'Export JSON downloads the whole session setup as one file you can back up or move. Import JSON brings it back.', action: 'project', actionLabel: 'Open Project' },
      { id: 'proj-autosave', label: 'Trust autosave, verify anyway', hint: 'Studio autosaves your session as you work and restores it next visit. Before a big change, save a named copy so you can always go back.' },
    ],
  },
  {
    id: 'sounds', title: '4 · Sounds, loops & instruments',
    steps: [
      { id: 'snd-browser', label: 'Browse your songs as loops', hint: 'Browser → Loops & One-Shots lists your saved songs; load one as the master lane. Honest limit: no separate loop/one-shot pack is connected yet.', action: 'browser', actionLabel: 'Open Browser' },
      { id: 'snd-inst', label: 'Add an instrument track', hint: 'Track menu or Browser → Instruments adds an Inst (MIDI) track. Double-click its strip to open the piano roll; the preview voice is a simple synth.', action: 'add-inst', actionLabel: 'Add Inst track' },
      { id: 'snd-upload', label: 'Bring your own audio', hint: '+ Audio track uploads a file as a new lane that plays in sync with the mix. Uploads live for the session only.' },
      { id: 'snd-typing', label: 'Play notes from your keyboard', hint: 'Keys turns A–K into piano keys, with chord and arp helpers. A connected MIDI controller also plays live.', action: 'typing', actionLabel: 'Toggle Keys' },
    ],
  },
  {
    id: 'beats', title: '5 · Beats & arrangement',
    steps: [
      { id: 'beat-seq', label: 'Build a drum pattern', hint: 'Open the Step Sequencer, tap steps for kick/snare/hats, pick a preset to start, then “Add as track” renders it to a looping audio lane at your BPM.', action: 'sequencer', actionLabel: 'Open Sequencer' },
      { id: 'beat-sections', label: 'Arrange by sections', hint: 'Loaded songs show Intro/Verse/Chorus section blocks from the lyrics over the timeline — use them as your arrangement map and loop one section at a time.' },
      { id: 'beat-generate', label: 'Generate a bed to write over', hint: 'Browser → Generate makes an instrumental bed from title/style/lyrics mood. It is instrumental-only; lyrics shape the mood, they are not sung.' },
    ],
  },
  {
    id: 'record', title: '6 · Recording vocals & instruments',
    steps: [
      { id: 'rec-mic', label: 'Mic recording & takes', hint: 'Arm a track (R) or just press ● — allow mic access, count-in if you want it, sing, press ●/Space to stop. Record again to stack takes; comp by picking the take in the grid header. Takes are session-only: bounce/export to keep them.' },
      { id: 'rec-midi', label: 'Record MIDI notes', hint: 'Arm an Inst track (R), press play or ●, and play the typing keys or a connected MIDI controller — notes are captured into the piano roll (quantize setting applies).' },
      { id: 'rec-import', label: 'Import MIDI files', hint: 'Import MIDI turns a .mid file into editable Inst lanes you can quantize, transpose and bounce.' },
    ],
  },
  {
    id: 'players', title: '7 · Session players, drummer & step sequencer',
    steps: [
      { id: 'play-seq', label: 'Step sequencer is your drummer', hint: '16 steps per bar, tempo-synced, with swing from Q-Swing. Presets cover boom-bap, gospel pocket, afrobeats and four-on-the-floor starting points.', action: 'sequencer', actionLabel: 'Open Sequencer' },
      { id: 'play-session', label: 'AI session players', hint: 'Not connected yet: there is no virtual bassist/pianist following your chords. The sequencer + piano roll + generated beds cover that ground today.', notConnected: true },
    ],
  },
  {
    id: 'edit', title: '8 · Edit: trim, split, quantize, MIDI, Flex, stems',
    steps: [
      { id: 'edit-clip', label: 'Clip settings: pitch, stretch, fades, reverse', hint: 'Select a lane → Clip Settings. Pitch/stretch are rate-based (tempo and pitch move together), fades have curve shapes, reverse re-encodes the clip for the session.' },
      { id: 'edit-quantize', label: 'Quantize MIDI notes', hint: 'Inspector → Region Defaults sets ruler snap (Off/1/4/1/8/1/16). In the piano roll, Quantize 1/4 snaps note starts to the grid; ± octave transposes.', action: 'inspector', actionLabel: 'Open Inspector' },
      { id: 'edit-split', label: 'Trim / split / drag clips', hint: 'Drag a clip to move it, drag its gold edges to trim, Split cuts at the playhead, Duplicate copies it after itself. Snap keeps moves on the beat.' },
      { id: 'edit-flex', label: 'Flex time/pitch', hint: 'Not connected yet: there is no time-stretch that keeps pitch (or pitch-shift that keeps tempo). Rate-based stretch is the honest tool available.', notConnected: true },
      { id: 'edit-stem', label: 'Stem splitter', hint: 'Not connected yet: Studio cannot separate a mixed song into vocal/drums/bass stems. Export Stems exports your own lanes one by one — that part is real.', notConnected: true },
    ],
  },
  {
    id: 'mix', title: '9 · Mix: volume, pan, EQ, compression, reverb, delay, automation',
    steps: [
      { id: 'mix-levels', label: 'Balance volume & pan first', hint: 'Mixer faders set level, pan knobs place tracks left/right. Solo (S) hears one track, Mute (M) silences it. Live level meters beside each fader show real analyser peaks — keep them out of the red.', action: 'mixer', actionLabel: 'Toggle Mixer' },
      { id: 'mix-fx', label: 'Add effects in the Inspector rack', hint: 'Select a track, then add EQ/compression-style inserts, chorus, auto-pan, delay or reverb. The Plugin Builder matches words like “warm hall reverb” to real presets.', action: 'inspector', actionLabel: 'Open Inspector' },
      { id: 'mix-auto', label: 'Automate volume over time', hint: 'Automation panel: add points at the playhead for the selected track and Studio rides the fader between them — live and in the bounce. Classic move: dip the bed under the vocal, lift the chorus.' },
      { id: 'mix-master', label: 'Watch the Stereo Out', hint: 'The gold Stereo Out strip is your master. If the mix distorts, pull track faders down before touching master volume.' },
    ],
  },
  {
    id: 'export', title: '10 · Export: bounce, stems, archive',
    steps: [
      { id: 'exp-bounce', label: 'Bounce the mix', hint: 'Bounce Mix renders every audible lane — levels, pan, fades, effects, automation, MIDI preview voice — to one WAV file.', action: 'bounce', actionLabel: 'Bounce Mix' },
      { id: 'exp-stems', label: 'Export stems', hint: 'Project panel → Export Stems downloads each lane as its own WAV so another producer can remix your session.', action: 'project', actionLabel: 'Open Project' },
      { id: 'exp-archive', label: 'Archive the session', hint: 'Export the project JSON plus the bounced WAV and stems, and keep them together in one folder named with the song title and date.', action: 'project', actionLabel: 'Open Project' },
    ],
  },
];

export const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'Space', what: 'Play / pause (when not typing in a field)' },
  { keys: '1', what: 'Collapse / expand the Songwriters Cafe nav (full → icons → hidden → full)' },
  { keys: 'Shift + H', what: 'Hide the selected lane (it keeps playing)' },
  { keys: 'Shift + Alt + H', what: 'Show all hidden lanes' },
  { keys: 'A W S E D F T G Y H U J K', what: 'Musical typing piano (Keys on)' },
  { keys: 'Z / X', what: 'Musical typing octave down / up (Keys on)' },
  { keys: 'Click ruler', what: 'Move playhead (snaps to beat when Snap is on)' },
  { keys: 'Double-click MIDI strip', what: 'Open that track in the piano roll' },
];

export const GLOSSARY: { term: string; meaning: string }[] = [
  { term: 'BPM', meaning: 'Beats per minute — the tempo everything syncs to.' },
  { term: 'Bar / beat', meaning: 'A bar groups beats (4 in 4/4). The LCD reads bar.beat, e.g. 009.3.' },
  { term: 'Quantize', meaning: 'Snapping notes or clicks onto the musical grid.' },
  { term: 'Swing', meaning: 'Delaying off-beats slightly so a pattern grooves instead of marching.' },
  { term: 'Comping', meaning: 'Picking the best take for a track. In SwCafe: record stacked takes on an armed track, then choose the take in the grid header.' },
  { term: 'Stem', meaning: 'One lane exported alone (just drums, just vocal) for remixing.' },
  { term: 'Bounce', meaning: 'Rendering the whole mix down to a single audio file.' },
  { term: 'Automation', meaning: 'Volume (or other) changes drawn over time that play back by themselves.' },
  { term: 'Pan', meaning: 'Where a sound sits between left and right speakers.' },
  { term: 'Insert effect', meaning: 'An effect placed directly on one track, like reverb on the vocal only.' },
];

export const FAQ: { q: string; a: string }[] = [
  { q: 'Why does my uploaded lane vanish after reload?', a: 'Uploads are session-only files in your browser. Project save keeps the lane setup and flags the missing file so you can re-add it.' },
  { q: 'Why does stretch change the pitch too?', a: 'SwCafe stretch is rate-based, like speeding a tape. Pitch-preserving Flex-style stretch is not connected yet.' },
  { q: 'Can I record my vocal here?', a: 'Yes — press ●, allow mic access, sing over the transport. Arm a track (R) to stack takes and comp. Takes live in this session, so bounce or export stems to keep them.' },
  { q: 'How do I get my beat into the song?', a: 'Build it in the Step Sequencer at your BPM, then “Add as track” renders a looping lane you can mix, automate and bounce.' },
  { q: 'What is the difference between Bounce and Stems?', a: 'Bounce is one finished mix file. Stems are each lane alone, for remixes or another producer.' },
];

/* ---------------- Step sequencer drums (synthesized, no samples) ---------------- */

export type DrumKind = 'kick' | 'snare' | 'clap' | 'hat' | 'openhat' | 'shaker' | 'tom' | 'rim';

export const DRUM_ROWS: { kind: DrumKind; label: string }[] = [
  { kind: 'kick', label: 'Kick' },
  { kind: 'snare', label: 'Snare' },
  { kind: 'clap', label: 'Clap' },
  { kind: 'hat', label: 'Hat' },
  { kind: 'openhat', label: 'Open Hat' },
  { kind: 'shaker', label: 'Shaker' },
  { kind: 'tom', label: 'Tom' },
  { kind: 'rim', label: 'Rim' },
];

export type DrumPattern = Record<DrumKind, boolean[]>;

export const emptyPattern = (): DrumPattern => ({
  kick: Array(16).fill(false), snare: Array(16).fill(false), clap: Array(16).fill(false),
  hat: Array(16).fill(false), openhat: Array(16).fill(false), shaker: Array(16).fill(false),
  tom: Array(16).fill(false), rim: Array(16).fill(false),
});

const row = (s: string): boolean[] => s.split('').map(c => c === 'x');

export const DRUM_PRESETS: { name: string; pattern: DrumPattern }[] = [
  {
    name: 'Boom Bap',
    pattern: {
      kick: row('x.....x...x.....'), snare: row('....x.......x...'), clap: row('................'),
      hat: row('x.x.x.x.x.x.x.x.'), openhat: row('..............x.'), shaker: row('................'),
      tom: row('................'), rim: row('..x.......x.....'),
    },
  },
  {
    name: 'Gospel Pocket',
    pattern: {
      kick: row('x......x..x.....'), snare: row('....x.......x..x'), clap: row('....x.......x...'),
      hat: row('xxxxxxxxxxxxxxxx'), openhat: row('.......x........'), shaker: row('x.x.x.x.x.x.x.x.'),
      tom: row('..............xx'), rim: row('................'),
    },
  },
  {
    name: 'Afrobeats',
    pattern: {
      kick: row('x..x....x..x....'), snare: row('......x.......x.'), clap: row('................'),
      hat: row('x.xx.x.xx.xx.x.x'), openhat: row('....x.......x...'), shaker: row('xxxxxxxxxxxxxxxx'),
      tom: row('................'), rim: row('..x...x...x...x.'),
    },
  },
  {
    name: 'Four Floor',
    pattern: {
      kick: row('x...x...x...x...'), snare: row('................'), clap: row('....x.......x...'),
      hat: row('..x...x...x...x.'), openhat: row('..............x.'), shaker: row('x.x.x.x.x.x.x.x.'),
      tom: row('................'), rim: row('................'),
    },
  },
  {
    name: 'Slow Soul',
    pattern: {
      kick: row('x.........x.....'), snare: row('........x.......'), clap: row('................'),
      hat: row('x...x...x...x...'), openhat: row('................'), shaker: row('..x...x...x...x.'),
      tom: row('................'), rim: row('....x.......x...'),
    },
  },
];

const noiseBuffer = (ctx: BaseAudioContext): AudioBuffer => {
  const len = Math.floor(ctx.sampleRate * 0.5);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
};
let cachedNoise: { ctx: BaseAudioContext; buf: AudioBuffer } | null = null;
const getNoise = (ctx: BaseAudioContext): AudioBuffer => {
  if (!cachedNoise || cachedNoise.ctx !== ctx) cachedNoise = { ctx, buf: noiseBuffer(ctx) };
  return cachedNoise.buf;
};

/** Synthesize one drum hit. Works on live and offline contexts alike. */
export const playDrum = (ctx: BaseAudioContext, dest: AudioNode, kind: DrumKind, when: number, velocity = 1): void => {
  const out = ctx.createGain();
  out.gain.value = velocity;
  out.connect(dest);
  const noise = (dur: number, filterType: BiquadFilterType, freq: number, peak: number, at = when) => {
    const src = ctx.createBufferSource();
    src.buffer = getNoise(ctx);
    const f = ctx.createBiquadFilter();
    f.type = filterType; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + dur);
    src.connect(f); f.connect(g); g.connect(out);
    src.start(at); src.stop(at + dur + 0.05);
  };
  const tone = (from: number, to: number, dur: number, peak: number, type: OscillatorType = 'sine') => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, when);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), when + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    osc.connect(g); g.connect(out);
    osc.start(when); osc.stop(when + dur + 0.05);
  };
  switch (kind) {
    case 'kick': tone(150, 42, 0.24, 0.95); noise(0.03, 'highpass', 1200, 0.12); break;
    case 'snare': noise(0.16, 'bandpass', 1800, 0.55); tone(190, 120, 0.09, 0.35, 'triangle'); break;
    case 'clap':
      [0, 0.012, 0.024].forEach(off => noise(0.05, 'bandpass', 1100, 0.4, when + off));
      noise(0.22, 'bandpass', 1100, 0.3, when + 0.03);
      break;
    case 'hat': noise(0.05, 'highpass', 7500, 0.28); break;
    case 'openhat': noise(0.32, 'highpass', 7500, 0.26); break;
    case 'shaker': noise(0.09, 'highpass', 6000, 0.16); break;
    case 'tom': tone(180, 85, 0.28, 0.6); break;
    case 'rim': tone(840, 620, 0.05, 0.3, 'square'); noise(0.03, 'bandpass', 3200, 0.2); break;
  }
};

/* ---------------- Volume automation ---------------- */

export interface AutomationPoint { t: number; v: number } // seconds, volume 0..100

/** Interpolated automation volume (0..100) at time t, or null if no points. */
export const automationValueAt = (points: AutomationPoint[] | undefined, t: number): number | null => {
  if (!points || points.length === 0) return null;
  const pts = [...points].sort((a, b) => a.t - b.t);
  if (t <= pts[0].t) return pts[0].v;
  const last = pts[pts.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i].t) {
      const a = pts[i - 1]; const b = pts[i];
      const frac = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * frac;
    }
  }
  return last.v;
};
