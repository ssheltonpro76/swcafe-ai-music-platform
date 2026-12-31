import React, { useState } from 'react';
import { Home, Compass, Sparkles, SlidersHorizontal, Library, Gift, FlaskConical, Bell, MoreHorizontal, ChevronDown } from 'lucide-react';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenVoice: () => void;
}

/**
 * Clean slim nav (Dec 30, 2026, per Stephen's reference photo):
 * Home / Explore / Create / Studio / Library + profile up top;
 * Earn credits / Labs / Notifications / More pinned at the bottom.
 * Every other tool lives behind More so nothing is lost, just tucked.
 */
const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, onOpenVoice }) => {
  const [moreOpen, setMoreOpen] = useState(false);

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
    `w-full flex items-center gap-3 px-3.5 py-2.5 rounded-full text-sm transition-colors text-left ${
      active ? 'bg-amber-400/15 text-amber-100 font-semibold' : 'text-zinc-400 hover:text-white hover:bg-white/5'
    }`;

  return (
    <aside className="hidden md:flex w-[208px] shrink-0 bg-[#0a0906] border-r border-amber-200/10 flex-col h-full text-zinc-300">
      <div className="px-5 pt-6 pb-4 shrink-0">
        <button onClick={() => setActiveTab('create')} className="flex items-center gap-1.5" title="SwCafe — Songwriters Cafe">
          <span className="text-[22px] font-extrabold tracking-[0.12em] text-white uppercase font-['Oswald']">SwCafe</span>
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
        </button>
      </div>

      <nav className="px-3 space-y-1 shrink-0">
        {primary.map(item => (
          <button key={item.id} onClick={() => setActiveTab(item.id)} className={row(activeTab === item.id)}>
            <item.icon size={18} className={activeTab === item.id ? 'text-amber-300' : 'text-zinc-500'} />
            {item.label}
          </button>
        ))}
        <button onClick={() => setActiveTab('profile')} className={row(activeTab === 'profile')}>
          <img
            src="https://picsum.photos/seed/stephenshelton/100/100"
            alt=""
            className="w-[18px] h-[18px] rounded-full object-cover ring-1 ring-amber-400/50"
            referrerPolicy="no-referrer"
          />
          <span className="truncate">stephenshelton</span>
        </button>
      </nav>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-3 py-2">
        {moreOpen && (
          <div className="space-y-0.5 border-t border-white/5 pt-2 animate-in fade-in">
            {moreTools.map(t => (
              <button
                key={t.id}
                onClick={() => (t.id === '__voice' ? onOpenVoice() : setActiveTab(t.id))}
                className={`w-full text-left px-3.5 py-2 rounded-full text-[13px] transition-colors ${
                  activeTab === t.id ? 'bg-amber-400/15 text-amber-100 font-semibold' : 'text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="px-3 pb-5 pt-2 space-y-1 shrink-0 border-t border-white/5">
        <button onClick={() => setActiveTab('notifications')} className={row(false)}>
          <Gift size={18} className="text-zinc-500" /> Earn credits
          <span className="ml-auto text-[11px] font-bold text-amber-300">250</span>
        </button>
        <button onClick={() => setActiveTab('ai')} className={row(activeTab === 'ai')}>
          <FlaskConical size={18} className="text-zinc-500" /> Labs
        </button>
        <button onClick={() => setActiveTab('notifications')} className={row(activeTab === 'notifications')}>
          <Bell size={18} className="text-zinc-500" /> Notifications
        </button>
        <button onClick={() => setMoreOpen(o => !o)} className={row(moreOpen)} aria-expanded={moreOpen}>
          <MoreHorizontal size={18} className="text-zinc-500" /> More
          <ChevronDown size={15} className={`ml-auto transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;
