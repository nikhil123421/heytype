/**
 * User-chosen screens (Req 31.1). Server-driven screens (lobby, arena,
 * results) come from `currentScreen` in the main store; this tiny store only
 * holds the views a Player opens by choice.
 */
import { create } from 'zustand';
import { nav } from '../copy';

export type NavView = 'landing' | 'username' | 'create_join' | 'shop' | 'stats' | 'profile';

/** Primary navigation entries (Req 31.11). */
export type NavItemId = 'play' | 'armory' | 'archive' | 'profile';

export interface NavItemDef {
  id: NavItemId;
  label: string;
  /** View opened by this entry. PLAY returns to the station (or the room screen). */
  view: NavView;
}

export const NAV_ITEMS: readonly NavItemDef[] = [
  { id: 'play', label: nav.play, view: 'landing' },
  { id: 'armory', label: nav.armory, view: 'shop' },
  { id: 'archive', label: nav.archive, view: 'stats' },
  { id: 'profile', label: nav.profile, view: 'profile' },
];

/** Views that are not part of PLAY. They may be opened from the lobby and results screens. */
const SECONDARY_VIEWS: readonly NavView[] = ['shop', 'stats', 'profile'];

export function isSecondaryView(view: NavView): boolean {
  return SECONDARY_VIEWS.includes(view);
}

/** Which primary entry is active for a view. Everything outside the secondary views belongs to PLAY. */
export function activeNavItem(view: NavView): NavItemId {
  switch (view) {
    case 'shop':
      return 'armory';
    case 'stats':
      return 'archive';
    case 'profile':
      return 'profile';
    default:
      return 'play';
  }
}

interface NavState {
  view: NavView;
  go(view: NavView): void;
}

export const useNavStore = create<NavState>()((set) => ({
  view: 'landing',
  go: (view) => set({ view }),
}));

export function resetNav(): void {
  useNavStore.setState({ view: 'landing' });
}
