import React, { useEffect, useMemo, useState } from 'react';
import {
  Sparkles, PenLine, SlidersHorizontal, AudioLines, Library,
  Search, Play, Heart, Music2, Wand2, Disc3,
} from 'lucide-react';
import { getSavedSongsWithRecalled, SavedSong } from '../songs';
import SongCreatorView from './SongCreatorView';
import LyricsChujaiView from './LyricsChujaiView';

export type CreateSection = 'song' | 'lyrics' | 'library';

interface CreateWorkspaceProps {
  onNavigate: (tab: string) => void;
  onPlay: (title: string, artist: string, cover: string, audioUrl?: string) => void;
  onOpenVoice: () => void;
  /** Prefill handed in from elsewhere (e.g. Replace Section). */
  initialData?: { lyrics: string; title: string; genre: string } | null;
  /** Which part of the combined window to open on. */
  initialSection?: CreateSection;
}

const coverFor = (song: SavedSong) => `https://picsum.photos/seed/swcafe${song.coverId}/200/200`;

/**
 * One combined Create window (Dec 30, 2026): Song Creator and
 * LyricsChujai live here as sections of the same window instead of
 * separate windows with overlapping title / style / lyrics fields.
 * The old duplicate simple-create panel is gone — Song Creator is the
 * one place those fields live. Lyrics written in LyricsChujai flow
 * straight into the Song section, prefilled. Both tools stay mounted
 * (hidden, not unmounted) so switching sections never loses work.
 * Your Library feed is the third section.
 */
const CreateWorkspace: React.FC<CreateWorkspaceProps> = ({
  onNavigate, onPlay, onOpenVoice, initialData, initialSection = 'song',
}) => {
  const [section, setSection] = useState<CreateSection>(initialSection);
  const [songData, setSongData] = useState(initialData ?? null);
  const [search, setSearch] = useState('');
  const [liked, setLiked] = useState<string[]>([]);
  const [songs, setSongs] = useState<SavedSong[]>([]);

  // New prefill from outside (Replace Section, deep links) → Song section.
  useEffect(() => {
    if (initialData) {
      setSongData(initialData);
      setSection('song');
    }
  }, [initialData]);

  useEffect(() => { setSection(initialSection); }, [initialSection]);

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

  const sections: { id: CreateSection; label: string; icon: React.ElementType }[] = [
    { id: 'song', label: 'Create Song', icon: Sparkles },
    { id: 'lyrics', label: 'LyricsChujai', icon: PenLine },
    { id: 'library', label: 'Your Library', icon: Library },
  ];

  const tools = [
    { id: 'studio', label: 'Studio', icon: SlidersHorizontal },
    { id: 'stem-splitter', label: 'Stems', icon: AudioLines },
    { id: 'browser', label: 'Sounds / Browser', icon: Disc3 },
  ];

  const inputCls =
    'w-full bg-[#171410] border border-amber-200/10 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-amber-400/50 transition-colors';

  return (
    <div className="max-w-[1500px] mx-auto animate-in fade-in duration-500 text-left">
      {/* ── Combined window header: one Create, three sections ─────── */}
      <div className="flex flex-col md:flex-row md:items-center gap-3 mb-5">
        <h2 className="font-['Oswald'] text-lg tracking-[0.18em] uppercase text-amber-100 shrink-0">Create</h2>
        <div className="flex bg-black/60 border border-amber-200/10 rounded-full p-1 self-start">
          {sections.map(s => (
            <button
              key={s.id}
              onClick={() => setSection(s.id)}
              className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${
                section === s.id ? 'bg-amber-400 text-black' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <s.icon size={13} /> {s.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5 md:ml-auto">
          {tools.map(t => (
            <button
              key={t.id}
              onClick={() => onNavigate(t.id)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/[0.03] border border-white/5 text-[12px] font-semibold text-zinc-300 hover:text-amber-200 hover:border-amber-400/40 transition-colors"
            >
              <t.icon size={14} className="text-amber-400" /> {t.label}
            </button>
          ))}
          <button
            onClick={onOpenVoice}
            className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/[0.03] border border-white/5 text-[12px] font-semibold text-zinc-300 hover:text-amber-200 hover:border-amber-400/40 transition-colors"
          >
            <Wand2 size={14} className="text-amber-400" /> Vocal Lab
          </button>
        </div>
      </div>

      {/* ── Song Creator (full tool, kept mounted) ─────────────────── */}
      <div className={section === 'song' ? '' : 'hidden'}>
        <SongCreatorView
          initialData={songData ?? undefined}
          onPlay={onPlay}
          onOpenLyricStudio={() => setSection('lyrics')}
        />
      </div>

      {/* ── LyricsChujai (full tool, kept mounted) ─────────────────── */}
      <div className={section === 'lyrics' ? '' : 'hidden'}>
        <LyricsChujaiView
          onNavigate={onNavigate}
          onSendToCreator={(data) => {
            setSongData(data);
            setSection('song');
          }}
        />
      </div>

      {/* ── Your Library feed ──────────────────────────────────────── */}
      <section className={section === 'library' ? '' : 'hidden'}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
          <h3 className="font-['Oswald'] text-base tracking-[0.18em] uppercase text-amber-100 shrink-0">Your Library</h3>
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
            <p className="text-sm text-zinc-500">Make one in Create Song — it lands in this feed.</p>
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
