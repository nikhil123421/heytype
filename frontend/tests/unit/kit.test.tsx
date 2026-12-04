import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  BrushButton,
  CinematicHero,
  FILTER_IDS,
  Grain,
  InkRing,
  IllustrationCard,
  RedThread,
  Splatter,
  Stamp,
  SvgDefs,
  TornEdge,
  TornPanel,
  Vignette,
} from '../../src/components/kit';
import { EmblemMark, Wordmark } from '../../src/illustrations';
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
    expect(screen.getByTestId('stamp').style.transform).toBe('rotate(5deg)');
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
  it('IllustrationCard renders a lazy local photo from the manifest and clamps tilt', () => {
    const { container } = render(<IllustrationCard illustration="door" tilt={20} caption="YOU" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(images.door.src);
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('alt', '');
    expect(container.querySelector('source[type="image/avif"]')!.getAttribute('srcset')).toBe(images.door.avif);
    expect(screen.getByTestId('illustration-card').style.transform).toBe('rotate(3deg)');
    expect(screen.getByText('YOU')).toBeInTheDocument();
  });
  it('IllustrationCard names the art when alt is given and accepts an element', () => {
    const { rerender } = render(<IllustrationCard illustration="doll" alt="A doll" />);
    expect(screen.getByRole('img', { name: 'A doll' })).toBeInTheDocument();
    rerender(<IllustrationCard illustration={<svg data-testid="custom" />} />);
    expect(screen.getByTestId('custom')).toBeInTheDocument();
  });
  it('CinematicHero loads the photo eagerly under a gradient and keeps its children', () => {
    const { container } = render(
      <CinematicHero illustration="hallway">
        <h1>Enter</h1>
      </CinematicHero>,
    );
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(images.hallway.src);
    expect(img).toHaveAttribute('loading', 'eager');
    expect(screen.getByTestId('hero-art')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('hero-gradient')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Enter')).toBeInTheDocument();
  });
  it.each(['door', 'hallway', 'forest', 'room', 'silhouette', 'doll'] as const)('photo %s is decorative by default', (name) => {
    const { container } = render(<IllustrationCard illustration={name} />);
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
  });
  it('EmblemMark and Wordmark are decorative unless titled', () => {
    const { container } = render(
      <>
        <EmblemMark />
        <Wordmark title="HEYTYPE wordmark" />
      </>,
    );
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'HEYTYPE wordmark' })).toBeInTheDocument();
  });});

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
