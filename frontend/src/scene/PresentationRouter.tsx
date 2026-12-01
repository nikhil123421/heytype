/**
 * Chooses between the Scene presentation and the Classic_View (Req 44.8, 44.18).
 *
 * Classic_View: the children alone (the existing 2D screens).
 * Scene: one persistent Canvas behind, the same children above as the overlay.
 * three.js is loaded only in Scene mode, through a lazy import of SceneHost.
 */
import { Component, Suspense, lazy, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { usePresentation } from './presentation';
import { preload } from './registry';
import { shouldPreloadArena, type SceneId } from './sceneIds';
import { useSceneStore } from './sceneStore';

const LazySceneHost = lazy(() => import('./SceneHost'));

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    useSceneStore.getState().reportCanvasFailed();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface PresentationRouterProps {
  sceneId: SceneId;
  children: ReactNode;
}

export default function PresentationRouter({ sceneId, children }: PresentationRouterProps) {
  const presentation = usePresentation();
  const sceneMode = presentation.mode === 'scene';
  const setActiveScene = useSceneStore((s) => s.setActiveScene);

  useEffect(() => {
    setActiveScene(sceneId);
  }, [sceneId, setActiveScene]);

  // Preload the arena while the player waits in search or lobby (Req 44.12).
  useEffect(() => {
    if (sceneMode && shouldPreloadArena(sceneId)) void preload('arena').catch(() => undefined);
  }, [sceneMode, sceneId]);

  if (!sceneMode) return <>{children}</>;

  return (
    <>
      <SceneBoundary>
        <Suspense fallback={null}>
          <LazySceneHost />
        </Suspense>
      </SceneBoundary>
      <div data-testid="overlay-root" className="relative z-10">
        {children}
      </div>
    </>
  );
}
