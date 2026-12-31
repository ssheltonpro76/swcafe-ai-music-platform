import React, { useEffect, useMemo, useState } from 'react';
import {
  Sparkles, PenLine, SlidersHorizontal, AudioLines, Library,
  Search, Play, Heart, Music2, Wand2, Disc3,
} from 'lucide-react';
import { getSavedSongsWithRecalled, SavedSong } from '../songs';

interface CreateWorkspaceProps {
  onNavigate: (tab: string) => void;
  onPlay: (title: string, artist: string, cover: string, audioUrl?: string) => void;
  onCreate: (data: { lyrics: string; title: string; genre: string }) => void;
  onOpenVoice: () => void;
}

const STYLE_CHIPS = ['90s R&B', 'soul', 'gospel', 'hip-hop', 'afrobeats', 'cinematic'];

const coverFor = (song: SavedSong) => `https://picsum.photos/seed/swcafe${song.coverId}/200/200`;

/**
 * Suno-style workspace layout (inspiration only): a create panel on the
 * left, the library feed in the center, and the app Player fixed at the
 * bottom. Everything here drives Stephen's existing tools — Create hands
 * the filled-in prompt to SongCreatorView, the feed reads the real saved
 * library, and rows play through the bottom player.
 */
const CreateWorkspace: React.FC<CreateWorkspaceProps> = ({ onNavigate, onPlay, onCreate, onOpenVoice }) => {
  const [mode, setMode] = useState<'simple' | 'custom'>('simple');
  const [prompt, setPrompt] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [style, setStyle] = useState('');
  const [title, setTitle] = useState('');
  const [instrumental, setInstrumental] = useState(false);
  const [search, setSearch] = useState('');
  const [liked, setLiked] = useState<string[]>([]);
  const [songs, setSongs] = useState<SavedSong[]>([]);

  useEffect(() => {
    const load = () => setSongs(getSavedSongsWithRecalled());
    load();
    window.addEventListener('swcafe_library_updated', load);
    return () => window.removeEventListener('swcafe_library_updated', load);
  }, []);

  const feed = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(s =>
      s.title.toLowerCase().includes(q) || s.genre.toLowerCase().includes(q));
  }, [songs, search]);

  const handleCreate = () => {
    const body = instrumental
      ? '[Instrumental]'
      : mode === 'custom'
        ? lyrics
        : prompt;
    onCreate({
      lyrics: body,
      title: title.trim() || (mode === 'simple' ? prompt.slice(0, 48) : ''),
      genre: style.trim() || 'R&B, soul',
    });
  };

  const tools = [
    { id: 'lyrics-studio', label: 'LyricsChujai', icon: PenLine },
    { id: 'studio', label: 'Studio', icon: SlidersHorizontal },
    { id: 'stem-splitter', label: 'Stems', icon: AudioLines },
    { id: 'browser', label: 'Sounds / Browser', icon: Disc3 },
    { id: 'library', label: 'Library', icon: Library },
  ];

  const inputCls =
    'w-full bg-[#171410] border border-amber-200/10 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-amber-400/50 transition-colors';

  return (
    <div className="flex flex-col lg:flex-row gap-5 items-start max-w-[1500px] mx-auto animate-in fade-in duration-500">
      {/* ── Left: create panel ─────────────────────────────────────── */}
      <section className="w-full lg:w-[360px] lg:sticky lg:top-0 shrink-0 bg-[#100e0a] border border-amber-200/10 rounded-3xl p-5 space-y-4 text-left shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="font-['Oswald'] text-lg tracking-[0.18em] uppercase text-amber-100">Create</h2>
          <div className="flex bg-black/60 border border-amber-200/10 rounded-full p-1">
            {(['simple', 'custom'] as const).map(m => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`px-3.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${
                  mode === m ? 'bg-amber-400 text-black' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {mode === 'simple' ? (
          <div>
            <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Song description</label>
            <textarea
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              rows={5}
              placeholder="A soulful 90s R&B ballad about coming home to the one you love…"
              className={`${inputCls} mt-1.5 resize-none leading-relaxed`}
            />
          </div>
        ) : (
          <div>
            <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Lyrics</label>
            <textarea
              value={lyrics}
              onChange={e => setLyrics(e.target.value)}
              rows={7}
              placeholder={'[Verse 1]\nWrite it here, or open LyricsChujai below…'}
              className={`${inputCls} mt-1.5 resize-none leading-relaxed`}
              disabled={instrumental}
            />
            <div className="text-right text-[10px] text-zinc-600 mt-1">{lyrics.length} characters</div>
          </div>
        )}

        <div>
          <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Style of music</label>
          <input
            value={style}
            onChange={e => setStyle(e.target.value)}
            placeholder="90s R&B, warm Rhodes, live bass, male tenor"
            className={`${inputCls} mt-1.5`}
          />
          <div className="flex flex-wrap gap-1.5 mt-2">
            {STYLE_CHIPS.map(chip => (
              <button
                key={chip}
                onClick={() => setStyle(s => (s ? `${s}, ${chip}` : chip))}
                className="text-[11px] px-2.5 py-1 rounded-full bg-white/5 border border-amber-200/10 text-zinc-300 hover:border-amber-400/50 hover:text-amber-200 transition-colors"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Title</label>
          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Name your song"
            className={`${inputCls} mt-1.5`}
          />
        </div>

        <label className="flex items-center justify-between cursor-pointer select-none">
          <span className="text-sm text-zinc-300 font-medium">Instrumental</span>
          <button
            role="switch"
            aria-checked={instrumental}
            onClick={() => setInstrumental(v => !v)}
            className={`w-11 h-6 rounded-full transition-colors relative ${instrumental ? 'bg-amber-400' : 'bg-zinc-700'}`}
          >
            <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-black transition-all ${instrumental ? 'left-[22px]' : 'left-0.5 bg-zinc-300'}`} />
          </button>
        </label>

        <button
          onClick={handleCreate}
          className="w-full bg-gradient-to-r from-amber-300 to-yellow-600 text-black font-black py-3.5 rounded-full text-sm uppercase tracking-widest hover:brightness-110 active:scale-[0.99] transition-all shadow-[0_8px_30px_rgba(212,175,55,0.25)] flex items-center justify-center gap-2"
        >
          <Sparkles size={16} /> Create
        </button>
        <p className="text-[11px] text-zinc-500 text-center leading-relaxed">
          Opens your Creator with this filled in, ready to generate.
        </p>

        <div className="pt-3 border-t border-amber-200/10">
          <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-2">Your tools</p>
          <div className="grid grid-cols-2 gap-1.5">
            {tools.map(t => (
              <button
                key={t.id}
                onClick={() => onNavigate(t.id)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/5 text-[13px] font-semibold text-zinc-300 hover:text-amber-200 hover:border-amber-400/40 transition-colors text-left"
              >
                <t.icon size={15} className="text-amber-400 shrink-0" /> {t.label}
              </button>
            ))}
            <button
              onClick={onOpenVoice}
              className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/5 text-[13px] font-semibold text-zinc-300 hover:text-amber-200 hover:border-amber-400/40 transition-colors text-left"
            >
              <Wand2 size={15} className="text-amber-400 shrink-0" /> Vocal Lab
            </button>
          </div>
        </div>
      </section>

      {/* ── Center: library feed ───────────────────────────────────── */}
      <section className="flex-1 min-w-0 w-full text-left">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
          <h2 className="font-['Oswald'] text-lg tracking-[0.18em] uppercase text-amber-100 shrink-0">Your Library</h2>
          <div className="relative flex-1 max-w-md sm:ml-auto">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search your songs…"
              className={`${inputCls} pl-10 rounded-full`}
            />
          </div>
        </div>

        {feed.length === 0 ? (
          <div className="bg-[#100e0a] border border-amber-200/10 rounded-3xl p-12 text-center space-y-3">
            <Music2 size={36} className="mx-auto text-amber-500/60" />
            <p className="text-zinc-300 font-semibold">No songs here yet</p>
            <p className="text-sm text-zinc-500">Describe a song on the left and hit Create — it lands in this feed.</p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {feed.map(song => (
              <li
                key={song.id}
                className="group flex items-center gap-4 bg-[#100e0a]/80 hover:bg-[#171410] border border-white/5 hover:border-amber-400/25 rounded-2xl px-3.5 py-3 transition-colors"
              >
                <button
                  onClick={() => onPlay(song.title, 'SwCafe', coverFor(song), song.audioUrl)}
                  className="relative shrink-0 rounded-xl overflow-hidden"
                  title={song.audioUrl ? `Play ${song.title}` : 'No audio file on this one yet'}
                >
                  <img src={coverFor(song)} alt="" className="w-14 h-14 object-cover" />
                  <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <Play size={20} className="text-amber-300 fill-amber-300" />
                  </span>
                </button>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-zinc-100 truncate">{song.title}</p>
                  <p className="text-xs text-zinc-500 truncate mt-0.5">
                    {song.genre}{song.bpm ? ` · ${song.bpm} BPM` : ''} · {song.engine}
                  </p>
                </div>
                <span className="hidden md:block text-[11px] text-zinc-600 shrink-0">
                  {new Date(song.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
                <button
                  onClick={() => setLiked(prev => prev.includes(song.id) ? prev.filter(id => id !== song.id) : [...prev, song.id])}
                  className="shrink-0 p-1.5 hover:scale-110 transition-transform"
                  title={liked.includes(song.id) ? 'Unlike' : 'Like'}
                >
                  <Heart size={17} className={liked.includes(song.id) ? 'text-amber-400 fill-amber-400' : 'text-zinc-500'} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default CreateWorkspace;
