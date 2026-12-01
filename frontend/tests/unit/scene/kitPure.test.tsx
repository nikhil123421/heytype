import { Texture, Vector2 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FLAT_MATERIALS,
  KEYBOARD_LAYOUT,
  KEY_COUNT,
  NEEDLE_TRAVEL,
  RETRO_BY_TIER,
  SNAP_VERTEX_CHUNK,
  TEXTURE_SETS,
  configureKitTexture,
  dialTicks,
  disposeKitMaterials,
  disposeNoiseTexture,
  drawDialScale,
  dustCountForTier,
  dustPositions,
  generateNoiseBytes,
  getKitMaterial,
  getKitTier,
  getNoiseTexture,
  isKitMaterialUpgraded,
  keyCenter,
  keyIndex,
  makeBulgedPlane,
  needleX,
  patchRetroShader,
  resolveKeyCode,
  retroUniforms,
  setKitTier,
  springStep,
  stripLength,
  textureUrls,
  tuningToMHz,
  upgradeKitMaterial,
  STRIP_MAX_LENGTH,
} from '../../../src/scene/kit';
import { NoColorSpace, SRGBColorSpace } from 'three';

afterEach(() => {
  disposeKitMaterials();
  disposeNoiseTexture();
  setKitTier('HIGH');
});

describe('keyboard layout', () => {
  it('has 58 unique keys in 5 rows, each row 15u wide', () => {
    expect(KEY_COUNT).toBe(58);
    expect(new Set(KEYBOARD_LAYOUT.map((k) => k.code)).size).toBe(58);
    for (let row = 0; row < 5; row++) {
      const keys = KEYBOARD_LAYOUT.filter((k) => k.row === row);
      const width = keys.reduce((s, k) => s + k.w, 0);
      expect(width).toBeCloseTo(15, 5);
      // contiguous, no overlap
      keys.reduce((x, k) => {
        expect(k.x).toBeCloseTo(x, 5);
        return x + k.w;
      }, 0);
    }
  });

  it('centres the board on the origin', () => {
    const xs = KEYBOARD_LAYOUT.map((k) => keyCenter(k).x);
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 1);
  });

  it('resolves event codes, typed characters and BACKSPACE', () => {
    expect(resolveKeyCode('KeyA')).toBe('KeyA');
    expect(resolveKeyCode('a')).toBe('KeyA');
    expect(resolveKeyCode('A')).toBe('KeyA');
    expect(resolveKeyCode('7')).toBe('Digit7');
    expect(resolveKeyCode(' ')).toBe('Space');
    expect(resolveKeyCode('?')).toBe('Slash');
    expect(resolveKeyCode('BACKSPACE')).toBe('Backspace');
    expect(resolveKeyCode('é')).toBeUndefined();
    expect(resolveKeyCode('F13')).toBeUndefined();
    expect(keyIndex('Space')).toBeDefined();
    expect(keyIndex('Nope')).toBeUndefined();
  });

  it('maps every printable ASCII character (32..126) to a key', () => {
    for (let c = 32; c <= 126; c++) {
      const code = resolveKeyCode(String.fromCharCode(c));
      expect(code, `char ${c}`).toBeDefined();
      expect(keyIndex(code as string)).toBeDefined();
    }
  });
});

describe('springStep', () => {
  it('converges to the target and snaps', () => {
    let s = { depth: 0, velocity: 0 };
    for (let i = 0; i < 60; i++) s = springStep(s, 1, 1 / 60);
    expect(s).toEqual({ depth: 1, velocity: 0 });
  });
  it('is at rest when already at the target', () => {
    expect(springStep({ depth: 0, velocity: 0 }, 0, 0.016)).toEqual({ depth: 0, velocity: 0 });
  });
});

describe('shared materials', () => {
  it('caches one shared, dithered material per key', () => {
    const a = getKitMaterial('beige');
    expect(getKitMaterial('beige')).toBe(a);
    expect(getKitMaterial('keycap')).not.toBe(a);
    expect(a.userData.shared).toBe(true);
    expect(a.dithering).toBe(true);
    expect(a.onBeforeCompile).toBeTypeOf('function');
    for (const key of Object.keys(FLAT_MATERIALS) as (keyof typeof FLAT_MATERIALS)[]) {
      expect(getKitMaterial(key).userData.shared).toBe(true);
    }
    for (const key of Object.keys(TEXTURE_SETS) as (keyof typeof TEXTURE_SETS)[]) {
      expect(getKitMaterial(key).userData.shared).toBe(true);
    }
  });

  it('builds texture urls under /assets/textures', () => {
    expect(textureUrls('felt')).toEqual({
      map: '/assets/textures/fabric_leather_01_diff.webp',
      normalMap: '/assets/textures/fabric_leather_01_nor.webp',
      arm: '/assets/textures/fabric_leather_01_arm.webp',
    });
  });

  it('upgrades in place: sRGB diffuse, linear normal and ARM, green tinted felt', () => {
    const flat = getKitMaterial('felt');
    const t = { map: new Texture(), normalMap: new Texture(), arm: new Texture() };
    const m = upgradeKitMaterial('felt', t);
    expect(m).toBe(flat);
    expect(isKitMaterialUpgraded('felt')).toBe(true);
    expect(m.map?.colorSpace).toBe(SRGBColorSpace);
    expect(m.normalMap?.colorSpace).toBe(NoColorSpace);
    expect(m.aoMap).toBe(t.arm);
    expect(m.roughnessMap).toBe(t.arm);
    expect(m.metalnessMap).toBe(t.arm);
    expect(t.arm.colorSpace).toBe(NoColorSpace);
    expect(m.color.getHexString()).toBe('8ea46e'.toLowerCase());
    // second upgrade is a no-op
    const other = new Texture();
    upgradeKitMaterial('felt', { ...t, map: other });
    expect(m.map).toBe(t.map);
  });

  it('configures retro filtering and marks textures shared', () => {
    const tex = configureKitTexture(new Texture(), true, [2, 3]);
    expect(tex.magFilter).toBe(1003); // NearestFilter
    expect(tex.repeat.toArray()).toEqual([2, 3]);
    expect(tex.userData.shared).toBe(true);
  });

  it('disposeKitMaterials frees and resets the cache', () => {
    const a = getKitMaterial('paper');
    const spy = vi.spyOn(a, 'dispose');
    disposeKitMaterials();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(getKitMaterial('paper')).not.toBe(a);
  });
});

describe('retro look', () => {
  it('toggles snapping and resolution by tier without touching programs', () => {
    expect(setKitTier('HIGH').snap).toBe(true);
    expect(retroUniforms.uSnapOn.value).toBe(1);
    setKitTier('LOW');
    expect(getKitTier()).toBe('LOW');
    expect(retroUniforms.uSnapOn.value).toBe(0);
    expect(retroUniforms.uSnapRes.value).toEqual(new Vector2(RETRO_BY_TIER.LOW.snapWidth, RETRO_BY_TIER.LOW.snapHeight));
    setKitTier('MEDIUM');
    expect(retroUniforms.uSnapOn.value).toBe(1);
    expect(dustCountForTier()).toBe(70);
  });

  it('injects the snap chunk and shared uniforms into the vertex shader', () => {
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: 'void main() {\n#include <project_vertex>\n}',
      fragmentShader: '',
    };
    patchRetroShader(shader as never);
    expect(shader.vertexShader).toContain('uniform float uSnapOn;');
    expect(shader.vertexShader).toContain(SNAP_VERTEX_CHUNK.trim().split('\n')[1]);
    expect(shader.uniforms.uSnapOn).toBe(retroUniforms.uSnapOn);
    expect(shader.uniforms.uSnapRes).toBe(retroUniforms.uSnapRes);
  });
});

describe('shared noise texture', () => {
  it('is generated once, shared and deterministic', () => {
    const a = getNoiseTexture();
    expect(getNoiseTexture()).toBe(a);
    expect(a.userData.shared).toBe(true);
    expect(generateNoiseBytes(8)).toEqual(generateNoiseBytes(8));
    expect(generateNoiseBytes(8, 1)).not.toEqual(generateNoiseBytes(8, 2));
    expect(generateNoiseBytes(8)).toHaveLength(8 * 8 * 4);
  });
});

describe('pure helpers', () => {
  it('dust positions stay inside the box and are deterministic', () => {
    const p = dustPositions(50, [4, 2, 6]);
    expect(p).toHaveLength(150);
    for (let i = 0; i < 50; i++) {
      expect(Math.abs(p[i * 3])).toBeLessThanOrEqual(2);
      expect(Math.abs(p[i * 3 + 1])).toBeLessThanOrEqual(1);
      expect(Math.abs(p[i * 3 + 2])).toBeLessThanOrEqual(3);
    }
    expect(dustPositions(50, [4, 2, 6])).toEqual(p);
  });

  it('bulged plane is higher in the middle than at the edge', () => {
    const g = makeBulgedPlane(1, 0.75, 0.05);
    const pos = g.attributes.position;
    let max = -1;
    let edge = 1;
    for (let i = 0; i < pos.count; i++) {
      max = Math.max(max, pos.getZ(i));
      if (Math.abs(pos.getX(i)) === 0.5) edge = Math.min(edge, pos.getZ(i));
    }
    expect(max).toBeCloseTo(0.05, 5);
    expect(edge).toBeCloseTo(0, 5);
    g.dispose();
  });

  it('dial helpers: tuning, needle travel, ticks and scale drawing', () => {
    expect(tuningToMHz(0)).toBe(88);
    expect(tuningToMHz(1)).toBe(108);
    expect(tuningToMHz(5)).toBe(108);
    expect(needleX(0)).toBeCloseTo(-NEEDLE_TRAVEL / 2);
    expect(needleX(1)).toBeCloseTo(NEEDLE_TRAVEL / 2);
    expect(needleX(0.5)).toBeCloseTo(0);
    const ticks = dialTicks();
    expect(ticks).toHaveLength(21);
    expect(ticks.filter((t) => t.major).map((t) => t.mhz)).toEqual([88, 92, 96, 100, 104, 108]);
    const ctx = { fillStyle: '', strokeStyle: '', font: '', textAlign: 'left' as CanvasTextAlign, fillRect: vi.fn(), fillText: vi.fn() };
    drawDialScale(ctx, 256, 48);
    expect(ctx.fillRect).toHaveBeenCalledTimes(1 + 21);
    expect(ctx.fillText).toHaveBeenCalledTimes(6);
  });

  it('strip length is clamped', () => {
    expect(stripLength(0)).toBeGreaterThan(0);
    expect(stripLength(1)).toBe(STRIP_MAX_LENGTH);
    expect(stripLength(9)).toBe(STRIP_MAX_LENGTH);
    expect(stripLength(0.5)).toBeCloseTo(STRIP_MAX_LENGTH / 2);
  });
});
