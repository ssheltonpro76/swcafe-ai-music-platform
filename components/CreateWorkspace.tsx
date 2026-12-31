import React, { useEffect, useMemo, useState } from 'react';
import {
  Search, Play, Heart, Music2, Plus, Share2, ListMusic, Image as ImageIcon,
  Mic, AudioLines, Clapperboard, Disc3, ArrowLeft,
} from 'lucide-react';
import { getSavedSongsWithRecalled, SavedSong } from '../songs';
import SongCreatorView from './SongCreatorView';
import LyricsChujaiView from './LyricsChujaiView';

export type CreateSection = 'song' | 'lyrics' | 'library';

interface CreateWorkspaceProps {
  onNavigate: (tab: string) => void;
  onPlay: (title: string, artist: string, cover: string, audioUrl?: string) => void;
  onOpenVoice: () => void;
  initialData?: { lyrics: string; title: string; genre: string } | null;
  initialSection?: CreateSection;
}

const coverFor = (song: SavedSong) => `https://picsum.photos/seed/swcafe${song.coverId}/200/200`;

type ModeTab = 'songs' | 'speech' | 'sounds' | 'visuals';

/**
 * Clean three-zone Create (Dec 30, 2026, per Stephen's reference photo —
 * layout only, all SwCafe branding/tools): slim nav lives in Sidebar;
 * here a center Create panel (Songs/Speech/Sounds/Visuals, Simple/
 * Advanced, +Audio +Voice +Inspo, Lyrics box, Styles box, Create) sits
 * beside the right-hand library list (Songs/Visuals rows).
 * Simple Create hands the lyrics/styles/title into the full Song
 * Creator (Advanced) and starts generation there. LyricsChujai opens
 * from +Inspo; both full tools stay mounted so work is never lost.
 */
const CreateWorkspace: React.FC<CreateWorkspaceProps> = ({
  onNavigate, onPlay, onOpenVoice, initialData, initialSection = 'song',
}) => {
  const [view, setView] = useState<'simple' | 'advanced' | 'lyrics'>(
    initialSection === 'lyrics' ? 'lyrics' : 'simple',
  );
  const [modeTab, setModeTab] = useState<ModeTab>('songs');
  const [libTab, setLibTab] = useState<'songs' | 'visuals'>('songs');
  const [lyrics, setLyrics] = useState(initialData?.lyrics ?? '');
  const [styles, setStyles] = useState(initialData?.genre ?? '');
  const [title, setTitle] = useState(initialData?.title ?? '');
  const [songData, setSongData] = useState(initialData ?? null);
  const [generateSignal, setGenerateSignal] = useState(0);
  const [search, setSearch] = useState('');
  const [liked, setLiked] = useState<string[]>([]);
  const [songs, setSongs] = useState<SavedSong[]>([]);

  useEffect(() => {
    if (initialData) {
      setSongData(initialData);
      setLyrics(initialData.lyrics ?? '');
      setStyles(initialData.genre ?? '');
      setTitle(initialData.title ?? '');
      setView('advanced');
    }
  }, [initialData]);

  useEffect(() => {
    if (initialSection === 'lyrics') setView('lyrics');
  }, [initialSection]);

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

  const handleSimpleCreate = () => {
    setSongData({
      lyrics: lyrics.trim(),
      title: title.trim(),
      genre: styles.trim() || '90s R&B, soul',
    });
    setView('advanced');
    setGenerateSignal(n => n + 1);
  };

  const boxCls =
    'w-full bg-[#14110c] border border-white/[0.07] rounded-2xl px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-amber-400/50 transition-colors resize-none';

  const modeTabs: { id: ModeTab; label: string }[] = [
    { id: 'songs', label: 'Songs' },
    { id: 'speech', label: 'Speech' },
    { id: 'sounds', label: 'Sounds' },
    { id: 'visuals', label: 'Visuals' },
  ];

  /* ── Advanced / LyricsChujai: full tools, kept mounted ── */
  const toolsView = (
      <div className={`max-w-[1500px] mx-auto animate-in fade-in duration-300 text-left ${view === 'simple' ? 'hidden' : ''}`}>
        <div className="flex items-center gap-3 mb-4">
          <button
            onClick={() => setView('simple')}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.04] border border-white/10 text-xs font-bold text-zinc-200 hover:border-amber-400/40 hover:text-amber-200 transition-colors"
          >
            <ArrowLeft size={14} /> Simple Create
          </button>
          <div className="flex bg-black/60 border border-amber-200/10 rounded-full p-1">
            <button
              onClick={() => setView('advanced')}
              className={`px-4 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${view === 'advanced' ? 'bg-amber-400 text-black' : 'text-zinc-400 hover:text-zinc-100'}`}
            >
              Advanced · Song Creator
            </button>
            <button
              onClick={() => setView('lyrics')}
              className={`px-4 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${view === 'lyrics' ? 'bg-amber-400 text-black' : 'text-zinc-400 hover:text-zinc-100'}`}
            >
              LyricsChujai
            </button>
          </div>
        </div>
        <div className={view === 'advanced' ? '' : 'hidden'}>
          <SongCreatorView
            initialData={songData ?? undefined}
            onPlay={onPlay}
            onOpenLyricStudio={() => setView('lyrics')}
            generateSignal={generateSignal}
          />
        </div>
        <div className={view === 'lyrics' ? '' : 'hidden'}>
          <LyricsChujaiView
            onNavigate={onNavigate}
            onSendToCreator={(data) => {
              setSongData(data);
              setLyrics(data.lyrics ?? '');
              setStyles(data.genre ?? '');
              setTitle(data.title ?? '');
              setView('advanced');
            }}
          />
        </div>
      </div>
  );

  /* ── Simple: center Create panel + right library ── */
  return (
    <>
    {toolsView}
    <div className={`max-w-[1500px] mx-auto animate-in fade-in duration-300 text-left grid lg:grid-cols-[400px_minmax(0,1fr)] gap-6 items-start ${view !== 'simple' ? 'hidden' : ''}`}>
      {/* Center Create panel */}
      <section className="bg-[#0d0b08] border border-white/[0.06] rounded-3xl p-5 space-y-4 lg:sticky lg:top-0">
        <div className="flex gap-5 border-b border-white/[0.07]">
          {modeTabs.map(t => (
            <button
              key={t.id}
              onClick={() => setModeTab(t.id)}
              className={`pb-2.5 text-sm font-semibold transition-colors border-b-2 -mb-px ${
                modeTab === t.id ? 'text-white border-amber-400' : 'text-zinc-500 border-transparent hover:text-zinc-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {modeTab === 'songs' && (
          <>
            <div className="flex items-center gap-2">
              <div className="flex bg-black/60 border border-white/[0.07] rounded-full p-1">
                <span className="px-3.5 py-1 rounded-full text-[11px] font-bold bg-amber-400 text-black">Simple</span>
                <button
                  onClick={() => setView('advanced')}
                  className="px-3.5 py-1 rounded-full text-[11px] font-bold text-zinc-400 hover:text-zinc-100 transition-colors"
                >
                  Advanced
                </button>
              </div>
              <span className="ml-auto text-[11px] font-bold text-zinc-500 border border-white/10 rounded-full px-2.5 py-1">v5.5</span>
            </div>

            <div className="flex gap-2">
              <button onClick={() => onNavigate('browser')} className="flex-1 flex items-center justify-center gap-1 py-2 rounded-full bg-white/[0.04] border border-white/[0.07] text-xs font-semibold text-zinc-300 hover:border-amber-400/40 hover:text-amber-200 transition-colors">
                <Plus size={13} /> Audio
              </button>
              <button onClick={onOpenVoice} className="flex-1 flex items-center justify-center gap-1 py-2 rounded-full bg-white/[0.04] border border-white/[0.07] text-xs font-semibold text-zinc-300 hover:border-amber-400/40 hover:text-amber-200 transition-colors">
                <Plus size={13} /> Voice
              </button>
              <button onClick={() => setView('lyrics')} className="flex-1 flex items-center justify-center gap-1 py-2 rounded-full bg-white/[0.04] border border-white/[0.07] text-xs font-semibold text-zinc-300 hover:border-amber-400/40 hover:text-amber-200 transition-colors">
                <Plus size={13} /> Inspo
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-300 mb-1.5">Lyrics</label>
              <textarea
                value={lyrics}
                onChange={e => setLyrics(e.target.value)}
                rows={9}
                placeholder={'[Verse]\nWrite your lyrics here, one line at a time…\n\n[Chorus]\nLeave this empty and SwCafe writes them for you.'}
                className={boxCls}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-300 mb-1.5">Styles</label>
              <textarea
                value={styles}
                onChange={e => setStyles(e.target.value)}
                rows={2}
                placeholder="90s R&B, male, slow tempo, e-piano…"
                className={boxCls}
              />
            </div>

            <input
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="Title (optional)"
              className={`${boxCls} py-2.5`}
            />

            <button
              onClick={handleSimpleCreate}
              className="w-full py-3.5 rounded-full bg-gradient-to-r from-amber-500 to-yellow-600 text-black text-sm font-extrabold tracking-wide hover:opacity-90 transition-opacity flex items-center justify-center gap-2"
            >
              <Music2 size={16} /> Create
            </button>
            <p className="text-[11px] text-zinc-600 text-center">Create opens Advanced and starts generating with these lyrics &amp; styles.</p>
          </>
        )}

        {modeTab === 'speech' && (
          <div className="space-y-3 py-2">
            <p className="text-sm text-zinc-400 leading-relaxed">Your voices live in Vocal Lab — pick a persona, then use <span className="text-zinc-200 font-semibold">+ Voice</span> on the Songs tab.</p>
            <button onClick={onOpenVoice} className="w-full py-3 rounded-full bg-gradient-to-r from-amber-500 to-yellow-600 text-black text-sm font-extrabold hover:opacity-90 transition-opacity flex items-center justify-center gap-2">
              <Mic size={16} /> Vocal Lab — My Voices
            </button>
          </div>
        )}

        {modeTab === 'sounds' && (
          <div className="space-y-2.5 py-2">
            <p className="text-sm text-zinc-400 leading-relaxed">One-shots, loops and your whole sound library.</p>
            <button onClick={() => onNavigate('browser')} className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-sm font-semibold text-zinc-200 hover:border-amber-400/40 transition-colors">
              <Disc3 size={17} className="text-amber-400" /> Sounds / Browser
            </button>
            <button onClick={() => onNavigate('stem-splitter')} className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-sm font-semibold text-zinc-200 hover:border-amber-400/40 transition-colors">
              <AudioLines size={17} className="text-amber-400" /> Stems
            </button>
            <button onClick={() => setView('advanced')} className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-sm font-semibold text-zinc-200 hover:border-amber-400/40 transition-colors">
              <Music2 size={17} className="text-amber-400" /> Make a sound (Advanced)
            </button>
          </div>
        )}

        {modeTab === 'visuals' && (
          <div className="space-y-2.5 py-2">
            <p className="text-sm text-zinc-400 leading-relaxed">Cover art, scenes and video for your songs.</p>
            <button onClick={() => onNavigate('album-creator')} className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-sm font-semibold text-zinc-200 hover:border-amber-400/40 transition-colors">
              <ImageIcon size={17} className="text-amber-400" /> Album Art
            </button>
            <button onClick={() => onNavigate('scenes')} className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-sm font-semibold text-zinc-200 hover:border-amber-400/40 transition-colors">
              <Clapperboard size={17} className="text-amber-400" /> Scenes Studio
            </button>
            <button onClick={() => onNavigate('video-editor')} className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-sm font-semibold text-zinc-200 hover:border-amber-400/40 transition-colors">
              <Play size={17} className="text-amber-400" /> Video Editor
            </button>
          </div>
        )}
      </section>

      {/* Right library list */}
      <section className="min-w-0">
        <div className="flex items-center gap-2 mb-4">
          <div className="flex bg-black/60 border border-white/[0.07] rounded-full p-1">
            {(['songs', 'visuals'] as const).map(t => (
              <button
                key={t}
                onClick={() => setLibTab(t)}
                className={`px-4 py-1.5 rounded-full text-xs font-bold capitalize transition-all ${libTab === t ? 'bg-amber-400 text-black' : 'text-zinc-400 hover:text-zinc-100'}`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="relative flex-1 max-w-xs ml-auto">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search your songs…"
              className="w-full bg-[#14110c] border border-white/[0.07] rounded-full pl-10 pr-4 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-amber-400/50 transition-colors"
            />
          </div>
          <span className="hidden sm:flex items-center gap-1.5 text-xs font-semibold text-zinc-500"><ListMusic size={15} /> List</span>
        </div>

        {libTab === 'visuals' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
            {feed.map(song => (
              <button key={song.id} onClick={() => onPlay(song.title, 'SwCafe', coverFor(song), song.audioUrl)} className="group text-left">
                <span className="block rounded-2xl overflow-hidden border border-white/[0.06] group-hover:border-amber-400/40 transition-colors">
                  <img src={coverFor(song)} alt="" className="w-full aspect-square object-cover" />
                </span>
                <span className="block text-xs font-semibold text-zinc-200 truncate mt-2">{song.title}</span>
                <span className="block text-[11px] text-zinc-500 truncate">{song.genre}</span>
              </button>
            ))}
            {feed.length === 0 && <p className="col-span-full text-sm text-zinc-500 py-10 text-center">No visuals yet — make a song and its cover lands here.</p>}
          </div>
        ) : feed.length === 0 ? (
          <div className="border border-white/[0.06] rounded-3xl p-12 text-center space-y-3">
            <Music2 size={36} className="mx-auto text-amber-500/60" />
            <p className="text-zinc-300 font-semibold">No songs here yet</p>
            <p className="text-sm text-zinc-500">Write lyrics on the left, hit Create — it lands in this list.</p>
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.05]">
            {feed.map(song => (
              <li key={song.id} className="group flex items-center gap-4 py-3 px-2 rounded-2xl hover:bg-white/[0.03] transition-colors">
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
                  <p className="text-sm font-semibold text-zinc-100 truncate">
                    {song.title} <span className="text-[10px] font-bold text-amber-400/80 ml-1">{song.engine}</span>
                  </p>
                  <p className="text-xs text-zinc-500 truncate mt-0.5">
                    {song.genre}{song.bpm ? ` · ${song.bpm} BPM` : ''}
                  </p>
                  <p className="text-[11px] text-zinc-600 mt-1">
                    stephenshelton · {new Date(song.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
                <button
                  onClick={() => setLiked(prev => prev.includes(song.id) ? prev.filter(id => id !== song.id) : [...prev, song.id])}
                  className="shrink-0 p-1.5 hover:scale-110 transition-transform"
                  title={liked.includes(song.id) ? 'Unlike' : 'Like'}
                >
                  <Heart size={17} className={liked.includes(song.id) ? 'text-amber-400 fill-amber-400' : 'text-zinc-500'} />
                </button>
                <span className="hidden sm:flex shrink-0 items-center gap-1 text-[11px] font-semibold text-zinc-500">
                  <Share2 size={14} /> Share
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
    </>
  );
};

export default CreateWorkspace;
