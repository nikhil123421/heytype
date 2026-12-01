/**
 * Static grain and scanline overlay (Req 32.10). Mount once at the app root.
 * It is fixed, ignores pointer events and is hidden from assistive technology.
 * Areas that must stay clean (the typing arena) sit above it via `.no-texture`.
 */
export default function Texture() {
  return <div className="texture-overlay" aria-hidden="true" data-testid="texture-overlay" />;
}
