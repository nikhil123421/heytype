/**
 * Primary navigation: PLAY, ARMORY, ARCHIVE, PROFILE (Req 31.11).
 * Plain buttons so the keyboard order is the visual order; the active entry
 * carries aria-current="page" and an accent underline (not colour alone).
 */
import { NAV_ITEMS, activeNavItem, useNavStore } from '../../state/nav';

export default function NavBar() {
  const view = useNavStore((s) => s.view);
  const go = useNavStore((s) => s.go);
  const active = activeNavItem(view);

  return (
    <nav aria-label="Primary" className="w-full md:w-auto">
      <ul className="flex w-full items-stretch gap-1 md:w-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = item.id === active;
          return (
            <li key={item.id} className="flex-1 md:flex-none">
              <button
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => go(item.view)}
                className={[
                  't-fast w-full rounded-sm border-b-2 px-3 py-2 text-center font-display text-sm font-medium tracking-widest md:px-4',
                  isActive
                    ? 'border-accent text-accent'
                    : 'border-transparent text-ink-secondary hover:bg-raised hover:text-ink',
                ].join(' ')}
              >
                {item.label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
