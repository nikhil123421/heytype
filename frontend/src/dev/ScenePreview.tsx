/**
 * Development-only scene preview: `/?scenePreview=arena` mounts one Scene with an
 * empty overlay (no session, no socket). main.tsx imports this file only behind
 * `import.meta.env.DEV`, so the production build contains neither this file nor
 * the query handling.
 */
import PresentationRouter from '../scene/PresentationRouter';
import { SCENE_IDS, type SceneId } from '../scene/sceneIds';

/** The scene id named by `?scenePreview=`, or null when absent or unknown. */
export function parseScenePreview(search: string): SceneId | null {
  const v = new URLSearchParams(search).get('scenePreview');
  return v !== null && (SCENE_IDS as readonly string[]).includes(v) ? (v as SceneId) : null;
}

export default function ScenePreview({ id }: { id: SceneId }) {
  return (
    <PresentationRouter sceneId={id}>
      <div data-testid="scene-preview-overlay" data-scene={id} />
    </PresentationRouter>
  );
}
