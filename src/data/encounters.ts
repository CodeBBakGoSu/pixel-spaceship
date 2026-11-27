export const ELITE_SQUADS = {
  'coast-elite-squad': {
    second: 90, count: 2, hp: 120, shotDamage: 26, chest: 'coast-supply', speedScale: 1.16, fireIntervalScale: 0.8,
  },
  'siege-elite-ambush': {
    second: 330, count: 3, hp: 320, shotDamage: 36, chest: 'siege-supply', speedScale: 1.28, fireIntervalScale: 0.66,
  },
} as const;

export type EliteSquadId = keyof typeof ELITE_SQUADS;

export const SURVIVOR_MINIBOSSES = {
  'armored-transport': {
    second: 180, hp: 450, shotDamage: 31, chest: 'first-evolution', escortHp: 60, escortShotDamage: 20,
  },
  'escort-commander': {
    second: 390, hp: 1100, shotDamage: 40, chest: 'second-evolution', escortHp: 140, escortShotDamage: 25,
  },
} as const;

export type MidbossId = keyof typeof SURVIVOR_MINIBOSSES;
