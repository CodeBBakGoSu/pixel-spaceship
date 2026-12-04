export const ELITE_SQUADS = {
  'coast-elite-squad': {
    second: 90, count: 2, hp: 140, shotDamage: 20, chest: 'coast-supply', speedScale: 1.16, fireIntervalScale: 0.8,
  },
  'siege-elite-ambush': {
    second: 330, count: 3, hp: 380, shotDamage: 24, chest: 'siege-supply', speedScale: 1.28, fireIntervalScale: 0.66,
  },
} as const;

export type EliteSquadId = keyof typeof ELITE_SQUADS;

export const SURVIVOR_MINIBOSSES = {
  'armored-transport': {
    second: 180, hp: 400, shotDamage: 22, chest: 'first-evolution', escortHp: 80, escortShotDamage: 18,
  },
  'escort-commander': {
    second: 390, hp: 1050, shotDamage: 24, chest: 'second-evolution', escortHp: 160, escortShotDamage: 20,
  },
} as const;

export type MidbossId = keyof typeof SURVIVOR_MINIBOSSES;
