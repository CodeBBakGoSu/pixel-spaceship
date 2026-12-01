import { importedAirframe } from './wing-assets.ts';

export function aceAirframe(detailed = true) {
  return importedAirframe('ace', detailed);
}

export function aegisAirframe(detailed = true) {
  return importedAirframe('aegis', detailed);
}
