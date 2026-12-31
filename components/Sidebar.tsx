import React, { useEffect, useState } from 'react';
import {
  Home, Compass, Sparkles, SlidersHorizontal, Library, Gift, FlaskConical, Bell,
  MoreHorizontal, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft,
} from 'lucide-react';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenVoice: () => void;
}

type NavState = 'full' | 'rail' | 'hidden';
const NAV_KEY = 'swcafe-nav-collapsed-v1';

/**
 * Clean slim nav (Dec 30, 2026, per Stephen's reference photo):
 * Home / Explore / Create / Studio / Library + profile up top;
 * Earn credits / Labs / Notifications / More pinned at the bottom.
 * Every other tool lives behind More so nothing is lost, just tucked.
 *
 * Collapsible (Stephen, Dec 30, 2026): full 208px → slim icon rail →
 * fully hidden with an expand handle on the left edge. The choice is
 * remembered in localStorage. In rail mode every tool stays reachable:
 * icons carry tooltips and More opens a labelled flyout.
 */
const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, onOpenVoice }) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const [navState, setNavState] = useState<NavState>(() => {
    try {
      const saved = localStorage.getItem(NAV_KEY);
      return saved === 'rail' || saved === 'hidden' ? saved : 'full';
    } catch {
      return 'full';
    }
  });

  useEffect(() => {
    try { localStorage.setItem(NAV_KEY, navState); } catch { /* private mode */ }
    if (navState === 'hidden') setMoreOpen(false);
  }, [navState]);

  // Press "1" to collapse/expand the Songwriters Cafe nav (Stephen,
  // Dec 30, 2026): full → icon rail → hidden → full. Ignored while
  // typing in a field or with modifier keys held. "1" is not a
  // musical-typing note (A–K rows), so it still works in Studio.
  // Desktop only — App.tsx handles the mobile nav bar the same way.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '1' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!window.matchMedia('(min-width: 768px)').matches) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      setNavState(s => (s === 'full' ? 'rail' : s === 'rail' ? 'hidden' : 'full'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rail = navState === 'rail';

  const primary = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'explore', label: 'Explore', icon: Compass },
    { id: 'create', label: 'Create', icon: Sparkles },
    { id: 'studio', label: 'Studio', icon: SlidersHorizontal },
    { id: 'library', label: 'Library', icon: Library },
  ];

  const moreTools: { id: string; label: string }[] = [
    { id: '__voice', label: '🎙️ Vocal Lab — My Voices' },
    { id: 'stem-splitter', label: 'Stems' },
    { id: 'browser', label: 'Sounds / Browser' },
    { id: 'hooks', label: 'Hooks' },
    { id: 'carplay', label: 'CarPlay Mode' },
    { id: 'scenes', label: 'Scenes Studio' },
    { id: 'covers', label: 'Cover Remixes' },
    { id: 'remaster', label: 'AI Remaster' },
    { id: 'song-editor', label: 'Song Editor' },
    { id: 'production-center', label: 'Chord Studio' },
    { id: 'vision', label: 'Vision Cafe' },
    { id: 'video-editor', label: 'Video Editor' },
    { id: 'album-creator', label: 'Album Art' },
    { id: 'ai', label: 'Producer AI' },
    { id: 'radio', label: 'Radio' },
  ];

  const row = (active: boolean) =>
    rail
      ? `w-10 h-10 mx-auto flex items-center justify-center rounded-full transition-colors ${
          active ? 'bg-amber-400/15 text-amber-100' : 'text-zinc-400 hover:text-white hover:bg-white/5'
        }`
      : `w-full flex items-center gap-3 px-3.5 py-2.5 rounded-full text-sm transition-colors text-left ${
          active ? 'bg-amber-400/15 text-amber-100 font-semibold' : 'text-zinc-400 hover:text-white hover:bg-white/5'
        }`;

  const moreList = (
    <>
      {moreTools.map(t => (
        <button
          key={t.id}
          onClick={() => { setMoreOpen(false); t.id === '__voice' ? onOpenVoice() : setActiveTab(t.id); }}
          className={`w-full text-left px-3.5 py-2 rounded-full text-[13px] whitespace-nowrap transition-colors ${
            activeTab === t.id ? 'bg-amber-400/15 text-amber-100 font-semibold' : 'text-zinc-400 hover:text-white hover:bg-white/5'
          }`}
        >
          {t.label}
        </button>
      ))}
    </>
  );

  // Fully collapsed: just an expand handle on the left edge.
  if (navState === 'hidden') {
    return (
      <button
        onClick={() => setNavState('full')}
        title="Show navigation — Home, Explore, Create, Studio, Library (or press 1)"
        aria-label="Show navigation (or press 1)"
        className="hidden md:flex fixed left-0 top-1/2 -translate-y-1/2 z-[60] w-6 h-24 items-center justify-center rounded-r-xl bg-[#14110a] border border-l-0 border-amber-200/40 text-amber-300 hover:bg-amber-400/15 hover:w-7 transition-all shadow-lg shadow-black/50 cursor-pointer"
      >
        <ChevronRight size={16} />
      </button>
    );
  }

  return (
    <aside
      className={`hidden md:flex ${rail ? 'w-[60px]' : 'w-[208px]'} shrink-0 bg-[#0a0906] border-r border-amber-200/10 flex-col h-full text-zinc-300 relative z-30 transition-[width] duration-200`}
    >
      <div className={`${rail ? 'px-2' : 'px-5'} pt-6 pb-4 shrink-0 flex items-center relative z-10 ${rail ? 'flex-col gap-2' : 'justify-between'}`}>
        <button onClick={() => setActiveTab('create')} className="flex items-center gap-1.5" title="SwCafe — Songwriters Cafe">
          {rail ? (
            <span className="text-[20px] font-extrabold text-white uppercase font-['Oswald']">S</span>
          ) : (
            <span className="text-[22px] font-extrabold tracking-[0.12em] text-white uppercase font-['Oswald']">SwCafe</span>
          )}
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
        </button>
        {rail ? (
          <button
            onClick={() => setNavState('full')}
            title="Expand navigation (or press 1)"
            aria-label="Expand navigation (or press 1)"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-full border border-amber-200/25 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20 transition-colors cursor-pointer"
          >
            <ChevronRight size={18} />
          </button>
        ) : (
          <button
            onClick={() => setNavState('rail')}
            title="Collapse navigation to icons (or press 1)"
            aria-label="Collapse navigation (or press 1)"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-full border border-amber-200/25 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20 transition-colors cursor-pointer"
          >
            <ChevronLeft size={18} />
          </button>
        )}
      </div>

      <nav className={`${rail ? 'px-2' : 'px-3'} space-y-1 shrink-0`}>
        {primary.map(item => (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={row(activeTab === item.id)}
            title={rail ? item.label : undefined}
            aria-label={item.label}
          >
            <item.icon size={18} className={activeTab === item.id ? 'text-amber-300' : 'text-zinc-500'} />
            {!rail && item.label}
          </button>
        ))}
        <button
          onClick={() => setActiveTab('profile')}
          className={row(activeTab === 'profile')}
          title={rail ? 'stephenshelton — Profile' : undefined}
          aria-label="Profile"
        >
          <img
            src="https://picsum.photos/seed/stephenshelton/100/100"
            alt=""
            className="w-[18px] h-[18px] rounded-full object-cover ring-1 ring-amber-400/50"
            referrerPolicy="no-referrer"
          />
          {!rail && <span className="truncate">stephenshelton</span>}
        </button>
      </nav>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-3 py-2">
        {!rail && moreOpen && (
          <div className="space-y-0.5 border-t border-white/5 pt-2 animate-in fade-in">{moreList}</div>
        )}
      </div>

      <div className={`${rail ? 'px-2' : 'px-3'} pb-5 pt-2 space-y-1 shrink-0 border-t border-white/5`}>
        <button onClick={() => setActiveTab('notifications')} className={row(false)} title={rail ? 'Earn credits — 250' : undefined} aria-label="Earn credits">
          <Gift size={18} className="text-zinc-500" />
          {!rail && <>Earn credits<span className="ml-auto text-[11px] font-bold text-amber-300">250</span></>}
        </button>
        <button onClick={() => setActiveTab('ai')} className={row(activeTab === 'ai')} title={rail ? 'Labs' : undefined} aria-label="Labs">
          <FlaskConical size={18} className="text-zinc-500" /> {!rail && 'Labs'}
        </button>
        <button onClick={() => setActiveTab('notifications')} className={row(activeTab === 'notifications')} title={rail ? 'Notifications' : undefined} aria-label="Notifications">
          <Bell size={18} className="text-zinc-500" /> {!rail && 'Notifications'}
        </button>
        <button onClick={() => setMoreOpen(o => !o)} className={row(moreOpen)} aria-expanded={moreOpen} title={rail ? 'More tools' : undefined} aria-label="More tools">
          <MoreHorizontal size={18} className="text-zinc-500" />
          {!rail && <>More<ChevronDown size={15} className={`ml-auto transition-transform ${moreOpen ? 'rotate-180' : ''}`} /></>}
        </button>
        <button
          onClick={() => setNavState('hidden')}
          className={row(false)}
          title={rail ? 'Hide navigation completely (or press 1)' : 'Hide navigation completely (or press 1 twice)'}
          aria-label="Hide navigation completely"
        >
          <ChevronsLeft size={18} className="text-zinc-500" /> {!rail && 'Hide nav'}
        </button>
        {!rail && (
          <div className="px-3.5 pt-1.5 text-[10px] text-zinc-600">
            Press <span className="font-bold text-amber-200/80">1</span> to collapse this nav
          </div>
        )}
      </div>

      {/* Rail mode: More opens a labelled flyout so every tool stays reachable */}
      {rail && moreOpen && (
        <div className="absolute left-[64px] bottom-4 z-40 w-60 max-h-[70vh] overflow-y-auto custom-scrollbar rounded-2xl bg-[#14110a] border border-amber-200/20 shadow-2xl shadow-black/60 p-2 space-y-0.5 animate-in fade-in">
          <div className="px-3.5 py-1.5 text-[10px] font-bold tracking-[0.18em] uppercase text-amber-200/60">More tools</div>
          {moreList}
        </div>
      )}
    </aside>
  );
};

export default Sidebar;
