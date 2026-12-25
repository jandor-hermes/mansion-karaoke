import { Client } from 'youtubei';
import { createControlPlane, type ControlPlane } from './index.js';
import { createVkaraInnertubeSearchAdapter } from './youtube-search.js';
import { canReachYouTube } from './connectivity.js';
import { createGoogleYouTubeSuggestionAdapter } from './suggest.js';

export type BootstrapOptions = {
  token: string;
  roomId: string;
  /** Startup default for Auto-KJ (KARAOKE_AUTO_KJ=off passes false). */
  autoKjEnabled?: boolean;
  /** Persisted-state file for the Auto-KJ host toggle. */
  autoKjStateFile?: string;
  /** LAN address for the join QR; defaults to the first private one found. */
  lanAddress?: string;
  /** Called whenever the player polls for commands. */
  onProviderPoll?: () => void;
};

export function createBootstrappedControlPlane(options: BootstrapOptions): ControlPlane {
  const search = createVkaraInnertubeSearchAdapter(new Client({ oauth: { enabled: false } }));
  return createControlPlane({ checkOnline: canReachYouTube, ...options, search, suggest: createGoogleYouTubeSuggestionAdapter() });
}
