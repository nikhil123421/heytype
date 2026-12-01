/**
 * Thermal receipt printer: body, lid, paper roll, roller, slot and a paper
 * strip that extrudes upward out of the slot. 7 draw calls, about 250 triangles.
 *
 * `extrude` (0..1) scales the strip length (max `STRIP_MAX_LENGTH`). The strip
 * is a unit plane scaled in place, so the ticket texture is stretched with it;
 * reveal the print by animating the texture `offset` on the caller side.
 * `ticketMap` (CanvasTexture) is owned by the caller.
 */
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import { MeshStandardMaterial, SRGBColorSpace, type Mesh, type Texture } from 'three';
import { getKitMaterial } from './materials';
import type { ModelProps } from './models';

export const STRIP_MAX_LENGTH = 0.32;
export const STRIP_WIDTH = 0.08;
const MIN_LEN = 0.0005;

/** Strip length in metres for an extrusion 0..1. Pure. */
export function stripLength(extrude: number): number {
  return Math.max(MIN_LEN, Math.min(1, Math.max(0, extrude)) * STRIP_MAX_LENGTH);
}

export interface ThermalPrinterHandle {
  setExtrude(v: number): void;
  readonly strip: Mesh | null;
}

export interface ThermalPrinterProps extends ModelProps {
  extrude?: number;
  ticketMap?: Texture | null;
  ref?: Ref<ThermalPrinterHandle>;
}

export function ThermalPrinter({
  name = 'thermal-printer',
  position,
  rotation,
  scale,
  castShadow = false,
  extrude = 0,
  ticketMap = null,
  ref,
}: ThermalPrinterProps) {
  const strip = useRef<Mesh>(null);
  const stripMaterial = useMemo(() => {
    if (!ticketMap) return null;
    ticketMap.colorSpace = SRGBColorSpace;
    return new MeshStandardMaterial({ map: ticketMap, roughness: 0.9 });
  }, [ticketMap]);
  useEffect(() => () => stripMaterial?.dispose(), [stripMaterial]);

  useImperativeHandle(
    ref,
    () => ({
      setExtrude(v) {
        if (strip.current) strip.current.scale.y = stripLength(v);
      },
      get strip() {
        return strip.current;
      },
    }),
    [],
  );

  return (
    <group name={name} position={position} rotation={rotation} scale={typeof scale === 'number' ? [scale, scale, scale] : scale}>
      <mesh name="printer-body" position={[0, 0.06, 0]} material={getKitMaterial('beige')} castShadow={castShadow}>
        <boxGeometry args={[0.22, 0.12, 0.18]} />
      </mesh>
      <mesh name="printer-lid" position={[0, 0.128, -0.02]} material={getKitMaterial('keycapDark')} castShadow={castShadow}>
        <boxGeometry args={[0.2, 0.016, 0.13]} />
      </mesh>
      <mesh name="printer-roll" position={[0, 0.1, -0.06]} rotation={[0, 0, Math.PI / 2]} material={getKitMaterial('paper')}>
        <cylinderGeometry args={[0.035, 0.035, 0.1, 12]} />
      </mesh>
      <mesh name="printer-roller" position={[0, 0.136, 0.055]} rotation={[0, 0, Math.PI / 2]} material={getKitMaterial('tapeBlack')}>
        <cylinderGeometry args={[0.008, 0.008, 0.11, 8]} />
      </mesh>
      <mesh name="printer-slot" position={[0, 0.1365, 0.075]} material={getKitMaterial('void')}>
        <boxGeometry args={[0.1, 0.002, 0.012]} />
      </mesh>
      <mesh name="printer-led" position={[0.08, 0.121, 0.091]} material={getKitMaterial('needle')}>
        <boxGeometry args={[0.008, 0.004, 0.002]} />
      </mesh>
      <mesh
        name="paper-strip"
        ref={strip}
        position={[0, 0.1375, 0.075]}
        scale={[STRIP_WIDTH, stripLength(extrude), 1]}
        material={stripMaterial ?? getKitMaterial('paper')}
      >
        <planeGeometry args={[1, 1]} onUpdate={(g) => g.translate(0, 0.5, 0)} />
      </mesh>
    </group>
  );
}
