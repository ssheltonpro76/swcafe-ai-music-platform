/**
 * SwCafe Studio — third-party web plugin host (WAM).
 *
 * What this is: a host for Web Audio Modules (WAM 2.0-style plugins) —
 * JavaScript/WebAssembly audio plugins loaded by URL as ES modules,
 * inserted into a track's effects chain, with preset state save/restore.
 *
 * Honest limits (mirrored in the UI):
 * - Native VST / AU / AAX plugins CANNOT run in a browser. They are
 *   compiled binaries for desktop DAWs. Only web plugins (WAM) can load
 *   here. There is no way around that inside a web page.
 * - Loading a plugin URL runs that site's code in this page. Only add
 *   URLs from sources you trust.
 * - WAM inserts are live-only: they are not rendered into Bounce Mix
 *   (offline rendering of third-party worklet plugins is not reliable),
 *   so bounce a track with WAM inserts by recording/printing it first,
 *   or accept the bounce without them. The UI says this plainly.
 * - Plugin GUIs: if a plugin exposes createGui(), Studio can open it in
 *   a panel; otherwise parameters are controlled from the plugin's own
 *   state/presets. Not every WAM ships a GUI element.
 */

export interface WamLibraryEntry { id: string; name: string; url: string; addedAt: number }
export interface WamInsert {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  /** Saved plugin state (from audioNode.getState), JSON-serializable. */
  state?: unknown;
}
export interface WamPreset { id: string; name: string; url: string; state: unknown; savedAt: number }

const LIB_KEY = 'swcafe-wam-library-v1';
const PRESET_KEY = 'swcafe-wam-presets-v1';

export function loadWamLibrary(): WamLibraryEntry[] {
  try { return JSON.parse(localStorage.getItem(LIB_KEY) || '[]'); } catch { return []; }
}
export function saveWamLibrary(list: WamLibraryEntry[]): void {
  try { localStorage.setItem(LIB_KEY, JSON.stringify(list)); } catch { /* storage full */ }
}
export function loadWamPresets(): WamPreset[] {
  try { return JSON.parse(localStorage.getItem(PRESET_KEY) || '[]'); } catch { return []; }
}
export function saveWamPresets(list: WamPreset[]): void {
  try { localStorage.setItem(PRESET_KEY, JSON.stringify(list)); } catch { /* storage full */ }
}

/** A few well-known public WAM examples Stephen can try without hunting URLs. */
export const WAM_EXAMPLES: { name: string; url: string; note: string }[] = [
  {
    name: 'WAM Example — Ping Pong Delay',
    url: 'https://www.webaudiomodules.com/community/plugins/burns-audio/pingpongdelay/index.js',
    note: 'Community WAM example. If it fails to load, the host site may be down or blocking cross-origin loads.',
  },
  {
    name: 'WAM Example — Simple EQ',
    url: 'https://www.webaudiomodules.com/community/plugins/burns-audio/simpleeq/index.js',
    note: 'Community WAM example EQ.',
  },
];

interface WamInstanceLike {
  audioNode: AudioNode & {
    getState?: () => Promise<unknown> | unknown;
    setState?: (state: unknown) => Promise<void> | void;
    getParameterInfo?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
    destroy?: () => void;
  };
  createGui?: () => Promise<HTMLElement> | HTMLElement;
  destroy?: () => void;
  name?: string;
}

export interface LoadedWam {
  instance: WamInstanceLike;
  node: AudioNode;
  getState: () => Promise<unknown>;
  setState: (state: unknown) => Promise<void>;
  createGui: (() => Promise<HTMLElement>) | null;
  destroy: () => void;
}

let hostGroupId: string | null = null;

/**
 * Load a WAM plugin module by URL and instantiate it on this context.
 * Supports the standard WAM 2.0 shape: default export class with
 * static createInstance(groupId, audioContext) returning an instance
 * with an .audioNode. Some modules export a factory function instead —
 * both are tried, and failures surface as readable errors.
 */
export async function loadWamPlugin(ctx: AudioContext, url: string): Promise<LoadedWam> {
  const clean = url.trim();
  if (!/^https:\/\//i.test(clean)) {
    throw new Error('Plugin URL must start with https:// (browsers block insecure plugin code).');
  }
  if (!hostGroupId) hostGroupId = `swcafe-${Math.random().toString(36).slice(2, 10)}`;
  let mod: Record<string, unknown>;
  try {
    // Runtime URL chosen by the user — intentionally not bundled.
    mod = await import(/* @vite-ignore */ clean) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Could not load plugin code from that URL (${err instanceof Error ? err.message : 'network/CORS error'}). The site must serve the module with CORS headers.`);
  }
  const candidate = (mod.default ?? mod.WebAudioModule ?? mod.createInstance) as unknown;
  let instance: WamInstanceLike | null = null;
  try {
    const c = candidate as { createInstance?: (g: string, c2: AudioContext) => Promise<WamInstanceLike> };
    if (c && typeof c.createInstance === 'function') {
      instance = await c.createInstance(hostGroupId, ctx);
    } else if (typeof candidate === 'function') {
      const fn = candidate as (g: string, c2: AudioContext) => Promise<WamInstanceLike>;
      instance = await fn(hostGroupId, ctx);
    }
  } catch (err) {
    throw new Error(`Plugin loaded but would not start (${err instanceof Error ? err.message : 'unknown error'}). It may need a different WAM host version.`);
  }
  if (!instance || !instance.audioNode || typeof (instance.audioNode as AudioNode).connect !== 'function') {
    throw new Error('That module loaded, but it is not a WAM audio plugin (no audioNode). Check the URL points at the plugin entry module.');
  }
  const inst = instance;
  return {
    instance: inst,
    node: inst.audioNode,
    getState: async () => {
      if (typeof inst.audioNode.getState === 'function') return inst.audioNode.getState();
      return null;
    },
    setState: async (state: unknown) => {
      if (state != null && typeof inst.audioNode.setState === 'function') await inst.audioNode.setState(state);
    },
    createGui: typeof inst.createGui === 'function'
      ? async () => inst.createGui!()
      : null,
    destroy: () => {
      try { inst.audioNode.disconnect(); } catch { /* noop */ }
      try { inst.audioNode.destroy?.(); } catch { /* noop */ }
      try { inst.destroy?.(); } catch { /* noop */ }
    },
  };
}
