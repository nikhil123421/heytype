import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PowerArt from '../../src/components/powers/PowerArt';
import { palette } from '../../src/theme/palette';
import { POWERS } from '../../src/types/domain';

const ALLOWED = new Set(Object.values(palette).map((c) => c.toLowerCase()));

function markup(power: (typeof POWERS)[number]): string {
  const { container } = render(<PowerArt power={power} />);
  return container.innerHTML;
}

describe('PowerArt', () => {
  it('draws ten distinct decorative illustrations, one per Power', () => {
    const seen = new Set<string>();
    for (const p of POWERS) {
      const { container, unmount } = render(<PowerArt power={p} className="h-8 w-8" />);
      const svg = container.querySelector('svg')!;
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).toHaveAttribute('data-testid', `art-${p}`);
      expect(svg.querySelectorAll('path, rect, circle, ellipse').length).toBeGreaterThan(2);
      seen.add(svg.innerHTML.replace(/id="[^"]*"|url\(#[^)]*\)/g, ''));
      unmount();
    }
    expect(POWERS).toHaveLength(10);
    expect(seen.size).toBe(10);
  });

  it('uses RED ROOM palette colours only, no amber and no raster or external reference', () => {
    for (const p of POWERS) {
      const html = markup(p);
      const colours = html.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
      expect(colours.length).toBeGreaterThan(0);
      for (const c of colours) expect(ALLOWED.has(c.toLowerCase())).toBe(true);
      expect(html.toLowerCase()).not.toContain(palette.amber.toLowerCase());
      expect(html).not.toMatch(/<image|href=|xlink|http/);
    }
  });
});
