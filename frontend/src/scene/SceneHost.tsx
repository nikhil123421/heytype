/**
 * The one persistent Canvas (design: DEAD AIR, Canvas and Scene manager).
 *
 * - fixed behind the HTML overlay, aria-hidden, no pointer events unless the
 *   active scene asks for them (Req 44.3)
 * - DPR capped at 1.5, demand frameloop driven by useAmbientTicker (Req 44.7)
 * - only the active scene is mounted, and it is disposed when it is replaced
 *   (Req 44.2)
 * - WebGL context loss is recorded in the scene store; the router falls back
 *   to the Classic_View when it is not restored in time (Req 44.8)
 *
 * This module imports three.js and is loaded lazily by PresentationRouter.
 */
import { Canvas, type RootState, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useRef } from 'react';
import type { Group } from 'three';
import { disposeTree, registerRenderer } from './dispose';
import { getSceneComponent } from './registry';
import type { SceneId } from './sceneIds';
import { useSceneStore } from './sceneStore';
import { useAmbientTicker } from './useAmbientTicker';

export const MAX_DPR = 1.5;
export const AMBIENT_FPS = 30;

function AmbientTicker({ fps }: { fps: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useAmbientTicker(invalidate, fps);
  return null;
}

/** One mounted scene. Keyed by id, so a scene change unmounts and disposes the old one. */
function SceneSlot({ sceneId }: { sceneId: SceneId }) {
  const Scene = getSceneComponent(sceneId);
  const group = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const g = group.current;
    invalidate();
    return () => {
      if (g) disposeTree(g);
    };
  }, [invalidate]);

  return (
    <group ref={group} name={`scene:${sceneId}`}>
      <Suspense fallback={null}>
        <Scene />
      </Suspense>
    </group>
  );
}

/** Mounts exactly one scene: the active one. */
export function ActiveScene({ sceneId }: { sceneId: SceneId }) {
  return <SceneSlot key={sceneId} sceneId={sceneId} />;
}

function handleCreated({ gl }: RootState): void {
  registerRenderer(gl);
  const el = gl.domElement;
  el.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); // allow restoration
    useSceneStore.getState().reportContextLost();
  });
  el.addEventListener('webglcontextrestored', () => {
    useSceneStore.getState().reportContextRestored();
  });
}

export default function SceneHost() {
  const activeScene = useSceneStore((s) => s.activeScene);
  const interactive = useSceneStore((s) => s.interactive);
  const restoreCount = useSceneStore((s) => s.restoreCount);

  return (
    <div
      data-testid="scene-host"
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        pointerEvents: interactive ? 'auto' : 'none',
      }}
    >
      <Canvas
        dpr={[1, MAX_DPR]}
        frameloop="demand"
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ position: [0, 1.6, 4], fov: 50 }}
        onCreated={handleCreated}
      >
        <color attach="background" args={['#0A0806']} />
        <AmbientTicker fps={AMBIENT_FPS} />
        <ActiveScene key={restoreCount} sceneId={activeScene} />
      </Canvas>
    </div>
  );
}
