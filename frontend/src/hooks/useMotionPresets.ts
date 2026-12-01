import { presets } from "../theme/motion";
import { useReducedMotion } from "./useReducedMotion";

/** RED ROOM motion presets for the current reduced-motion preference (Req 44.11, 44.12). */
export function useMotionPresets() {
  const reduced = useReducedMotion();
  return { reduced, presets: presets(reduced) };
}
