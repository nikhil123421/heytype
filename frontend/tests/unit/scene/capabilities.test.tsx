import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RendererToggle from '../../../src/components/shell/RendererToggle';
import {
  CLASSIC_STORAGE_KEY,
  FrameRing,
  TIER_PROPS,
  initialGovernor,
  readClassicChoice,
  selectQuality,
  stepGovernor,
  type QualitySignals,
} from '../../../src/scene/capabilities';
import PresentationRouter from '../../../src/scene/PresentationRouter';
import { resetWebGL2Cache } from '../../../src/scene/presentation';
import { resetSceneStore, useSceneStore } from '../../../src/scene/sceneStore';

vi.mock('../../../src/scene/SceneHost', () => ({ default: () => <div data-testid="scene-host" /> }));

const good: QualitySignals = {
  webgl2: true,
  query2d: false,
  classicChoice: false,
  reducedMotion: false,
  hardwareConcurrency: 8,
  deviceMemory: 8,
  contextFailed: false,
  canvasFailed: false,
  frameTier: 'HIGH',
  lowFpsFailed: false,
};

describe('selectQuality', () => {
  it.each([
    ['capable device', {}, 'HIGH'],
    ['governor MEDIUM', { frameTier: 'MEDIUM' }, 'MEDIUM'],
    ['governor LOW', { frameTier: 'LOW' }, 'LOW'],
    ['no webgl2', { webgl2: false }, 'CLASSIC'],
    ['?renderer=2d', { query2d: true }, 'CLASSIC'],
    ['user choice', { classicChoice: true }, 'CLASSIC'],
    ['reduced motion', { reducedMotion: true }, 'CLASSIC'],
    ['2 cores', { hardwareConcurrency: 2 }, 'CLASSIC'],
    ['1 core', { hardwareConcurrency: 1 }, 'CLASSIC'],
    ['3 cores ok', { hardwareConcurrency: 3 }, 'HIGH'],
    ['2 GB memory', { deviceMemory: 2 }, 'CLASSIC'],
    ['0.5 GB memory', { deviceMemory: 0.5 }, 'CLASSIC'],
    ['4 GB memory ok', { deviceMemory: 4 }, 'HIGH'],
    ['unreported device', { hardwareConcurrency: null, deviceMemory: undefined }, 'HIGH'],
    ['context lost', { contextFailed: true }, 'CLASSIC'],
    ['canvas failed', { canvasFailed: true }, 'CLASSIC'],
    ['low fps failure', { frameTier: 'LOW', lowFpsFailed: true }, 'CLASSIC'],
    ['trigger beats tier', { frameTier: 'LOW', reducedMotion: true }, 'CLASSIC'],
  ] as const)('%s -> %s', (_n, patch, expected) => {
    expect(selectQuality({ ...good, ...patch } as QualitySignals)).toBe(expected);
  });

  it('is deterministic and tier props decrease in cost', () => {
    expect(selectQuality(good)).toBe(selectQuality({ ...good }));
    expect(TIER_PROPS.HIGH.dprCap).toBeLessThanOrEqual(1.5);
    expect(TIER_PROPS.HIGH.dprCap).toBeGreaterThan(TIER_PROPS.MEDIUM.dprCap);
    expect(TIER_PROPS.MEDIUM.dprCap).toBeGreaterThan(TIER_PROPS.LOW.dprCap);
    expect(TIER_PROPS.HIGH.bloom).toBe(true);
    expect(TIER_PROPS.MEDIUM.bloom).toBe(false);
    expect(TIER_PROPS.LOW.shadows).toBe(false);
    expect(TIER_PROPS.LOW.vhs).toBe('cheap');
    expect(TIER_PROPS.CLASSIC.vhs).toBe('off');
  });
});

describe('FrameRing and governor', () => {
  function feed(fps: number, frames: number): FrameRing {
    const r = new FrameRing();
    for (let i = 0; i < frames; i++) r.push(1000 / fps);
    return r;
  }

  it('median fps needs enough samples and ignores idle gaps', () => {
    const r = new FrameRing();
    for (let i = 0; i < 10; i++) r.push(16);
    expect(r.medianFps()).toBeNull();
    for (let i = 0; i < 30; i++) r.push(20);
    r.push(5000); // idle gap of the demand loop
    expect(r.medianFps()).toBeCloseTo(50, 0);
  });

  it('is bounded', () => {
    const r = new FrameRing(10);
    for (let i = 0; i < 100; i++) r.push(10);
    expect(r.size).toBe(10);
  });

  it('downgrades HIGH to MEDIUM after 3 s below 45 fps, not before', () => {
    const fps = feed(30, 60).medianFps();
    let g = initialGovernor();
    g = stepGovernor(g, fps, 0);
    g = stepGovernor(g, fps, 2900);
    expect(g.tier).toBe('HIGH');
    g = stepGovernor(g, fps, 3000);
    expect(g.tier).toBe('MEDIUM');
    expect(g.slowSince).toBeNull();
  });

  it('a recovery resets the timer', () => {
    let g = initialGovernor();
    g = stepGovernor(g, 30, 0);
    g = stepGovernor(g, 60, 2000);
    g = stepGovernor(g, 30, 2500);
    g = stepGovernor(g, 30, 5400);
    expect(g.tier).toBe('HIGH');
    g = stepGovernor(g, 30, 5500);
    expect(g.tier).toBe('MEDIUM');
  });

  it('steps down one tier at a time and never upgrades', () => {
    let g = initialGovernor();
    g = stepGovernor(g, 30, 0);
    g = stepGovernor(g, 30, 3000);
    expect(g.tier).toBe('MEDIUM');
    g = stepGovernor(g, 30, 3500);
    g = stepGovernor(g, 30, 6500);
    expect(g.tier).toBe('LOW');
    g = stepGovernor(g, 120, 7000);
    g = stepGovernor(g, 120, 60000);
    expect(g.tier).toBe('LOW');
    expect(g.lowFpsFailed).toBe(false);
  });

  it('LOW below 24 fps for 5 s selects CLASSIC; 30 fps in LOW does not', () => {
    let g = { ...initialGovernor(), tier: 'LOW' as const };
    g = stepGovernor(g, 30, 0);
    g = stepGovernor(g, 30, 20000);
    expect(g.lowFpsFailed).toBe(false);
    g = stepGovernor(g, 20, 21000);
    g = stepGovernor(g, 20, 25900);
    expect(g.lowFpsFailed).toBe(false);
    g = stepGovernor(g, 20, 26000);
    expect(g.lowFpsFailed).toBe(true);
    expect(selectQuality({ ...good, frameTier: g.tier, lowFpsFailed: g.lowFpsFailed })).toBe('CLASSIC');
  });

  it('null median (no data) resets the timers', () => {
    let g = initialGovernor();
    g = stepGovernor(g, 30, 0);
    g = stepGovernor(g, null, 2000);
    g = stepGovernor(g, 30, 2500);
    g = stepGovernor(g, 30, 5000);
    expect(g.tier).toBe('HIGH');
  });

  it('store reportMedianFps drives frameTier', () => {
    resetSceneStore();
    useSceneStore.getState().reportMedianFps(30, 0);
    useSceneStore.getState().reportMedianFps(30, 3000);
    expect(useSceneStore.getState().frameTier).toBe('MEDIUM');
    resetSceneStore();
    expect(useSceneStore.getState().frameTier).toBe('HIGH');
  });
});

describe('persistence and toggle', () => {
  beforeEach(() => {
    resetSceneStore();
    resetWebGL2Cache();
    vi.stubGlobal('WebGL2RenderingContext', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      getExtension: () => null,
    })) as never);
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
    resetSceneStore();
    resetWebGL2Cache();
  });

  it('persists the Classic choice in localStorage', () => {
    useSceneStore.getState().setClassicChoice(true);
    expect(localStorage.getItem(CLASSIC_STORAGE_KEY)).toBe('1');
    expect(readClassicChoice()).toBe(true);
    useSceneStore.getState().setClassicChoice(false);
    expect(readClassicChoice()).toBe(false);
  });

  it('toggle switches presentation and publishes the tier', async () => {
    render(
      <PresentationRouter sceneId="landing">
        <RendererToggle />
      </PresentationRouter>,
    );
    expect(await screen.findByTestId('scene-host')).toBeInTheDocument();
    expect(useSceneStore.getState().tier).toBe('HIGH');
    const sw = screen.getByRole('switch');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveTextContent('CLASSIC VIEW');

    fireEvent.click(sw);
    expect(screen.queryByTestId('scene-host')).toBeNull();
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch')).toHaveTextContent('3D VIEW');
    expect(useSceneStore.getState().tier).toBe('CLASSIC');
    expect(localStorage.getItem(CLASSIC_STORAGE_KEY)).toBe('1');

    fireEvent.click(screen.getByRole('switch'));
    expect(await screen.findByTestId('scene-host')).toBeInTheDocument();
  });

  it('?renderer=2d forces Classic and disables the toggle', () => {
    window.history.replaceState({}, '', '/?renderer=2d');
    render(
      <PresentationRouter sceneId="landing">
        <RendererToggle />
      </PresentationRouter>,
    );
    expect(screen.queryByTestId('scene-host')).toBeNull();
    expect(screen.getByRole('switch')).toBeDisabled();
  });

  it('reduced motion selects CLASSIC', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('prefers-reduced-motion'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(
      <PresentationRouter sceneId="landing">
        <RendererToggle />
      </PresentationRouter>,
    );
    expect(screen.queryByTestId('scene-host')).toBeNull();
    expect(useSceneStore.getState().tier).toBe('CLASSIC');
    expect(screen.getByRole('switch')).toBeDisabled();
  });

  it('a persisted low-fps failure falls back to Classic at runtime', async () => {
    render(
      <PresentationRouter sceneId="landing">
        <RendererToggle />
      </PresentationRouter>,
    );
    expect(await screen.findByTestId('scene-host')).toBeInTheDocument();
    act(() => {
      const s = useSceneStore.getState();
      for (const t of [0, 3000, 3500, 6500, 7000, 12000]) s.reportMedianFps(t < 7000 ? 30 : 20, t);
    });
    expect(useSceneStore.getState().lowFpsFailed).toBe(true);
    expect(screen.queryByTestId('scene-host')).toBeNull();
  });
});
