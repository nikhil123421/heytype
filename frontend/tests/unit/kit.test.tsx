import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  BrushButton,
  CinematicHero,
  FILTER_IDS,
  Grain,
  InkRing,
  PhotoCard,
  RedThread,
  Splatter,
  Stamp,
  SvgDefs,
  TornEdge,
  TornPanel,
  Vignette,
} from '../../src/components/kit';
import { images } from '../../src/theme/images';

describe('SvgDefs', () => {
  it('defines each filter id exactly once', () => {
    const { container } = render(<SvgDefs />);
    const ids = Array.from(container.querySelectorAll('filter')).map((f) => f.id);
    expect(ids.sort()).toEqual(Object.values(FILTER_IDS).sort());
    expect(new Set(ids).size).toBe(ids.length);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('feTurbulence')).not.toBeNull();
  });
});

describe('BrushButton', () => {
  it('is a focusable, clickable button', () => {
    const onClick = vi.fn();
    render(<BrushButton onClick={onClick}>Find match</BrushButton>);
    const b = screen.getByRole('button', { name: 'Find match' });
    b.focus();
    expect(b).toHaveFocus();
    expect(b.className).toContain('focus-visible:ring-bone');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it('does not fire when disabled', () => {
    const onClick = vi.fn();
    render(
      <BrushButton variant="ghost" disabled onClick={onClick}>
        Wait
      </BrushButton>,
    );
    const b = screen.getByRole('button', { name: 'Wait' });
    expect(b).toBeDisabled();
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
    expect(b).toHaveAttribute('data-variant', 'ghost');
  });
});

describe('decorative components', () => {
  it('are aria-hidden', () => {
    render(
      <>
        <Grain />
        <Vignette />
        <Splatter />
        <TornEdge />
        <RedThread points={[{ x: 0, y: 0 }, { x: 10, y: 10 }]} />
      </>,
    );
    for (const id of ['grain', 'vignette', 'splatter', 'torn-edge', 'red-thread']) {
      expect(screen.getByTestId(id)).toHaveAttribute('aria-hidden', 'true');
    }
    expect(screen.getByTestId('grain').getAttribute('class')).toContain('pointer-events-none');
    expect(screen.getByTestId('vignette').getAttribute('class')).toContain('pointer-events-none');
  });

  it('Splatter has three distinct variants', () => {
    const paths = ([1, 2, 3] as const).map((v) => {
      const { container, unmount } = render(<Splatter variant={v} />);
      const d = container.querySelector('path')!.getAttribute('d');
      unmount();
      return d;
    });
    expect(new Set(paths).size).toBe(3);
  });

  it('Grain and Vignette have no animation classes', () => {
    render(
      <>
        <Grain />
        <Vignette />
      </>,
    );
    expect(document.body.innerHTML).not.toMatch(/animate-|<animate|animation/);
  });

  it('RedThread exposes a label when informative', () => {
    render(<RedThread label="WPM trend" points={[{ x: 0, y: 0 }, { x: 5, y: 9 }]} />);
    expect(screen.getByRole('img', { name: 'WPM trend' })).toBeInTheDocument();
  });
});

describe('content components', () => {
  it('Stamp renders its text rotated', () => {
    render(<Stamp rotate={5}>WINNER</Stamp>);
    expect(screen.getByText('WINNER').style.transform).toBe('rotate(5deg)');
  });
  it('TornPanel renders children and torn edges', () => {
    render(
      <TornPanel edges={['top', 'bottom']}>
        <p>hello</p>
      </TornPanel>,
    );
    expect(screen.getByText('hello')).toBeInTheDocument();
    expect(screen.getAllByTestId('torn-edge')).toHaveLength(2);
  });
  it('InkRing renders children', () => {
    render(<InkRing>42</InkRing>);
    expect(screen.getByText('42')).toBeInTheDocument();
  });
  it('PhotoCard uses manifest srcsets, lazy loading and clamps tilt', () => {
    const { container } = render(<PhotoCard image="door" tilt={20} caption="YOU" />);
    const sources = container.querySelectorAll('source');
    expect(sources[0]).toHaveAttribute('srcset', images.door.avif);
    expect(sources[0]).toHaveAttribute('type', 'image/avif');
    expect(sources[1]).toHaveAttribute('srcset', images.door.webp);
    const img = container.querySelector('img')!;
    expect(img).toHaveAttribute('src', images.door.src);
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('alt', '');
    expect(screen.getByTestId('photo-card').style.transform).toBe('rotate(3deg)');
    expect(screen.getByText('YOU')).toBeInTheDocument();
  });
  it('CinematicHero is eager, has a gradient and no grunge raster', () => {
    const { container } = render(
      <CinematicHero image="hallway">
        <h1>Enter</h1>
      </CinematicHero>,
    );
    const img = container.querySelector('img')!;
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('src', images.hallway.src);
    expect(screen.getByTestId('hero-gradient')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Enter')).toBeInTheDocument();
  });
});

describe('no raster grunge', () => {
  it('no kit component references a grunge/texture image file', () => {
    const { container } = render(
      <>
        <SvgDefs />
        <Grain />
        <Vignette />
        <Splatter />
        <TornPanel>x</TornPanel>
        <Stamp>CURSED</Stamp>
        <InkRing />
        <BrushButton>go</BrushButton>
        <RedThread points={[]} />
      </>,
    );
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.innerHTML).not.toMatch(/\.(png|jpe?g|gif|webp|avif)|grunge|texture\./i);
  });
});
