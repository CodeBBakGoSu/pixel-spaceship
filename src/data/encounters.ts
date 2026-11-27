export const ELITE_SQUADS = {
  'coast-elite-squad': {
    second: 90, count: 2, hp: 120, shotDamage: 14, chest: 'coast-supply', speedScale: 1.1, fireIntervalScale: 1,
  },
  'siege-elite-ambush': {
    second: 330, count: 3, hp: 320, shotDamage: 20, chest: 'siege-supply', speedScale: 1.25, fireIntervalScale: 0.72,
  },
} as const;

export type EliteSquadId = keyof typeof ELITE_SQUADS;

export const SURVIVOR_MINIBOSSES = {
  'armored-transport': {
    second: 180, hp: 450, shotDamage: 18, chest: 'first-evolution', escortHp: 60, escortShotDamage: 14,
  },
  'escort-commander': {
    second: 390, hp: 1100, shotDamage: 22, chest: 'second-evolution', escortHp: 140, escortShotDamage: 17,
  },
} as const;

export type MidbossId = keyof typeof SURVIVOR_MINIBOSSES;
