/**
 * CRT television.
 *
 * - `Crt`: procedural beige set (3 boxes, one bulged screen plane, 1 LED).
 *   About 36 + 96 + 12 = 144 triangles, 5 draw calls. Used as the cheap
 *   default, as a Suspense fallback and in tests.
 * - `CrtModel`: the Poly Haven Television_01 / television_02 GLB plus the same
 *   addressable screen plane laid over its glass.
 *
 * Both expose a mesh named `crt-screen`. Show a CanvasTexture through the `map`
 * prop, or find the mesh by name and replace its material. The screen material
 * is per instance (basic, unlit, not tone-mapped), the texture is owned by the
 * caller. `CRT_SCREEN_ASPECT` is 4:3.
 */
import { useEffect, useMemo } from 'react';
import { MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Texture } from 'three';
import { palette } from '../../theme/palette';
import { getKitMaterial } from './materials';
import { GlbModel, type ModelProps } from './models';

export const CRT_SCREEN_ASPECT = 4 / 3;

/** Plane with a gentle outward bulge, like CRT glass. Pure geometry factory. */
export function makeBulgedPlane(width: number, height: number, bulge: number, segX = 8, segY = 6): PlaneGeometry {
  const geo = new PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i) / (width / 2);
    const ny = pos.getY(i) / (height / 2);
    pos.setZ(i, bulge * (1 - nx * nx) * (1 - ny * ny));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export interface CrtScreenProps {
  width: number;
  height: number;
  position?: [number, number, number];
  /** Texture shown on the glass (owned by the caller). */
  map?: Texture | null;
  /** Off = black glass. */
  powered?: boolean;
  bulge?: number;
}

export function CrtScreen({ width, height, position, map = null, powered = true, bulge = 0.006 }: CrtScreenProps) {
  const geometry = useMemo(() => makeBulgedPlane(width, height, bulge), [width, height, bulge]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = useMemo(() => new MeshBasicMaterial({ toneMapped: false }), []);
  useEffect(() => () => material.dispose(), [material]);
  useMemo(() => {
    if (map) map.colorSpace = SRGBColorSpace;
    material.map = powered ? map : null;
    material.color.set(!powered ? '#050605' : map ? '#FFFFFF' : palette.phosphor);
    material.opacity = 1;
    material.needsUpdate = true;
  }, [material, map, powered]);
  return <mesh name="crt-screen" position={position} geometry={geometry} material={material} />;
}

export interface CrtProps extends Omit<ModelProps, 'castShadow'> {
  map?: Texture | null;
  powered?: boolean;
  /** Standby LED colour; red when off, phosphor when on. */
  castShadow?: boolean;
}

const W = 0.4;
const H = 0.32;
const D = 0.06;
export const CRT_PROCEDURAL_SCREEN = { width: 0.3, height: 0.225 };

export function Crt({ name = 'crt', position, rotation, scale, map = null, powered = true, castShadow = false }: CrtProps) {
  return (
    <group name={name} position={position} rotation={rotation} scale={typeof scale === 'number' ? [scale, scale, scale] : scale}>
      <mesh name="crt-stand" position={[0, 0.015, -0.1]} material={getKitMaterial('beige')} castShadow={castShadow}>
        <boxGeometry args={[0.3, 0.03, 0.28]} />
      </mesh>
      <mesh name="crt-bezel" position={[0, H / 2 + 0.03, 0]} material={getKitMaterial('beige')} castShadow={castShadow}>
        <boxGeometry args={[W, H, D]} />
      </mesh>
      <mesh name="crt-tube" position={[0, H / 2 + 0.03, -D / 2 - 0.12]} material={getKitMaterial('beige')} castShadow={castShadow}>
        <boxGeometry args={[0.3, 0.24, 0.24]} />
      </mesh>
      <mesh name="crt-led" position={[0.16, 0.05, D / 2 + 0.001]} material={getKitMaterial('needle')}>
        <boxGeometry args={[0.008, 0.004, 0.002]} />
      </mesh>
      <CrtScreen
        width={CRT_PROCEDURAL_SCREEN.width}
        height={CRT_PROCEDURAL_SCREEN.height}
        position={[0, H / 2 + 0.035, D / 2 + 0.001]}
        map={map}
        powered={powered}
      />
    </group>
  );
}

export type CrtModelId = 'Television_01' | 'television_02';

/**
 * Screen rectangle laid over each model's glass, in model metres (origin at the
 * base, front toward +z). APPROXIMATE: derived from the bounding box, to be
 * tuned visually when the scenes are built; override with `screen`.
 */
export const CRT_MODEL_SCREENS: Record<CrtModelId, { width: number; height: number; x: number; y: number; z: number }> = {
  Television_01: { width: 0.34, height: 0.255, x: -0.05, y: 0.25, z: 0.237 },
  television_02: { width: 0.24, height: 0.18, x: 0, y: 0.22, z: 0.177 },
};

export interface CrtModelProps extends ModelProps {
  variant?: CrtModelId;
  map?: Texture | null;
  powered?: boolean;
  screen?: { width: number; height: number; x: number; y: number; z: number };
}

export function CrtModel({ variant = 'Television_01', map = null, powered = true, screen, ...rest }: CrtModelProps) {
  const s = screen ?? CRT_MODEL_SCREENS[variant];
  const { position, rotation, scale, name } = rest;
  return (
    <group
      name={name ?? 'crt-model'}
      position={position}
      rotation={rotation}
      scale={typeof scale === 'number' ? [scale, scale, scale] : scale}
    >
      <GlbModel id={variant} name="crt-model-body" castShadow={rest.castShadow} />
      <CrtScreen width={s.width} height={s.height} position={[s.x, s.y, s.z]} map={map} powered={powered} />
    </group>
  );
}
