import { makeShipModel, shipPalette, SHIP_VOXEL_SUBDIVISIONS } from '../proto/shared/models.ts';
import { AIRFRAME_VOXEL_SUBDIVISIONS, buildFaces, refineVoxelModel, type VoxelModel } from './voxel.ts';
import type { RegularEnemyKind } from './enemy-kinds.ts';
import { importedAirframe } from './wing-assets.ts';
export { importedGnat as gnatGeometry } from './wing-assets.ts';

export const SHIP_HULL_UNIT = 0.62;
export const SHIP_BASE_VOXEL_SIZE = SHIP_HULL_UNIT / SHIP_VOXEL_SUBDIVISIONS;

function airframe(model: VoxelModel, palette: number[][], size: number) {
  return { faces: buildFaces(model), palette, size };
}

const CANOPY_TINT = shipPalette.length;
const CANOPY_REFLECTION = CANOPY_TINT + 1;
const SERVICE_PANEL = CANOPY_TINT + 2;
const detailedShipPalette = [...shipPalette, [47, 116, 139], [198, 243, 225], [167, 187, 184]];

export function playerAirframe(detailed: boolean) {
  const model = makeShipModel();
  if (!detailed) return airframe(model, shipPalette, SHIP_BASE_VOXEL_SIZE);

  const hull = refineVoxelModel(model, (x, y, z, material, sample) => {
    if (!material || y > 32) return material;

    const across = Math.abs(x);
    const upper = !sample(x, y, z + 0.5);
    if (across < 4 && y >= -21 && y <= 5 && z > 5 && (material === 5 || material === 9 || material === 12)) {
      if (upper && x < -1.5 && x > -3.5 && y > -14 && y < 0) return CANOPY_REFLECTION;
      if (z < 8 || across > 2.5) return CANOPY_TINT;
      return material;
    }

    // Chamfer the wing shoulders and nose in half-cell steps. The aft nozzle profile is held fixed.
    const outside = across > 1.5 && !sample(x + Math.sign(x) * 0.5, y, z);
    if (outside && (upper || !sample(x, y, z - 0.5))) return 0;
    if (upper && across > 7.5 && y < 13 && !sample(x, y - 0.5, z)) return 0;

    if (upper && across > 9 && y > -6 && y < 24 && z < 2) {
      const flapJoint = Math.abs(y - (across > 21 ? 9.5 : 6.5)) < 0.5;
      const inspectionEdge = Math.abs(across - 16.5) < 0.5 && y > 10 && y < 19;
      if (flapJoint || inspectionEdge) return material === 4 || material === 7 ? 15 : 11;
      if (across > 12 && across < 16 && y > 12 && y < 18) return SERVICE_PANEL;
    }
    if (upper && across > 8.5 && across < 13.5 && y > 12 && y < 28 && z > 3) {
      if (Math.abs(y - 18.5) < 0.5 || Math.abs(y - 22.5) < 0.5 || Math.abs(y - 26.5) < 0.5) {
        return across < 11.5 ? 0 : 11;
      }
      if (Math.abs(across - 13) < 0.5) return SERVICE_PANEL;
    }
    if (upper && across < 4 && y < -24 && y > -36) {
      if (Math.abs(y + 28) < 0.5) return 11;
      if (across < 1 && y < -29) return SERVICE_PANEL;
    }
    return material;
  });
  return airframe(hull, detailedShipPalette, SHIP_BASE_VOXEL_SIZE / AIRFRAME_VOXEL_SUBDIVISIONS);
}

export function enemyAirframe(kind: RegularEnemyKind, detailed = false) {
  return importedAirframe(kind, detailed);
}
