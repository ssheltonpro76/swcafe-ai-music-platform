
import React, { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import Player from './components/Player';
import HomeView from './components/HomeView';
import StudioView from './components/StudioView';
import MusicAI from './components/MusicAI';
import VisionCafeView from './components/VisionCafeView';
import RadioView from './components/RadioView';
import VoiceModal from './components/VoiceModal';
import AlbumCoverCreatorView from './components/AlbumCoverCreatorView';
import VideoEditorView from './components/VideoEditorView';
import StemSplitterView from './components/StemSplitterView';
import PerformanceHubView from './components/PerformanceHubView';
import ChordWheelView from './components/ChordWheelView';
import SongEditorView from './components/SongEditorView';
import RemasterView from './components/RemasterView';
import CoversView from './components/CoversView';
import SongLibraryView from './components/SongLibraryView';
import UnifiedBrowserView from './components/UnifiedBrowserView';
import SongListView from './components/SongListView';
import CreateWorkspace, { CreateSection } from './components/CreateWorkspace';
import SwCafeScenesView from './components/SwCafeScenesView';
import ReplaceSectionView from './components/ReplaceSectionView';
import { ProfileView } from './components/ProfileView';
import { CarPlayView } from './components/CarPlayView';
import { VoicePersona, DEFAULT_PERSONAS } from './constants';
import { ChevronDown, ChevronUp } from 'lucide-react';

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState('create');
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
  const [personas, setPersonas] = useState<VoicePersona[]>([]);
  const [replaceContext, setReplaceContext] = useState<any>(null);
  const [creatorInitialData, setCreatorInitialData] = useState<any>(null);
  const [createSection, setCreateSection] = useState<CreateSection>('song');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  // Mobile nav collapses to a slim handle bar; choice is remembered.
  const [mobileNavCollapsed, setMobileNavCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem('swcafe-mobile-nav-collapsed-v1') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('swcafe-mobile-nav-collapsed-v1', mobileNavCollapsed ? '1' : '0'); } catch { /* private mode */ }
  }, [mobileNavCollapsed]);

  // Press "1" to collapse/expand the nav (Stephen, Dec 30, 2026).
  // Mobile bar here; Sidebar.tsx cycles the desktop nav the same way.
  // Ignored while typing in a field or with modifier keys held.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '1' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (window.matchMedia('(min-width: 768px)').matches) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      setMobileNavCollapsed(c => !c);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Song Creator and LyricsChujai are sections of the one Create window
  // now; legacy tab ids from other views land in the right section.
  const navigate = (tab: string) => {
    if (tab === 'song-creator') { setCreateSection('song'); setActiveTab('create'); }
    else if (tab === 'lyrics-studio' || tab === 'lyrics-chujai') { setCreateSection('lyrics'); setActiveTab('create'); }
    else setActiveTab(tab);
  };

  const [currentTrack, setCurrentTrack] = useState<{
    title: string;
    artist: string;
    cover: string;
    audioUrl?: string;
  }>({
    title: "Cosmic Waves v4",
    artist: "SwCafe AI",
    cover: "https://picsum.photos/seed/music/200/200"
  });

  const handlePlay = (title: string, artist: string, cover: string, audioUrl?: string) => {
    setCurrentTrack({ title, artist, cover, audioUrl });
  };

  useEffect(() => {
    const saved = localStorage.getItem('voicePersonas');
    if (saved) {
      setPersonas(JSON.parse(saved));
    } else {
      setPersonas(DEFAULT_PERSONAS);
      localStorage.setItem('voicePersonas', JSON.stringify(DEFAULT_PERSONAS));
    }
  }, []);

  const savePersona = (persona: VoicePersona) => {
    setPersonas(prev => {
      const exists = prev.some(p => p.id === persona.id);
      const updated = exists 
        ? prev.map(p => p.id === persona.id ? persona : p)
        : [...prev, persona];
      localStorage.setItem('voicePersonas', JSON.stringify(updated));
      return updated;
    });
  };

  const deletePersona = (id: number) => {
    const updated = personas.filter(p => p.id !== id);
    setPersonas(updated);
    localStorage.setItem('voicePersonas', JSON.stringify(updated));
  };

  const renderContent = () => {
    switch (activeTab) {
      case 'create': return (
        <CreateWorkspace
          onNavigate={navigate}
          onPlay={handlePlay}
          onOpenVoice={() => setIsVoiceModalOpen(true)}
          initialData={creatorInitialData}
          initialSection={createSection}
        />
      );
      case 'home': return <HomeView onOpenVoice={() => setIsVoiceModalOpen(true)} onNavigate={navigate} />;
      case 'explore': return <HomeView onOpenVoice={() => setIsVoiceModalOpen(true)} onNavigate={navigate} />;
      case 'profile': return <ProfileView onPlay={handlePlay} onNavigate={navigate} />;
      case 'carplay': return <CarPlayView onPlay={handlePlay} />;
      case 'studio': return <StudioView onOpenVoice={() => setIsVoiceModalOpen(true)} onPlay={handlePlay} />;
      case 'remaster': return <RemasterView />;
      case 'covers': return <CoversView />;
      case 'song-editor': return <SongEditorView />;
      case 'performance': return <PerformanceHubView />;
      case 'production-center': return <ChordWheelView />;
      case 'ai': return <MusicAI />;
      case 'vision': return <VisionCafeView />;
      case 'radio': return <RadioView />;
      case 'album-creator': return <AlbumCoverCreatorView />;
      case 'video-editor': return <VideoEditorView />;
      case 'stem-splitter': return <StemSplitterView />;
      case 'song-list': return <SongListView />;
      case 'hooks': return <StemSplitterView />;
      case 'notifications': return (
        <div className="max-w-2xl mx-auto space-y-6 text-left p-6 bg-[#131316] border border-white/5 rounded-3xl animate-in fade-in">
          <div className="flex justify-between items-center pb-4 border-b border-white/5">
            <h2 className="text-xl font-semibold tracking-tight text-white font-sans flex items-center gap-2">
              <span>🔔</span> Station Notifications
            </h2>
            <span className="text-[9px] bg-amber-500/10 text-amber-300 border border-amber-500/20 px-2 py-0.5 rounded-full font-bold font-mono">3 Alerts</span>
          </div>
          <div className="space-y-4">
            <div className="p-4 bg-[#1a1a1e] rounded-2xl border border-white/5">
              <p className="text-xs font-semibold text-white tracking-tight mb-1">🔥 Neural Core v5.5 Calibrated</p>
              <p className="text-[11px] text-zinc-400 font-sans leading-normal">SwCafe neural vocoding layers have completed fine-tuning matching stephenshelton acoustic profiles. Stems latency reduced to 12ms.</p>
            </div>
            <div className="p-4 bg-[#1a1a1e] rounded-2xl border border-white/5">
              <p className="text-xs font-semibold text-white tracking-tight mb-1">🎉 Custom Model Lab Activated</p>
              <p className="text-[11px] text-zinc-400 font-sans leading-normal">Your custom v5.5 engine training path is unlocked! Vault 6 or more tracks to begin training personalized parameters matching your signature sound.</p>
            </div>
            <div className="p-4 bg-[#1a1a1e] rounded-2xl border border-white/5">
              <p className="text-xs font-semibold text-white tracking-tight mb-1">🎙️ Vocal Persona Synced</p>
              <p className="text-[11px] text-zinc-400 font-sans leading-normal">CoPilot voice models (Duo & Solo) are calibrated natively. Launch Vocal Lab from your bottom widget tray.</p>
            </div>
          </div>
        </div>
      );
      case 'browser': return <UnifiedBrowserView onPlay={handlePlay} onNavigate={navigate} />;
      case 'library': return (
        <SongLibraryView 
          onReplaceSection={(song) => {
            setReplaceContext(song);
            setActiveTab('replace-section');
          }} 
        />
      );
      case 'scenes': return <SwCafeScenesView />;
      case 'replace-section': return replaceContext ? (
        <ReplaceSectionView 
          song={replaceContext} 
          onCancel={() => {
            setReplaceContext(null);
            setActiveTab('library');
          }}
          onConfirm={(finalData) => {
            setCreatorInitialData(finalData);
            setReplaceContext(null);
            navigate('song-creator');
          }}
        />
      ) : null;
      default: return <HomeView onOpenVoice={() => setIsVoiceModalOpen(true)} onNavigate={navigate} />;
    }
  };

  return (
    <div className="flex h-screen bg-[#0a0906] text-white overflow-hidden font-['Inter']">
      <Sidebar activeTab={activeTab} setActiveTab={navigate} onOpenVoice={() => setIsVoiceModalOpen(true)} />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {activeTab !== 'create' && activeTab !== 'studio' && (
          <header className="h-12 flex items-center justify-between px-4 md:px-8 border-b border-amber-200/10 shrink-0">
            <h2 className="font-['Oswald'] text-sm font-semibold tracking-[0.22em] uppercase text-amber-100/90">
              {activeTab === 'home' ? 'Discover' : activeTab.replace(/-/g, ' ')}
            </h2>
            <div className="flex items-center gap-3">
              <span className="hidden sm:block text-[11px] font-bold text-amber-300 bg-amber-400/10 border border-amber-400/25 px-3 py-1.5 rounded-full">250 credits</span>
              <button onClick={() => setActiveTab('profile')} className="w-8 h-8 rounded-full bg-gradient-to-tr from-amber-500 to-yellow-600" title="Profile" />
            </div>
          </header>
        )}

        {/* Mobile nav — slim primary five; More holds every other tool.
            Collapsible to a slim handle bar (choice remembered). */}
        {mobileNavCollapsed ? (
          <button
            onClick={() => setMobileNavCollapsed(false)}
            aria-label="Show navigation (or press 1)"
            title="Show navigation — Home, Explore, Create, Studio, Library (or press 1)"
            className="md:hidden shrink-0 flex items-center justify-between px-4 py-1.5 border-b border-amber-200/10 bg-[#14110a] text-amber-200"
          >
            <span className="text-[11px] font-extrabold tracking-[0.14em] uppercase font-['Oswald']">SwCafe</span>
            <span className="flex items-center gap-1 text-[11px] font-bold capitalize">
              {activeTab.replace(/-/g, ' ')} <ChevronDown size={14} />
            </span>
          </button>
        ) : (
        <nav className="md:hidden px-3 py-2 border-b border-amber-200/10 shrink-0">
          <div className="flex gap-1.5 overflow-x-auto custom-scrollbar">
            <button
              onClick={() => setMobileNavCollapsed(true)}
              aria-label="Collapse navigation (or press 1)"
              title="Collapse navigation (or press 1)"
              className="shrink-0 w-8 flex items-center justify-center rounded-full bg-white/5 text-zinc-300 border border-white/10"
            >
              <ChevronUp size={15} />
            </button>
            {[
              ['home', 'Home'], ['explore', 'Explore'], ['create', 'Create'],
              ['studio', 'Studio'], ['library', 'Library'], ['__more', mobileMoreOpen ? 'More ▴' : 'More ▾'],
            ].map(([id, label]) => (
              <button
                key={id}
                onClick={() => id === '__more' ? setMobileMoreOpen(o => !o) : navigate(id)}
                className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors ${
                  activeTab === id ? 'bg-amber-400 text-black' : 'bg-white/5 text-zinc-300 border border-white/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {mobileMoreOpen && (
            <div className="flex gap-1.5 overflow-x-auto custom-scrollbar pt-2 animate-in fade-in">
              {[
                ['__voice', '🎙️ Vocal Lab — My Voices'], ['stem-splitter', 'Stems'], ['browser', 'Sounds / Browser'],
                ['hooks', 'Hooks'], ['notifications', 'Notifications'], ['carplay', 'CarPlay'], ['scenes', 'Scenes'],
                ['covers', 'Covers'], ['remaster', 'Remaster'], ['song-editor', 'Song Editor'],
                ['production-center', 'Chord Studio'], ['vision', 'Vision Cafe'], ['video-editor', 'Video Editor'],
                ['album-creator', 'Album Art'], ['ai', 'Labs / Producer AI'], ['radio', 'Radio'], ['profile', 'stephenshelton'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => id === '__voice' ? setIsVoiceModalOpen(true) : navigate(id)}
                  className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors ${
                    activeTab === id ? 'bg-amber-400 text-black' : 'bg-white/5 text-zinc-300 border border-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </nav>
        )}

        <main className={activeTab === 'studio' ? 'flex-1 min-h-0 overflow-hidden' : 'flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 md:p-6'}>
          {renderContent()}
        </main>
        {/* Player in flow (not fixed) so it never covers Studio's mixer */}
        <Player track={currentTrack} onPlay={handlePlay} />
      </div>

      <VoiceModal 
        isOpen={isVoiceModalOpen} 
        onClose={() => setIsVoiceModalOpen(false)}
        savedPersonas={personas}
        onSave={savePersona}
        onDelete={deletePersona}
      />
    </div>
  );
};

export default App;
