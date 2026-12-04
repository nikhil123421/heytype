/**
 * Primary navigation: PLAY, ARMORY, ARCHIVE, PROFILE (Req 44.24, labels may be
 * re-themed; the accessible names stay the plain labels).
 * Plain buttons so the keyboard order is the visual order. The active entry
 * carries aria-current="page", bone text and a brush-stroke underline, so the
 * state is not carried by colour alone.
 */
import { nav } from '../../copy';
import { NAV_ITEMS, activeNavItem, useNavStore } from '../../state/nav';
import { FILTER_IDS } from '../kit/SvgDefs';

export default function NavBar() {
  const view = useNavStore((s) => s.view);
  const go = useNavStore((s) => s.go);
  const active = activeNavItem(view);

  return (
    <nav aria-label={nav.label} className="w-full md:w-auto">
      <ul className="flex w-full items-stretch gap-1 md:w-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = item.id === active;
          return (
            <li key={item.id} className="flex-1 md:flex-none">
              <button
                type="button"
                aria-current={isActive ? 'page' : undefined}
                data-active={isActive ? 'true' : 'false'}
                onClick={() => go(item.view)}
                className={[
                  't-fast relative w-full rounded-sm px-3 py-2 text-center font-sans text-sm font-semibold tracking-widest focus:outline-none focus-visible:ring-2 focus-visible:ring-bone md:px-4',
                  isActive ? 'text-bone' : 'text-ash hover:bg-surface-2 hover:text-bone',
                ].join(' ')}
              >
                {item.label}
                {isActive && (
                  <svg
                    aria-hidden="true"
                    focusable="false"
                    data-testid="nav-underline"
                    viewBox="0 0 100 6"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-x-2 -bottom-0.5 h-1.5 w-[calc(100%-1rem)] text-blood-text"
                  >
                    <path
                      d="M1 3 C 20 1, 40 5, 60 3 S 90 2, 99 3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                      filter={`url(#${FILTER_IDS.brush})`}
                    />
                  </svg>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
