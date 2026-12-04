import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import grids from './data/wing-grid.json' with { type: 'json' };
import { ENEMY_TIER_SWATCHES, enemyTier } from './data/enemy-palette.ts';
import { buildFaces, type VoxelModel } from './voxel.ts';

type Kind = keyof typeof grids;
const decoded = new Map<Kind, VoxelModel>();

function unpack(kind: Kind): VoxelModel {
  const cached = decoded.get(kind);
  if (cached) return cached;
  const { width, length, height, cells } = grids[kind];
  const model: VoxelModel = {
    width, length, height,
    pivot: [(width - 1) / 2, (length - 1) / 2, (height - 1) / 2],
    data: Uint8Array.from(atob(cells), c => c.charCodeAt(0)),
  };
  decoded.set(kind, model);
  return model;
}

function coarseGrid(source: VoxelModel, materials: number): VoxelModel {
  const width = Math.ceil(source.width / 2), length = Math.ceil(source.length / 2), height = Math.ceil(source.height / 2);
  const data = new Uint8Array(width * length * height);
  const votes = new Uint8Array(data.length * materials);
  for (let z = 0; z < source.height; z++) for (let y = 0; y < source.length; y++) for (let x = 0; x < source.width; x++) {
    const material = source.data[(z * source.length + y) * source.width + x];
    const cell = (Math.floor(z / 2) * length + Math.floor(y / 2)) * width + Math.floor(x / 2);
    votes[cell * materials + material]++;
  }
  for (let cell = 0; cell < data.length; cell++) {
    const start = cell * materials;
    let dominant = 0, solid = 0;
    for (let material = 1; material < materials; material++) {
      const count = votes[start + material];
      solid += count;
      if (count && (!dominant || count >= votes[start + dominant])) dominant = material;
    }
    if (solid >= 2) data[cell] = dominant;
  }
  return { width, length, height, data, pivot: source.pivot.map(p => (p - 0.5) / 2) as VoxelModel['pivot'] };
}

const recolored = new Map<Kind, string[]>();

/** Repaint a source livery into the hostile faction palette: the largest painted area becomes the hull. */
export function factionPalette(kind: Kind): string[] {
  const cached = recolored.get(kind);
  if (cached) return cached;
  const { data } = unpack(kind), count = grids[kind].palette.length;
  const area = new Array<number>(count).fill(0);
  for (const material of data) if (material) area[material - 1]++;
  const ranked = area.map((cells, index) => ({ cells, index })).sort((a, b) => b.cells - a.cells || a.index - b.index);
  const swatches = ENEMY_TIER_SWATCHES[enemyTier(kind)], palette = new Array<string>(count);
  ranked.forEach(({ index }, rank) => { palette[index] = swatches[Math.min(rank, swatches.length - 1)]; });
  recolored.set(kind, palette);
  return palette;
}

/** Close-up models use the sampled GLB grid. Crowd LOD votes on each 2³ block. */
export function importedAirframe(kind: Kind, detailed: boolean) {
  const source = unpack(kind);
  const palette = [[0, 0, 0], ...factionPalette(kind).map(hex =>
    [0, 2, 4].map(start => parseInt(hex.slice(start, start + 2), 16)))];
  const model = detailed ? source : coarseGrid(source, palette.length);
  return { faces: buildFaces(model), palette, size: grids[kind].size * (detailed ? 1 : 2) };
}

/** Sample the converted drone's outline and livery for the 16/24-triangle swarm batch. */
export function importedGnat(detailed: boolean): BufferGeometry {
  const grid = unpack('gnat'), segments = detailed ? 12 : 8;
  const surface: { x: number; y: number; z: number; material: number }[] = [];
  for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid.width; x++) {
    for (let z = grid.height - 1; z >= 0; z--) {
      const material = grid.data[(z * grid.length + y) * grid.width + x];
      if (material) {
        surface.push({ x: x - grid.pivot[0], y: y - grid.pivot[1], z: z - grid.pivot[2], material });
        break;
      }
    }
  }
  const outline = Array.from({ length: segments }, (_, index) => {
    const angle = 2 * Math.PI * index / segments, dx = Math.sin(angle), dy = -Math.cos(angle);
    let best = surface[0], score = -Infinity;
    for (const point of surface) {
      // Penalize lateral offset from this ray so concave trailing edges survive.
      const rank = point.x * dx + point.y * dy - Math.abs(point.x * dy - point.y * dx) * 1.5;
      if (rank > score) { score = rank; best = point; }
    }
    return best;
  });
  const xs = outline.map(p => p.x), ys = outline.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const vertices = outline.map(p => [
    -4.3 + 8.6 * (p.x - minX) / Math.max(1, maxX - minX), p.z * 0.25,
    -4.4 + 7.9 * (p.y - minY) / Math.max(1, maxY - minY),
  ]);
  const positions: number[] = [], colors: number[] = [];
  const swatches = factionPalette('gnat').map(hex => new Color('#' + hex));
  for (const [index, point] of outline.entries()) {
    const next = (index + 1) % segments;
    positions.push(0, 1.25, 0, ...vertices[next], ...vertices[index]);
    positions.push(0, -0.95, 0, ...vertices[index], ...vertices[next]);
    // One color per facet keeps this budget proxy consistent with the voxel planes.
    const paint = swatches[point.material - 1];
    for (let vertex = 0; vertex < 3; vertex++) colors.push(paint.r, paint.g, paint.b);
    for (let vertex = 0; vertex < 3; vertex++) colors.push(paint.r * 0.45, paint.g * 0.45, paint.b * 0.45);
  }
  const mesh = new BufferGeometry();
  mesh.setAttribute('position', new Float32BufferAttribute(positions, 3));
  mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
  mesh.setIndex(Array.from({ length: positions.length / 3 }, (_, index) => index));
  return mesh;
}
