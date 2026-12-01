/**
 * Shared kit materials (design: DEAD AIR, shared asset kit).
 *
 * - One cached MeshStandardMaterial per key, marked `userData.shared` so
 *   `disposeTree` skips it. Shared resources live for the app lifetime and are
 *   freed only by `disposeKitMaterials` (Canvas unmount or tests).
 * - `getKitMaterial(key)` is texture-free (flat palette colour). It is the
 *   fallback used in tests and while textures load.
 * - `usePbrMaterial(key)` upgrades the cached material in place with the
 *   downloaded textures (drei `useTexture`, suspends). Diffuse maps are sRGB,
 *   normal and ARM maps are linear. Filtering is nearest on magnification for
 *   the limited-resolution retro look.
 */
import { useTexture } from '@react-three/drei';
import {
  Color,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  NearestMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  type Material,
  type Texture,
} from 'three';
import { palette } from '../../theme/palette';
import { applyRetroLook } from './retro';

/** Plain (flat colour) kit materials. */
export interface FlatMaterialDef {
  color: string;
  roughness: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
}

export const FLAT_MATERIALS = {
  /** Aged beige computer plastic (CRT body, keyboard base). */
  beige: { color: '#B9AC85', roughness: 0.7 },
  keycap: { color: '#CFC29B', roughness: 0.55 },
  keycapDark: { color: '#8D8467', roughness: 0.55 },
  /** Black VHS shell and rubber. */
  tapeBlack: { color: '#14110D', roughness: 0.5 },
  /** Printed paper and labels. */
  paper: { color: palette.beige, roughness: 0.95 },
  /** Dark gaps, vents, slots. */
  void: { color: palette.shadow, roughness: 1 },
  brass: { color: '#8A6A3A', roughness: 0.45, metalness: 0.7 },
  steel: { color: '#5C5A52', roughness: 0.5, metalness: 0.8 },
  /** Lamp enamel. */
  lampGreen: { color: palette.fadedGreen, roughness: 0.6 },
  /** Warm bulb: emissive tungsten. */
  bulb: { color: palette.tungsten, roughness: 0.4, emissive: palette.tungsten, emissiveIntensity: 2 },
  /** Dial plate and radio body. */
  radioBody: { color: palette.deepBrown, roughness: 0.65 },
  dialGlass: { color: '#2A3A2A', roughness: 0.2 },
  needle: { color: palette.indicator, roughness: 0.4, emissive: palette.indicator, emissiveIntensity: 0.6 },
  /** Locker without textures. */
  lockerMetal: { color: '#4D5A45', roughness: 0.75, metalness: 0.4 },
  woodFlat: { color: '#5A4430', roughness: 0.9 },
  feltFlat: { color: '#4C5A3E', roughness: 1 },
} as const satisfies Record<string, FlatMaterialDef>;

export type FlatMaterialKey = keyof typeof FLAT_MATERIALS;

/** Texture-backed kit materials. Each key has a flat fallback colour. */
export interface TextureSetDef {
  /** Folder id under public/assets/textures (files are <id>_diff, _nor, _arm .webp). */
  id: string;
  /** Multiplied with the diffuse map (tints the felt green). */
  tint: string;
  roughness: number;
  metalness: number;
  /** Texture repeat across the surface. */
  repeat: [number, number];
  normalScale: number;
}

export const TEXTURE_SETS = {
  /** Poker-table felt: fabric_leather_01 tinted green. */
  felt: { id: 'fabric_leather_01', tint: '#8EA46E', roughness: 1, metalness: 0, repeat: [3, 3], normalScale: 0.6 },
  wood: { id: 'wood_table_worn', tint: '#FFFFFF', roughness: 1, metalness: 0, repeat: [1, 1], normalScale: 0.8 },
  concrete: { id: 'concrete_floor_worn_001', tint: '#FFFFFF', roughness: 1, metalness: 0, repeat: [4, 4], normalScale: 0.8 },
  tiles: { id: 'dirty_tiles', tint: '#FFFFFF', roughness: 1, metalness: 0, repeat: [3, 3], normalScale: 0.8 },
  lockerPaint: { id: 'green_metal_rust', tint: '#FFFFFF', roughness: 1, metalness: 1, repeat: [1, 2], normalScale: 0.8 },
  rustyMetal: { id: 'rusty_metal_02', tint: '#FFFFFF', roughness: 1, metalness: 1, repeat: [1, 1], normalScale: 0.8 },
  wallpaper: { id: 'decrepit_wallpaper', tint: '#FFFFFF', roughness: 1, metalness: 0, repeat: [2, 2], normalScale: 0.6 },
  plaster: { id: 'worn_plaster_wall', tint: '#FFFFFF', roughness: 1, metalness: 0, repeat: [2, 2], normalScale: 0.6 },
  ceiling: { id: 'ceiling_interior', tint: '#FFFFFF', roughness: 1, metalness: 0, repeat: [3, 3], normalScale: 0.6 },
} as const satisfies Record<string, TextureSetDef>;

export type TexturedMaterialKey = keyof typeof TEXTURE_SETS;
export type KitMaterialKey = FlatMaterialKey | TexturedMaterialKey;

/** Flat fallback colour per textured key (used before textures exist and in tests). */
const TEXTURED_FALLBACK: Record<TexturedMaterialKey, FlatMaterialDef> = {
  felt: FLAT_MATERIALS.feltFlat,
  wood: FLAT_MATERIALS.woodFlat,
  concrete: { color: '#4A4640', roughness: 1 },
  tiles: { color: '#5B5A4E', roughness: 0.9 },
  lockerPaint: FLAT_MATERIALS.lockerMetal,
  rustyMetal: { color: '#5A3E2C', roughness: 0.85, metalness: 0.5 },
  wallpaper: { color: '#5A5238', roughness: 1 },
  plaster: { color: '#6B654F', roughness: 1 },
  ceiling: { color: '#5E5B50', roughness: 1 },
};

const cache = new Map<KitMaterialKey, MeshStandardMaterial>();
const upgraded = new Set<TexturedMaterialKey>();

function isTextured(key: KitMaterialKey): key is TexturedMaterialKey {
  return key in TEXTURE_SETS;
}

function build(key: KitMaterialKey): MeshStandardMaterial {
  const def: FlatMaterialDef = isTextured(key) ? TEXTURED_FALLBACK[key] : FLAT_MATERIALS[key];
  const m = new MeshStandardMaterial({
    color: new Color(def.color),
    roughness: def.roughness,
    metalness: def.metalness ?? 0,
    emissive: new Color(def.emissive ?? '#000000'),
    emissiveIntensity: def.emissiveIntensity ?? 1,
  });
  m.name = `kit-mat:${key}`;
  m.userData.shared = true;
  return applyRetroLook(m);
}

/** Shared, cached, texture-free material. Same instance for the same key. */
export function getKitMaterial(key: KitMaterialKey): MeshStandardMaterial {
  let m = cache.get(key);
  if (!m) {
    m = build(key);
    cache.set(key, m);
  }
  return m;
}

export function isKitMaterialUpgraded(key: TexturedMaterialKey): boolean {
  return upgraded.has(key);
}

const TEXTURE_BASE = `${import.meta.env.BASE_URL ?? '/'}assets/textures/`;

export function textureUrls(key: TexturedMaterialKey): { map: string; normalMap: string; arm: string } {
  const { id } = TEXTURE_SETS[key];
  return {
    map: `${TEXTURE_BASE}${id}_diff.webp`,
    normalMap: `${TEXTURE_BASE}${id}_nor.webp`,
    arm: `${TEXTURE_BASE}${id}_arm.webp`,
  };
}

/** Colour space, wrap and retro filtering for one loaded texture. Idempotent. */
export function configureKitTexture(tex: Texture, srgb: boolean, repeat: readonly [number, number]): Texture {
  tex.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  // limited filtering: crisp texels up close, mip-mapped minification
  tex.magFilter = NearestFilter;
  tex.minFilter = NearestMipmapLinearFilter;
  tex.anisotropy = 1;
  tex.userData.shared = true;
  tex.needsUpdate = true;
  return tex;
}

/** Attach loaded textures to the cached material of `key`. Pure of React, testable. */
export function upgradeKitMaterial(
  key: TexturedMaterialKey,
  textures: { map: Texture; normalMap: Texture; arm: Texture },
): MeshStandardMaterial {
  const mat = getKitMaterial(key);
  if (upgraded.has(key)) return mat;
  const set: TextureSetDef = TEXTURE_SETS[key];
  mat.map = configureKitTexture(textures.map, true, set.repeat);
  mat.normalMap = configureKitTexture(textures.normalMap, false, set.repeat);
  mat.normalScale.set(set.normalScale, set.normalScale);
  const arm = configureKitTexture(textures.arm, false, set.repeat);
  mat.aoMap = arm;
  mat.roughnessMap = arm;
  mat.metalnessMap = arm;
  mat.color.set(set.tint);
  mat.roughness = set.roughness;
  mat.metalness = set.metalness;
  mat.needsUpdate = true;
  upgraded.add(key);
  return mat;
}

/** Textured shared material. Suspends while the three maps load. */
export function usePbrMaterial(key: TexturedMaterialKey): MeshStandardMaterial {
  const tex = useTexture(textureUrls(key)) as unknown as { map: Texture; normalMap: Texture; arm: Texture };
  return upgradeKitMaterial(key, tex);
}

let screenBasic: MeshBasicMaterial | null = null;
/** Black, unlit fill used behind CRT screens when powered off. Shared. */
export function getScreenOffMaterial(): MeshBasicMaterial {
  if (!screenBasic) {
    screenBasic = new MeshBasicMaterial({ color: '#050605', toneMapped: false });
    screenBasic.name = 'kit-mat:screenOff';
    screenBasic.userData.shared = true;
  }
  return screenBasic;
}

export function listKitMaterials(): Material[] {
  return [...cache.values()];
}

/** Free every shared material and reset caches (Canvas unmount, tests). */
export function disposeKitMaterials(): void {
  for (const m of cache.values()) {
    for (const v of Object.values(m)) {
      if (v && typeof v === 'object' && (v as Texture).isTexture) (v as Texture).dispose();
    }
    m.dispose();
  }
  cache.clear();
  upgraded.clear();
  screenBasic?.dispose();
  screenBasic = null;
}
