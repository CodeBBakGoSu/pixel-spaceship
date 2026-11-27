# ASTER WING Survivors HUD and balance

The November 27 candidate targets a 10-minute Hawk sortie at 60 simulation ticks per second. The balance check uses fresh profiles at Heat 0, desktop spawn limits, and seeds 1–100 for each pilot. It tracks Ace defeats, deaths, timeouts, level-ups, and the time of the first evolution. The target for the average pilot is a 25–80% clear rate, with 25–40 level-ups in a completed sortie.

## Combat HUD

| Position | Display | Live source |
|---|---|---|
| Top edge | Full-width XP bar and `LV N` | XP toward the current level's cost |
| Below XP | Elapsed `MM:SS`, kills, credits | Fixed simulation clock, confirmed kills, run credits |
| Below status | Encounter alert and current / max HP | Live elite squad leader, miniboss leader, or Ace |
| Bottom | Current / max player HP, equipped weapon icons and ranks, ATK, DEF, ASPD, SPD | Hull and the equipped gear and stats on the run |

The portrait combat bar sits above the touch controls. The overhead, chase, and cockpit views use the same Survivors combat HUD and retain view-specific flight cues. Elite alerts track a surviving squad member when the current leader goes down. The alert clears when the encounter ends. Ace takes display priority over a miniboss, which takes priority over an elite squad.

HUD labels, alerts, and card descriptions are available in English and Korean. ATK, ASPD, and SPD use two-decimal multipliers in both languages. DEF is an integer. In Survivors, minute transitions happen during flight. The XP draft and collected chests still pause combat while the pilot makes a choice.

## Player HP and stats

| Source | Survivors hull effect |
|---|---|
| Base Hawk | 100 / 100 |
| Hull Plating | +15 / +30 / +45 max HP at Lv1 / Lv2 / Lv3. Heal the increase when picked. |
| Max HP card | +15 max HP and +15 current HP on each pick |
| Hangar Hull Reinforcement | +10 starting and max HP per level, up to +30 |
| Elite supply cache and second evolution cache | +15 on collection |
| First evolution cache | Evolution or gear reward |
| Phase repair at 1:45, 3:45, 5:45, 7:45 | +15 once at each tick, during flight |
| High Recovery Bill | +15 on payment |
| Full Repayment Bill | Restore to current max HP |
| Field Repair fallback | +15 on pick |
| Risky gear card | Costs 10 current HP. Available above 10 HP. |
| Ejector | Once per run, a lethal hit restores `ceil(max HP × 0.5)`. |

Repairs clamp to current max HP. Hits use `Math.max(1, Math.round(rawDamage - def))`, capped by the remaining hull for the applied hit amount. Risky pick costs are direct hull costs. Older checkpoints migrate player and existing enemy hull, preserve the old build, convert invested overflow damage to the nearest ATK stack, and redeal any pending draft.

| Card | Formula | Cap |
|---|---|---|
| Attack Power | `1 + 0.08 × stacks` | 15 stacks, 2.20× |
| Defense | `1 × stacks` flat | 10 |
| Attack Speed | `max(0.35, 1 - 0.06 × stacks)` cooldown multiplier | 11 stacks, 0.35× |
| Move Speed | `1 + 0.06 × stacks` | 6 stacks, 1.36× |
| Max HP | `15 × stacks` added to max hull | Uncapped |

Cruise is 88, boost is 155, and the first ignition tick is 172 at 1.00× SPD. SPD multiplies these speeds before the existing bank, pitch, and turn-exit modifiers and scales maneuver travel. Vector Thrusters retains its agility role. The Legacy path uses its existing 8 hull and 104 / 182 / 202 speeds.

## Level-up cards

Each hand deals three distinct IDs. The first draft guarantees a weapon card when a weapon is legal. Category selection offers a second category when possible. When two categories are already represented and a fresh category is available, the next slot prefers a fresh category 65% of the time. Category and card choices use the run's seeded draft RNG.

The XP needed for the next draft is `14 + round(2.4 × level + 7 × max(0, level − 14))`. The opening costs stay at 16 XP for Lv1 and 48 XP for Lv14. The Lv27 cost is 170 XP.

| Category | Eligibility |
|---|---|
| New weapon | A starter or unlocked weapon is unequipped and a weapon slot is free. |
| Weapon upgrade | The equipped weapon is below Lv7. |
| Stat | The corresponding stat has room to grow. |
| Buff | An equipped buff is below Lv3, or a starter or unlocked buff can fit in a free slot. Auto-ordnance pair buffs also need their weapon equipped or able to enter the build. |

Hawk starts with Twin. The starter pool is Twin, Wing Pods, Seeker, Phoenix, and Bomb Bay. The unlock quests still govern Rail, Flak, Ion, Drones, Arc, and the locked buffs. Standard sorties start with three weapon and three buff slots. The fourth weapon slot opens at 4:00. The fourth buff slot opens at Ace Rank 3 or on Ace arrival. The daily sortie starts with four of each.

Gear can roll an overcharged +2 levels or a risky +2 levels for 10 HP when both levels fit. Overcharged starts at 8% and grows with Salvage Beacon luck. Eligible risky cards take the next 15% of the roll. Stats add one stack. Reroll deals a new hand, banish replaces the selected gear card and excludes it on later deals, and skip spends a charge and completes the level without a card. Credit and Field Repair appear only when legal gear and stats leave empty slots in the hand.

Bonus upgrades from chests and Bills prioritize equipped gear with room to grow, then legal unequipped gear, then stats. Evolution selection requires the weapon at Lv7 and its paired buff at Lv1 or higher. Evolution chests give the selected evolution and one or two bonus upgrades, or three upgrades if no build can evolve.

## Weapon tuning

Values are nominal damage per hit and plain cooldown in ticks at ATK, ASPD 1.00×, without a family bonus, buff, or evolution.

| Weapon | Damage Lv1 → Lv7 | Cooldown Lv1 → Lv7 | Coverage and evolution |
|---|---:|---:|---|
| Twin | 5 → 18 | 30 → 18 | Forward and low strafing. Aurora Gatling fans the volley, ×1.30 damage, ×0.85 cooldown. |
| Wing Pods | 9 → 15.03 | 43 → 45 | Lateral volleys with rear barrels at high ranks. Aegis Halo replaces the volley with a contact ring, 20 base damage and projectile cover, ×1.25 damage. |
| Seeker | 8 → 14 | 180 → 171 | Homing within adjacent altitude reach. Swarm Rack launches 12 rockets, ×1.25 damage. |
| Rail | 32 → 64 | 144 → 122 | Charged beam with a 54-tick charge. Prism Lance improves held-beam coverage, ×1.25 damage. |
| Flak | 18 → 27 | 144 → 156 | Volumetric blast and 7 base damage per late-rank fragment. Skybreaker adds secondary blasts, ×1.30 damage and ×0.90 cooldown. |
| Ion | 9 → 14.4 | 30 → 38 per target | Airspace trail. Plasma Ribbon extends the trail and lowers its hit interval base to 18 ticks, ×1.35 damage. |
| Drones | 12 → 19.2 | 24 → 22 per target | Orbital contact with 8 base damage bolts and 72 base firing ticks at Lv5+. Collector Swarm pulls pickups, ×1.20 damage and ×0.90 cooldown. |
| Phoenix | 10 → 16.5 | 240 → 300 | Falling flares and burn. Phoenix Rising seeks in 3D, ×1.35 damage and ×0.65 cooldown. |
| Bomb Bay | 40 → 66 | 360 → 342 | Falling area blasts and late-rank fire. Carpet Annihilator spreads five drops, ×1.25 damage and ×0.90 cooldown. |
| Arc | 16 → 25.6 | 132 → 139 | Adjacent chaining. Storm Crown calls three vertical strikes, ×1.25 damage and ×0.90 cooldown. |

Twin Lv1–7 barrels are **1 / 2 / 2 / 3 / 3 / 4 / 5**. Damage per bullet is **5 / 7 / 9 / 11 / 13 / 15 / 18**, cadence is **30 / 28 / 26 / 24 / 22 / 20 / 18** ticks, and added pierce is **0 / 0 / 1 / 1 / 1 / 1 / 2**. At neutral ATK the opening Gnat takes two hits and the patrol takes five. That is 0.5 s and 2.0 s from first to last hit at regular cadence, with uninterrupted aim and similar travel time.

The weapon damage calculation combines base damage, rank, ATK, family, and the evolution multiplier once each. Matching families grant ×1.10 damage at two weapons and ×1.20 at three. Ballistic also adds one pierce at three and Ordnance adds ×1.20 radius. Energy adds ×0.90 cooldown at three and reaches ×1.30 damage at four. Cooldown composes the rank, ASPD, family, utility, and evolution factors and rounds to at least one tick. The ASPD floor applies to the stat itself.

## Regular enemies

Each regular or randomly spawned elite takes its HP at spawn. Round `base HP × phase scale × Heat armor scale`. The base below applies at Heat 0. Gnat HP stays 10, or 30 for the armored variant from 4:00. The Sting variant deals 10 raw contact damage.

| Time | Phase | HP scale |
|---|---|---:|
| 0:00–1:59 | Coast | 1.0 |
| 2:00–3:59 | Skirmish | 1.6 |
| 4:00–5:59 | Siege | 2.4 |
| 6:00–7:59 | Storm | 3.6 |
| 8:00–10:00 | Ace | 3.6 |

| Enemy | Base HP | Raw shot or hazard damage | Raw contact damage |
|---|---:|---:|---:|
| Gnat | 10 / 30 armored | Contact only | 8, 10 for Sting |
| Patrol, Skimmer | 25 | 12 | 15 |
| Interceptor | 50 | 14 | 16 |
| Spotter | 50 | 16 | 16 |
| Hound, Twin Chaser | 38 | 14 | 16 |
| Flanker, Crosswing | 38 | 15 | 17 |
| Harrier | 50 | 18 | 18 |
| Diver, Manta | 50 | 16 | 18 |
| Mender | 38 | Repairs nearby Aegis for 12 | 14 |
| Bomber | 125 | 17 bolt / 18 mine | 18 |
| Turret | 50 | 15 | 17 |
| Aegis | 63 | 16 | 18 |

The 3:00 minute table increases the Gnat floor from 44 to 55 on desktop and 37 to 47 on mobile. Ordinary Gnat packs yield to the authored rings at 1:50 and 5:15, while regular contacts continue arriving. Siege raises the Gnat floor to 90 / 72. Storm brings it to 130 / 92. During the Ace phase the regular rate is six per minute with a cap of 12, and the Gnat rates are 60 / 50 per minute with floors of 18 / 13. The Heat 1 armor multiplier is ×1.15 for regulars.

## Tension encounters

| Time | Encounter | Heat 0 hull and shot | Reward on defeat and collection |
|---|---|---|---|
| 1:30 | Armored interceptor squad | 2 × 120 HP, 14 damage each | Supply cache and 15 HP after the last member goes down |
| 3:00 | Armored Transport | 450 HP, 18 damage. Two 60 HP escorts deal 14. | First evolution cache |
| 3:30–5:00 | Rising swarm density | Regular phase tuning | Build growth and first evolution opportunity |
| 5:30 | Fast elite ambush | 3 × 320 HP, 20 damage each | Supply cache and 15 HP after the last member goes down |
| 6:30 | Escort Commander | 1,100 HP, 22 damage. Two 140 HP escorts deal 17. | Second evolution cache and 15 HP |
| 8:00 | Red Kite Ace | 2,200 HP, 24 damage | 250-credit Ace cache in standard run settlement |

The minibosses have 75-second engagement windows. Elite squad speed is ×1.10 on the coast and ×1.25 in the ambush. The ambush fire interval has an additional ×0.72 multiplier. Heat 5 adds one miniboss escort. The Ace uses a ×1.20 projectile speed multiplier on its gun and missile speeds. Its Heat 0 fire intervals are 158 / 136 / 107 ticks after a salvo or a canceled lock. The advertised aim point accounts for the warning time before launch. Heat 2+ shortens the intervals, and Heat 4+ raises Ace hull to 2,640.

## Balance verification

Run `npm run sim -- --profile <skilled|average|weak> --seeds 100` at the default Heat 0. An Ace defeat is a win. A timeout also counts toward the sortie clear rate. All results below use 100 seeds per profile and report terminal level-ups over all sorties.

The first integrated run used the original XP curve and 211 / 181 / 143-tick Ace intervals. The average pilot won 100/100 and took a median of 56 level-ups. The tuning pass added the XP slope above Lv14, set Ace refire intervals to 75% of their initial values, and included the warning interval in the lead. The damage probe for average seeds 1, 2, 3, and 86 saw three Ace salvos fire and zero hits. Their aim points were 16.7–22.8 m behind the pilot along the current flight direction at release.

| Initial profile | Ace wins | Losses | Timeouts | Median level-ups | First evolution by 5:00 |
|---|---:|---:|---:|---:|---:|
| Skilled | 100 | 0 | 0 | 58 | 46 |
| Average | 100 | 0 | 0 | 56 | 18 |
| Weak | 99 | 1 | 0 | 57 | 17 |

| Retuned profile | Ace wins | Losses | Timeouts | Clear rate | Median level-ups | Median first evolution (observed runs) | First evolution by 5:00 | Median win time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Skilled | 100 | 0 | 0 | 100% | 38 | 6:35.36 (84) | 40 | 8:07.24 |
| Average | 100 | 0 | 0 | 100% | 38 | 6:37.65 (78) | 17 | 8:07.78 |
| Weak | 99 | 1 | 0 | 99% | 39 | 6:39.07 (82) | 17 | 8:09.15 |

Median level-ups landed in the 25–40 target band. The average pilot's Ace win and overall clear rates stayed above the 80% target. The 3:00 evolution cache produced an evolution by 5:00 in 17 of 100 average runs. These are seeded autopilot measurements.

`npm test` passed 824 tests with zero failures. `npm run build` passed. The verified Survivors replay golden is `6d775b029a67b03d2c640baeda7d690940a10941c1b170d6b1418d880d16c1e3`. Legacy seed 1 reproduced its original golden `1ba96a2d9956f3bcb8c10a6ccf51a4db02e523d41d6132b8fa2f4658a12942d5`.

## Preview captures

| PNG | Viewport | Query |
|---|---|---|
| [Desktop combat](../preview-shots/01-desktop-gameplay.png) | 1280×720 | `?seed=1&view=chase&lang=ko&fixture=survivor-hud` |
| [Mixed draft](../preview-shots/02-draft-cards.png) | 1280×720 | `?seed=4&view=chase&lang=ko&mode=survivors&fixture=draft` |
| [Portrait combat](../preview-shots/03-portrait-mobile.png) | 390×844 | `?seed=1&view=chase&lang=ko&fixture=survivor-hud&touch=1` |

Chromium ran the built preview and verified the full-width XP bar, `100 / 100` hull, the portrait controls below the combat bar, and a mobile view switch. It also verified that choosing DEF updates the HUD, that the elite and miniboss HP bars appear at their scheduled beats, and that the Ace bar reads `2200 / 2200` across all three views.
