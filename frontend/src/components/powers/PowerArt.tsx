/**
 * Original inline SVG card art, one flat hand-authored illustration per Power
 * (Req 45.38, 46). Each has its own silhouette so it reads at 32 to 112 px. Fills
 * come from the RED ROOM palette only (ink, surfaces, bone, ash, blood, maroon);
 * no raster asset, no third-party artwork, nothing for the removed Flip or Fog Powers.
 */
import { useId, type ReactElement, type ReactNode } from 'react';
import { palette as C } from '../../theme/palette';
import type { Power } from '../../types/domain';

type Drawing = (clipId: string) => ReactNode;

const DRAW: Record<Power, Drawing> = {
  // A pale hand whose fingertips shed square "phantom" placeholders.
  PHANTOM_FINGERS: () => (
    <>
      <path d="M19 36h26v8a11 11 0 0 1-11 11h-4a11 11 0 0 1-11-11z" fill={C.bone} />
      <rect x="19" y="16" width="6" height="24" rx="3" fill={C.bone} />
      <rect x="26" y="10" width="6" height="30" rx="3" fill={C.bone} />
      <rect x="33" y="12" width="6" height="28" rx="3" fill={C.bone} />
      <rect x="40" y="19" width="5.5" height="21" rx="2.75" fill={C.bone} />
      <path d="M19 41l-9-7a3 3 0 0 0-4 4l11 14z" fill={C.bone} />
      <rect x="25" y="3" width="4" height="4" fill={C.blood} />
      <rect x="32" y="4" width="4" height="4" fill={C.blood} opacity=".75" />
      <rect x="39" y="9" width="4" height="4" fill={C.blood} opacity=".55" />
      <rect x="18" y="9" width="4" height="4" fill={C.blood} opacity=".4" />
      <path d="M24 44h16" stroke={C.ash} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  // A lit disc with the caret in it; the text outside the disc sinks into dark.
  SHADOW_FLICKER: (id) => (
    <>
      <defs>
        <clipPath id={id}>
          <circle cx="32" cy="32" r="19" />
        </clipPath>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="7" fill={C.maroon} />
      <g fill={C.surface3}>
        <rect x="8" y="16" width="48" height="4" rx="2" />
        <rect x="8" y="26" width="48" height="4" rx="2" />
        <rect x="8" y="36" width="48" height="4" rx="2" />
        <rect x="8" y="46" width="48" height="4" rx="2" />
      </g>
      <circle cx="32" cy="32" r="19" fill={C.bone} />
      <g clipPath={`url(#${id})`} fill={C.ash}>
        <rect x="8" y="16" width="48" height="4" rx="2" />
        <rect x="8" y="26" width="48" height="4" rx="2" />
        <rect x="8" y="36" width="48" height="4" rx="2" />
        <rect x="8" y="46" width="48" height="4" rx="2" />
      </g>
      <rect x="30" y="21" width="4" height="22" fill={C.blood} />
      <circle cx="32" cy="32" r="19" fill="none" stroke={C.ink} strokeWidth="2" />
    </>
  ),
  // The Shift key: a hollow up-arrow on a keycap, one blood bar of capitals beneath.
  SUDDEN_SHIFT: () => (
    <>
      <rect x="6" y="6" width="52" height="52" rx="9" fill={C.surface3} stroke={C.bone} strokeWidth="2.5" />
      <path d="M32 13L51 33H40v13H24V33H13z" fill={C.bone} />
      <path d="M32 21L42 31h-5v11h-10V31h-5z" fill={C.ink} />
      <rect x="22" y="50" width="20" height="3.5" rx="1.75" fill={C.blood} />
    </>
  ),
  // Two coffin nails driven side by side: the key struck twice.
  DOUBLE_TAP_CURSE: () => (
    <>
      <rect x="6" y="5" width="22" height="8" rx="2.5" fill={C.blood} />
      <path d="M14 13h6l-3 44z" fill={C.blood} />
      <rect x="34" y="5" width="22" height="8" rx="2.5" fill={C.bone} />
      <path d="M42 13h6l-3 44z" fill={C.bone} />
      <path d="M4 62h26M32 62h28" stroke={C.maroon} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  // A cracked hand mirror: bone glass on one side, blood reflection on the other.
  MIRROR_CURSE: () => (
    <>
      <rect x="28" y="48" width="8" height="12" rx="2.5" fill={C.ash} />
      <path d="M32 4a18 22 0 0 0 0 44z" fill={C.bone} />
      <path d="M32 4a18 22 0 0 1 0 44z" fill={C.blood} />
      <ellipse cx="32" cy="26" rx="18" ry="22" fill="none" stroke={C.ash} strokeWidth="4" />
      <path d="M32 4l-4 11 7 10-6 10 4 13" fill="none" stroke={C.ink} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
    </>
  ),
  // The Backspace key struck out by a blood bar.
  BACKSPACE_BAN: () => (
    <>
      <path d="M4 32L19 13h39v38H19z" fill={C.bone} />
      <path d="M31 24l16 16M47 24L31 40" stroke={C.ink} strokeWidth="4.5" strokeLinecap="round" />
      <path d="M10 55L54 9" stroke={C.ink} strokeWidth="11" strokeLinecap="round" />
      <path d="M10 55L54 9" stroke={C.blood} strokeWidth="6.5" strokeLinecap="round" />
    </>
  ),
  // A cross in a blood halo with rays: the curse leaves.
  EXORCISM: () => (
    <>
      <circle cx="32" cy="25" r="17" fill="none" stroke={C.blood} strokeWidth="4" />
      <path
        d="M7 9l7 5M5 25h8M7 41l7-5M57 9l-7 5M59 25h-8M57 41l-7-5"
        stroke={C.blood}
        strokeWidth="3"
        strokeLinecap="round"
      />
      <rect x="28" y="6" width="8" height="54" rx="1.5" fill={C.bone} />
      <rect x="15" y="19" width="34" height="8" rx="1.5" fill={C.bone} />
      <rect x="28" y="19" width="8" height="8" fill={C.blood} />
    </>
  ),
  // A heater shield, blood field, bone cross-bars and rivets.
  IRON_WILL: () => (
    <>
      <path d="M32 3l25 8v19c0 17-12 27-25 31C19 57 7 47 7 30V11z" fill={C.bone} />
      <path d="M32 10l18 6v14c0 12-8 20-18 24-10-4-18-12-18-24V16z" fill={C.blood} />
      <rect x="29" y="12" width="6" height="42" fill={C.bone} />
      <rect x="16" y="25" width="32" height="6" fill={C.bone} />
      <circle cx="16" cy="15" r="2.2" fill={C.ink} />
      <circle cx="48" cy="15" r="2.2" fill={C.ink} />
    </>
  ),
  // A drop of blood and the coin that pays for it.
  BLOOD_TAX: () => (
    <>
      <path d="M28 3c10 14 19 24 19 36a19 19 0 0 1-38 0C9 27 18 17 28 3z" fill={C.blood} />
      <path d="M17 38a11 11 0 0 0 7 10" fill="none" stroke={C.bone} strokeWidth="2.5" strokeLinecap="round" opacity=".7" />
      <circle cx="46" cy="46" r="13" fill={C.bone} stroke={C.ink} strokeWidth="2.5" />
      <circle cx="46" cy="46" r="8.5" fill="none" stroke={C.ash} strokeWidth="1.8" />
      <path d="M46 40c3 4 4.5 5.5 4.5 7.5a4.5 4.5 0 0 1-9 0c0-2 1.5-3.5 4.5-7.5z" fill={C.blood} />
    </>
  ),
  // A loaded syringe with a blood bolt: instant correction, momentum kept.
  ADRENALINE_RUSH: () => (
    <>
      <path d="M17 4L8 20h7l-3 14 13-19h-8z" fill={C.blood} />
      <g transform="rotate(-40 34 36)">
        <rect x="2" y="29" width="5" height="14" rx="1.5" fill={C.ash} />
        <rect x="7" y="34" width="12" height="4" fill={C.ash} />
        <rect x="18" y="26" width="4" height="20" rx="1.5" fill={C.bone} />
        <rect x="22" y="30" width="30" height="12" rx="2" fill={C.bone} />
        <rect x="24" y="32" width="19" height="8" fill={C.blood} />
        <path d="M30 30v4M36 30v4M42 30v4" stroke={C.ink} strokeWidth="1.6" />
        <rect x="52" y="35" width="10" height="2" fill={C.ash} />
      </g>
    </>
  ),
  // A horizontal horizon mirror splitting an upright bone glyph above from its inverted blood reflection below.
  INVERT_CURSE: () => (
    <>
      <path d="M12 10h40L44 26H20z" fill={C.bone} />
      <path d="M12 54h40L44 38H20z" fill={C.blood} />
      <rect x="6" y="30" width="52" height="4" rx="2" fill={C.ash} />
      <path d="M32 6v20M26 12l6-6 6 6M32 58V38M26 52l6 6 6-6" fill="none" stroke={C.ink} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  THE_WATCHER: () => (
    <>
      <path d="M4 32s10-16 28-16 28 16 28 16-10 16-28 16S4 32 4 32z" fill={C.bone} />
      <circle cx="32" cy="32" r="10" fill={C.blood} />
      <circle cx="32" cy="32" r="4.5" fill={C.ink} />
      <circle cx="35" cy="29" r="1.8" fill={C.bone} />
    </>
  ),
  THE_VISITOR: () => (
    <>
      <path d="M32 8a10 10 0 0 1 10 10c0 4-2 7-2 10v6l12 10v12H12V44l12-10v-6c0-3-2-6-2-10A10 10 0 0 1 32 8z" fill={C.bone} />
      <circle cx="28" cy="18" r="2" fill={C.blood} />
      <circle cx="36" cy="18" r="2" fill={C.blood} />
    </>
  ),
};

export default function PowerArt({ power, className = 'h-12 w-12' }: { power: Power; className?: string }): ReactElement {
  const id = useId();
  return (
    <svg
      viewBox="0 0 64 64"
      preserveAspectRatio="xMidYMid meet"
      className={className}
      aria-hidden="true"
      focusable="false"
      data-testid={`art-${power}`}
    >
      {DRAW[power](id)}
    </svg>
  );
}
