/**
 * Presentation decision: Scene (3D behind the HTML overlay) or Classic_View.
 *
 * Task 23.2 implements the minimum: no WebGL2, `?renderer=2d`, the player's
 * choice, an unrestored context loss or a failed Canvas select Classic_View.
 * Task 23.7 extends `PresentationSignals` and `decidePresentation` with the
 * remaining triggers of Req 44.8 (reduced motion, device capability, frame
 * rate) and the quality tiers. That is the hook point.
 */
import { useSceneStore } from './sceneStore';

export type ClassicReason =
  | 'no_webgl2'
  | 'query_2d'
  | 'user_choice'
  | 'context_lost'
  | 'canvas_failed';

export interface PresentationSignals {
  webgl2: boolean;
  query2d: boolean;
  classicChoice: boolean;
  contextFailed: boolean;
  canvasFailed: boolean;
}

export type Presentation = { mode: 'scene' } | { mode: 'classic'; reason: ClassicReason };

export function decidePresentation(s: PresentationSignals): Presentation {
  if (s.query2d) return { mode: 'classic', reason: 'query_2d' };
  if (s.classicChoice) return { mode: 'classic', reason: 'user_choice' };
  if (!s.webgl2) return { mode: 'classic', reason: 'no_webgl2' };
  if (s.contextFailed) return { mode: 'classic', reason: 'context_lost' };
  if (s.canvasFailed) return { mode: 'classic', reason: 'canvas_failed' };
  return { mode: 'scene' };
}

let webgl2Cache: boolean | null = null;

/** WebGL2 availability. jsdom has no WebGL2RenderingContext, so it never probes there. */
export function hasWebGL2(): boolean {
  if (webgl2Cache !== null) return webgl2Cache;
  let ok = false;
  try {
    if (typeof WebGL2RenderingContext !== 'undefined') {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2');
      ok = gl !== null && gl !== undefined;
      // Release the probe context right away.
      (gl as WebGL2RenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    ok = false;
  }
  webgl2Cache = ok;
  return ok;
}

export function resetWebGL2Cache(): void {
  webgl2Cache = null;
}

export function isQuery2d(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get('renderer') === '2d';
}

export function usePresentation(): Presentation {
  const classicChoice = useSceneStore((s) => s.classicChoice);
  const contextFailed = useSceneStore((s) => s.contextFailed);
  const canvasFailed = useSceneStore((s) => s.canvasFailed);
  return decidePresentation({
    webgl2: hasWebGL2(),
    query2d: isQuery2d(),
    classicChoice,
    contextFailed,
    canvasFailed,
  });
}
