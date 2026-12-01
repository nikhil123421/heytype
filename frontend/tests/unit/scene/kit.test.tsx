import ReactThreeTestRenderer from '@react-three/test-renderer';
import { createRef, type ReactElement } from 'react';
import { InstancedMesh, Mesh, Object3D, Points, ShaderMaterial } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeTree } from '../../../src/scene/dispose';
import {
  AlarmClockModel,
  Crt,
  CrtModel,
  DeskLamp,
  DeskLampModel,
  Desk,
  Dust,
  GlbModel,
  IdBadge,
  KEY_COUNT,
  KEY_REST_Y,
  Keyboard,
  Locker,
  LockerDoor,
  RadioDial,
  RainWindow,
  Table,
  ThermalPrinter,
  VhsTape,
  disposeKitMaterials,
  getKitMaterial,
  isKitMaterialUpgraded,
  keyIndex,
  measureObject,
  preloadKitModels,
  setKitTier,
  STRIP_MAX_LENGTH,
  MODEL_IDS,
  type KeyboardHandle,
  type RadioDialHandle,
  type ThermalPrinterHandle,
} from '../../../src/scene/kit';
import * as drei from '@react-three/drei';

vi.mock('@react-three/drei', async () => {
  const three = await import('three');
  const textures = new Map<string, InstanceType<typeof three.Texture>>();
  const tex = (u: string) => {
    let t = textures.get(u);
    if (!t) {
      t = new three.Texture();
      textures.set(u, t);
    }
    return t;
  };
  let scene: InstanceType<typeof three.Group> | null = null;
  const useGLTF = Object.assign(
    vi.fn(() => {
      if (!scene) {
        scene = new three.Group();
        const mat = new three.MeshStandardMaterial({ map: new three.Texture() });
        scene.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), mat));
      }
      return { scene };
    }),
    { preload: vi.fn() },
  );
  const useTexture = vi.fn((input: unknown) => {
    if (Array.isArray(input)) return input.map((u: string) => tex(u));
    if (typeof input === 'string') return tex(input);
    return Object.fromEntries(Object.entries(input as Record<string, string>).map(([k, u]) => [k, tex(u)]));
  });
  return { useGLTF, useTexture };
});

async function mount(el: ReactElement) {
  return ReactThreeTestRenderer.create(el);
}

const find = (root: Object3D, name: string) => root.getObjectByName(name);
const mustFind = <T extends Object3D>(root: Object3D, name: string): T => {
  const o = root.getObjectByName(name);
  expect(o, `object "${name}"`).toBeDefined();
  return o as T;
};

beforeEach(() => setKitTier('HIGH'));
afterEach(() => {
  disposeKitMaterials();
  vi.restoreAllMocks();
});

describe('Keyboard', () => {
  it('creates one keycap instance per layout key and a base', async () => {
    const r = await mount(<Keyboard />);
    const keys = mustFind<InstancedMesh>(r.scene.instance, 'keyboard-keys');
    expect(keys).toBeInstanceOf(InstancedMesh);
    expect(keys.count).toBe(KEY_COUNT);
    expect(keys.instanceColor).not.toBeNull();
    expect(find(r.scene.instance, 'keyboard')).toBeDefined();
    expect(find(r.scene.instance, 'keyboard-base')).toBeDefined();
    await r.unmount();
  });

  it('setKeyPressed lowers only the addressed instance, release returns it', async () => {
    const ref = createRef<KeyboardHandle>();
    const r = await mount(<Keyboard ref={ref} />);
    const handle = ref.current as KeyboardHandle;
    expect(handle.count).toBe(KEY_COUNT);
    const mesh = mustFind<InstancedMesh>(r.scene.instance, 'keyboard-keys');
    const yOf = (i: number) => {
      const m = new Object3D();
      const mat = new (mesh.instanceMatrix.array.constructor as new (n: number) => Float32Array)(0);
      void mat;
      mesh.getMatrixAt(i, m.matrix);
      return m.matrix.elements[13];
    };
    const a = keyIndex('KeyA') as number;
    const b = keyIndex('KeyB') as number;
    expect(yOf(a)).toBeCloseTo(KEY_REST_Y, 6);

    expect(handle.setKeyPressed('a')).toBe(true); // typed character resolves to KeyA
    expect(handle.setKeyPressed('NoSuchKey')).toBe(false);
    expect(handle.step(1)).toBe(false); // converged
    expect(yOf(a)).toBeLessThan(KEY_REST_Y - 0.003);
    expect(yOf(b)).toBeCloseTo(KEY_REST_Y, 6);
    expect(handle.getKeyY('KeyA')).toBeCloseTo(yOf(a), 5);
    expect(handle.getKeyY('KeyB')).toBeCloseTo(KEY_REST_Y, 6);
    expect(handle.getKeyY('zzz')).toBeUndefined();

    expect(handle.setKeyPressed('KeyA', false)).toBe(true);
    handle.step(1);
    expect(yOf(a)).toBeCloseTo(KEY_REST_Y, 6);
    await r.unmount();
  });

  it('reports motion while a key is still travelling', async () => {
    const ref = createRef<KeyboardHandle>();
    const r = await mount(<Keyboard ref={ref} />);
    const handle = ref.current as KeyboardHandle;
    handle.setKeyPressed('Space');
    expect(handle.step(0.01)).toBe(true);
    expect(handle.step(1)).toBe(false);
    await r.unmount();
  });

  it('is cheap: 2 draw calls and 708 triangles', async () => {
    const r = await mount(<Keyboard />);
    expect(measureObject(r.scene.instance)).toEqual({ drawCalls: 2, triangles: 12 + 12 * KEY_COUNT, meshes: 2 });
    await r.unmount();
  });

  it('disposes its geometries but never the shared materials', async () => {
    const r = await mount(<Keyboard />);
    const shared = [getKitMaterial('beige'), getKitMaterial('keycap')];
    const spies = shared.map((m) => vi.spyOn(m, 'dispose'));
    const counts = disposeTree(r.scene.instance);
    expect(counts.geometries).toBe(2);
    expect(counts.materials).toBe(0);
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
    await r.unmount();
  });
});

describe('Crt', () => {
  it('has body parts and an addressable screen plane', async () => {
    const r = await mount(<Crt />);
    for (const n of ['crt', 'crt-bezel', 'crt-tube', 'crt-stand', 'crt-led', 'crt-screen']) expect(find(r.scene.instance, n), n).toBeDefined();
    const screen = mustFind<Mesh>(r.scene.instance, 'crt-screen');
    expect((screen.material as { toneMapped: boolean }).toneMapped).toBe(false);
    await r.unmount();
  });

  it('screen is black when unpowered and per instance (not shared)', async () => {
    const r = await mount(<Crt powered={false} />);
    const screen = mustFind<Mesh>(r.scene.instance, 'crt-screen');
    const mat = screen.material as { color: { getHexString(): string }; userData: { shared?: boolean } };
    expect(mat.color.getHexString()).toBe('050605');
    expect(mat.userData.shared).toBeUndefined();
    await r.unmount();
  });

  it('CrtModel mounts the GLB body plus the screen plane', async () => {
    const r = await mount(<CrtModel variant="television_02" />);
    expect(find(r.scene.instance, 'crt-model')).toBeDefined();
    expect(find(r.scene.instance, 'crt-model-body')).toBeDefined();
    expect(find(r.scene.instance, 'crt-screen')).toBeDefined();
    await r.unmount();
  });

  it('disposes the screen geometry and material on unmount', async () => {
    const r = await mount(<Crt />);
    const screen = mustFind<Mesh>(r.scene.instance, 'crt-screen');
    const g = vi.spyOn(screen.geometry, 'dispose');
    const m = vi.spyOn(screen.material as { dispose(): void }, 'dispose');
    await r.unmount();
    expect(g).toHaveBeenCalled();
    expect(m).toHaveBeenCalled();
  });
});

describe('Desk and Table', () => {
  it('flat variants mount with named parts and no texture loading', async () => {
    const useTexture = vi.mocked(drei.useTexture);
    useTexture.mockClear();
    const r = await mount(
      <>
        <Desk textured={false} />
        <Table textured={false} />
      </>,
    );
    for (const n of ['desk', 'desk-top', 'desk-drawer-unit', 'table', 'table-top', 'table-felt', 'table-leg-0', 'table-leg-3']) {
      expect(find(r.scene.instance, n), n).toBeDefined();
    }
    expect(useTexture).not.toHaveBeenCalled();
    await r.unmount();
  });

  it('textured table upgrades the shared felt (green) and wood materials', async () => {
    const r = await mount(<Table />);
    expect(isKitMaterialUpgraded('felt')).toBe(true);
    expect(isKitMaterialUpgraded('wood')).toBe(true);
    const felt = mustFind<Mesh>(r.scene.instance, 'table-felt').material as ReturnType<typeof getKitMaterial>;
    expect(felt).toBe(getKitMaterial('felt'));
    expect(felt.userData.shared).toBe(true);
    expect(felt.map).not.toBeNull();
    const c = felt.color;
    expect(c.g).toBeGreaterThan(c.r);
    expect(c.g).toBeGreaterThan(c.b);
    const counts = disposeTree(r.scene.instance);
    expect(counts.materials).toBe(0);
    expect(counts.textures).toBe(0);
    await r.unmount();
  });
});

describe('DeskLamp', () => {
  it('has named parts and one non-shadow warm light', async () => {
    const r = await mount(<DeskLamp />);
    for (const n of ['desk-lamp', 'desk-lamp-base', 'desk-lamp-arm-lower', 'desk-lamp-arm-upper', 'desk-lamp-shade', 'desk-lamp-bulb', 'desk-lamp-light']) {
      expect(find(r.scene.instance, n), n).toBeDefined();
    }
    const light = mustFind<Object3D & { castShadow: boolean; color: { getHexString(): string } }>(r.scene.instance, 'desk-lamp-light');
    expect(light.castShadow).toBe(false);
    expect(light.color.getHexString()).toBe('e08a3a');
    await r.unmount();
  });
});

describe('VhsTape', () => {
  it('has shell, label and reels; label uses the supplied texture', async () => {
    const r = await mount(<VhsTape />);
    for (const n of ['vhs-tape', 'vhs-shell', 'vhs-label', 'vhs-window', 'vhs-reel-left', 'vhs-reel-right']) expect(find(r.scene.instance, n), n).toBeDefined();
    expect((mustFind<Mesh>(r.scene.instance, 'vhs-label').material as { userData: { shared?: boolean } }).userData.shared).toBe(true);
    await r.unmount();
  });
});

describe('Dust', () => {
  it('uses the tier particle count and one draw call', async () => {
    for (const [tier, n] of [['HIGH', 120], ['MEDIUM', 70], ['LOW', 30]] as const) {
      const r = await mount(<Dust tier={tier} />);
      const pts = mustFind<Points>(r.scene.instance, 'dust-points');
      expect(pts).toBeInstanceOf(Points);
      expect(pts.geometry.attributes.position.count).toBe(n);
      expect(measureObject(r.scene.instance).drawCalls).toBe(1);
      await r.unmount();
    }
  });

  it('disposes its geometry and material on unmount', async () => {
    const r = await mount(<Dust count={10} />);
    const pts = mustFind<Points>(r.scene.instance, 'dust-points');
    const g = vi.spyOn(pts.geometry, 'dispose');
    const m = vi.spyOn(pts.material as { dispose(): void }, 'dispose');
    await r.unmount();
    expect(g).toHaveBeenCalled();
    expect(m).toHaveBeenCalled();
  });
});

describe('RainWindow', () => {
  it('has a streak-shader glass plane and a frame', async () => {
    const r = await mount(<RainWindow animate={false} time={3} />);
    const glass = mustFind<Mesh>(r.scene.instance, 'rain-glass');
    expect(glass.material).toBeInstanceOf(ShaderMaterial);
    const mat = glass.material as ShaderMaterial;
    expect(mat.uniforms.uTime.value).toBe(3);
    expect(mat.uniforms.uNoise.value.userData.shared).toBe(true);
    expect(find(r.scene.instance, 'rain-frame')).toBeDefined();
    // the shared noise texture is never disposed with the scene
    const spy = vi.spyOn(mat.uniforms.uNoise.value, 'dispose');
    disposeTree(r.scene.instance);
    expect(spy).not.toHaveBeenCalled();
    await r.unmount();
  });
});

describe('RadioDial', () => {
  function fakeCanvas() {
    const ctx = { fillStyle: '', strokeStyle: '', font: '', textAlign: 'left', fillRect: vi.fn(), fillText: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    return ctx;
  }

  it('has dial, needle, knob and LED, draws the scale and moves the needle', async () => {
    const ctx = fakeCanvas();
    const ref = createRef<RadioDialHandle>();
    const r = await mount(<RadioDial ref={ref} tuning={0} />);
    for (const n of ['radio', 'radio-body', 'radio-speaker', 'radio-dial-plate', 'radio-needle', 'radio-knob', 'radio-led']) {
      expect(find(r.scene.instance, n), n).toBeDefined();
    }
    expect(ctx.fillRect).toHaveBeenCalled();
    const needle = mustFind<Mesh>(r.scene.instance, 'radio-needle');
    expect(needle.position.x).toBeCloseTo(-0.17, 5);
    ref.current?.setTuning(1);
    expect(needle.position.x).toBeCloseTo(0.17, 5);
    expect(ref.current?.needle).toBe(needle);
    const led = mustFind<Mesh>(r.scene.instance, 'radio-led');
    ref.current?.setLed(true, '#00ff00');
    expect((led.material as { color: { getHexString(): string } }).color.getHexString()).toBe('00ff00');
    await r.unmount();
  });

  it('survives a missing 2D context', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const r = await mount(<RadioDial />);
    expect(find(r.scene.instance, 'radio-dial-plate')).toBeDefined();
    await r.unmount();
  });
});

describe('ThermalPrinter', () => {
  it('has named parts and a strip that extrudes', async () => {
    const ref = createRef<ThermalPrinterHandle>();
    const r = await mount(<ThermalPrinter ref={ref} />);
    for (const n of ['thermal-printer', 'printer-body', 'printer-lid', 'printer-roll', 'printer-roller', 'printer-slot', 'paper-strip']) {
      expect(find(r.scene.instance, n), n).toBeDefined();
    }
    const strip = mustFind<Mesh>(r.scene.instance, 'paper-strip');
    expect(strip.scale.y).toBeLessThan(0.001);
    ref.current?.setExtrude(1);
    expect(strip.scale.y).toBeCloseTo(STRIP_MAX_LENGTH, 6);
    expect(ref.current?.strip).toBe(strip);
    // the strip grows away from the slot: geometry spans y 0..1
    strip.geometry.computeBoundingBox();
    expect(strip.geometry.boundingBox?.min.y).toBeCloseTo(0, 6);
    expect(strip.geometry.boundingBox?.max.y).toBeCloseTo(1, 6);
    await r.unmount();
  });

  it('disposes the strip geometry', async () => {
    const r = await mount(<ThermalPrinter />);
    const strip = mustFind<Mesh>(r.scene.instance, 'paper-strip');
    const g = vi.spyOn(strip.geometry, 'dispose');
    await r.unmount();
    expect(g).toHaveBeenCalled();
  });
});

describe('Locker and IdBadge', () => {
  it('Locker has frame, shelves, door and a hinge pivot that opens', async () => {
    const r = await mount(<Locker textured={false} open={1} shelves={3} />);
    for (const n of ['locker', 'locker-frame', 'locker-back', 'locker-top', 'locker-shelf-0', 'locker-shelf-2', 'locker-door', 'locker-door-pivot', 'locker-door-panel', 'locker-handle', 'locker-vent-0']) {
      expect(find(r.scene.instance, n), n).toBeDefined();
    }
    expect(mustFind<Object3D>(r.scene.instance, 'locker-door-pivot').rotation.y).toBeCloseTo(-1, 6);
    await r.unmount();
  });

  it('textured locker shares the upgraded rusty paint material', async () => {
    const r = await mount(<LockerDoor />);
    expect(isKitMaterialUpgraded('lockerPaint')).toBe(true);
    expect((mustFind<Mesh>(r.scene.instance, 'locker-door-panel').material as { userData: { shared?: boolean } }).userData.shared).toBe(true);
    await r.unmount();
  });

  it('IdBadge has card, face, clip and a swing pivot', async () => {
    const r = await mount(<IdBadge swing={0.2} />);
    for (const n of ['id-badge', 'badge-pivot', 'badge-card', 'badge-face', 'badge-clip']) expect(find(r.scene.instance, n), n).toBeDefined();
    expect(mustFind<Object3D>(r.scene.instance, 'badge-pivot').rotation.z).toBeCloseTo(0.2, 6);
    await r.unmount();
  });
});

describe('GLB wrappers', () => {
  it('render a clone with shared, retro-prepared resources that disposeTree skips', async () => {
    const r = await mount(<DeskLampModel position={[1, 0, 0]} />);
    const root = mustFind<Object3D>(r.scene.instance, 'model-desk-lamp');
    let mesh: Mesh | undefined;
    root.traverse((o) => {
      if (o instanceof Mesh) mesh = o;
    });
    expect(mesh).toBeDefined();
    const m = mesh as Mesh;
    expect(m.geometry.userData.shared).toBe(true);
    const mat = m.material as { userData: { shared?: boolean }; dithering: boolean; map: { magFilter: number; userData: { shared?: boolean } } };
    expect(mat.userData.shared).toBe(true);
    expect(mat.dithering).toBe(true);
    expect(mat.map.magFilter).toBe(1003);
    const geoSpy = vi.spyOn(m.geometry, 'dispose');
    const counts = disposeTree(r.scene.instance);
    expect(geoSpy).not.toHaveBeenCalled();
    expect(counts).toEqual({ geometries: 0, materials: 0, textures: 0 });
    await r.unmount();
  });

  it('GlbModel requests the right file without Draco, and named wrappers pass a default name', async () => {
    vi.mocked(drei.useGLTF).mockClear();
    const r = await mount(
      <>
        <GlbModel id="Television_01" name="a" />
        <AlarmClockModel />
      </>,
    );
    expect(vi.mocked(drei.useGLTF)).toHaveBeenCalledWith('/assets/models/Television_01.glb', false);
    expect(vi.mocked(drei.useGLTF)).toHaveBeenCalledWith('/assets/models/alarm_clock_01.glb', false);
    expect(find(r.scene.instance, 'a')).toBeDefined();
    expect(find(r.scene.instance, 'model-alarm-clock')).toBeDefined();
    await r.unmount();
  });

  it('preloadKitModels warms every model', () => {
    const preload = (drei.useGLTF as unknown as { preload: ReturnType<typeof vi.fn> }).preload;
    preload.mockClear();
    preloadKitModels();
    expect(preload).toHaveBeenCalledTimes(MODEL_IDS.length);
    expect(preload).toHaveBeenCalledWith('/assets/models/ornate_mirror_01.glb', false);
  });
});

describe('budget report', () => {
  it('stays within modest draw-call and triangle budgets', async () => {
    const rows: Record<string, { drawCalls: number; triangles: number }> = {};
    const cases: [string, ReactElement][] = [
      ['Keyboard', <Keyboard />],
      ['Crt', <Crt />],
      ['Desk', <Desk textured={false} />],
      ['Table', <Table textured={false} />],
      ['DeskLamp', <DeskLamp />],
      ['VhsTape', <VhsTape />],
      ['Dust(HIGH)', <Dust tier="HIGH" />],
      ['RainWindow', <RainWindow animate={false} />],
      ['ThermalPrinter', <ThermalPrinter />],
      ['Locker', <Locker textured={false} />],
      ['IdBadge', <IdBadge />],
    ];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    cases.push(['RadioDial', <RadioDial />]);
    for (const [label, el] of cases) {
      const r = await mount(el);
      rows[label] = measureObject(r.scene.instance);
      await r.unmount();
    }
    console.info('kit budget', JSON.stringify(rows));
    for (const [label, s] of Object.entries(rows)) {
      expect(s.drawCalls, label).toBeLessThanOrEqual(20);
      expect(s.triangles, label).toBeLessThanOrEqual(1000);
    }
  });
});
