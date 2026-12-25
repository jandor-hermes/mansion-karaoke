import { createRequire } from 'node:module';
import { createControlPlane, type ControlPlane } from './index.js';
import { createVkaraInnertubeSearchAdapter, type InnertubeClientLike } from './youtube-search.js';
import { canReachYouTube } from './connectivity.js';
import { createGoogleYouTubeSuggestionAdapter } from './suggest.js';
import type { SearchAdapter } from './search.js';

type YoutubeiClientConstructor = new (options: { oauth: { enabled: false } }) => InnertubeClientLike;
export type BootstrapOptions = {
  token: string;
  roomId: string;
  search?: SearchAdapter;
  youtubeiClient?: InnertubeClientLike;
  /** Startup default for Auto-KJ (KARAOKE_AUTO_KJ=off passes false). */
  autoKjEnabled?: boolean;
  /** Persisted-state file for the Auto-KJ host toggle. */
  autoKjStateFile?: string;
  /** LAN address for the join QR; defaults to the first private one found. */
  lanAddress?: string;
  /** Called whenever the player polls for commands. */
  onProviderPoll?: () => void;
};

export const YOUTUBEI_CONFIGURATION_ERROR =
  'youtubei is required for the default no-key search adapter; install youtubei or inject a search adapter';

function loadYoutubeiClient(): InnertubeClientLike {
  try {
    const require = createRequire(import.meta.url);
    const loaded = require('youtubei') as { Client?: YoutubeiClientConstructor; default?: { Client?: YoutubeiClientConstructor } };
    const Client = loaded.Client ?? loaded.default?.Client;
    if (!Client) throw new Error('youtubei Client export is missing');
    return new Client({ oauth: { enabled: false } });
  } catch (error) {
    throw new Error(YOUTUBEI_CONFIGURATION_ERROR, { cause: error });
  }
}

export function createSearchAdapter(options: Pick<BootstrapOptions, 'search' | 'youtubeiClient'> = {}): SearchAdapter {
  if (options.search) return options.search;
  return createVkaraInnertubeSearchAdapter(options.youtubeiClient ?? loadYoutubeiClient());
}

export function createBootstrappedControlPlane(options: BootstrapOptions): ControlPlane {
  return createControlPlane({ checkOnline: canReachYouTube, ...options, search: createSearchAdapter(options), suggest: createGoogleYouTubeSuggestionAdapter() });
}
