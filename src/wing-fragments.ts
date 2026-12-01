import { BufferGeometry } from 'three';
import { bakeVoxels } from '../proto/three/src/voxel-geometry.ts';
import type { EnemyKind } from './enemy-kinds.ts';
import { aceAirframe } from './models-roster.ts';
import { enemyAirframe, gnatGeometry } from './models.ts';
import { buildFaces, type VoxelModel } from './voxel.ts';

export type WreckKind = EnemyKind | 'ace';
export type HullPiece = { geometry: BufferGeometry; center: [number, number, number] };

function centerPiece(geometry: BufferGeometry): HullPiece {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const center: HullPiece['center'] = [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2];
  geometry.translate(-center[0], -center[1], -center[2]);
  return { geometry, center };
}

/** Split the exact low-LOD grid. New cut faces use the dark interior material.
 * The Aegis ejects its entire forehead; the bomber loses left and right batteries. */
export function hullPieces(kind: WreckKind): HullPiece[] {
  if (kind === 'gnat') {
    const hull = gnatGeometry(false);
    const vertices = hull.getAttribute('position');
    const triangles = hull.index!.array;
    const parts: number[][] = [[], []];
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
      parts[Number(vertices.getX(a) + vertices.getX(b) + vertices.getX(c) > 0)].push(a, b, c);
    }
    const pieces = parts.map(indices => {
      const part = hull.clone();
      part.setIndex(indices);
      const compact = part.toNonIndexed();
      part.dispose();
      return centerPiece(compact);
    });
    hull.dispose();
    return pieces;
  }
  const { faces, size, palette } = kind === 'ace' ? aceAirframe(false) : enemyAirframe(kind);
  const bounds = (axis: 'x' | 'y' | 'z') => [Math.min(...faces.map(f => f[axis])), Math.max(...faces.map(f => f[axis]))];
  const [left, right] = bounds('x'), [front, back] = bounds('y'), [bottom, top] = bounds('z');
  const width = right - left + 1, length = back - front + 1, height = top - bottom + 1;
  const cells = width * length * height;
  const boundaries = new Uint8Array(cells), paint = new Uint8Array(cells);
  for (const f of faces) {
    const i = ((f.z - bottom) * length + f.y - front) * width + f.x - left;
    paint[i] = f.material;
    if (f.side === 1) boundaries[i] |= 1;
    if (f.side === 0) boundaries[i] |= 2;
  }
  const parts: VoxelModel[] = Array.from({length: 3}, () => ({
    width, length, height, data: new Uint8Array(cells), pivot: [-left, -front, -bottom],
  }));
  for (let iz = 0; iz < height; iz++) for (let iy = 0; iy < length; iy++) {
    let inside = false;
    for (let ix = 0; ix < width; ix++) {
      const i = (iz * length + iy) * width + ix;
      if (boundaries[i] & 1) inside = true;
      if (inside) {
        const x = left + ix;
        let part = Math.abs(x) <= width * 0.19 ? 0 : x < 0 ? 1 : 2;
        if (kind === 'aegis') part = iy < length * 0.35 ? 0 : x < 0 ? 1 : 2;
        parts[part].data[i] = paint[i] || 1;
      }
      if (boundaries[i] & 2) inside = false;
    }
  }
  return parts.filter(part => part.data.some(Boolean)).map(part => centerPiece(bakeVoxels(buildFaces(part), palette, size)));
}
