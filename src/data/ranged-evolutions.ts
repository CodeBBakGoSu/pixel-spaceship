import { scaleTravel } from './speed.ts';

export const RANGED_EVOLUTION_TUNING = {
  'swarm-rack': { rockets: 12 },
  skybreaker: {
    secondary: { headings: [-Math.PI / 3, 0, Math.PI / 3], speed: scaleTravel(74), travelTicks: 12, radius: scaleTravel(14), damageScale: 0.55 },
  },
  'storm-crown': { range: scaleTravel(90), radius: scaleTravel(18), strikes: 3, strikeHeight: 47, damageScale: 1.35 },
} as const;
