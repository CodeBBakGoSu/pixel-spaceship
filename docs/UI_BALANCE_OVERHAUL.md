# ASTER WING Survivors HUD and balance

The second November 27 tuning pass targets a 10-minute Hawk sortie at 60 simulation ticks per second. At Heat 0 with an empty hangar, the targets are 45–65% clear for skilled pilots, 10–25% for average pilots, and 0–5% for weak pilots. A completed sortie should have a median of 25–40 level-ups, with the first evolution around 4:00–5:00 and an active Ace fight of about 30–60 seconds.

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
| Max HP card | +15 max HP and +15 current HP on each pick, up to two picks |
| Hangar Hull Reinforcement | +10 starting and max HP per level, up to +30 |
| Elite supply cache and second evolution cache | +15 on collection |
| First evolution cache | Evolution from 4:00 with a ready pair, or three upgrades and an evolution claim once the pair is ready |
| Phase repair at 1:45, 3:45, 5:45, 7:45 | +15 once at each tick, during flight |
| High Recovery Bill | +15 on payment |
| Full Repayment Bill | Restore to current max HP |
| Field Repair fallback | +15 on pick |
| Risky gear card | Costs 10 current HP. Available above 10 HP. |
| Ejector | Once per run, a lethal hit restores `ceil(max HP × 0.5)`. |

Repairs clamp to current max HP. Hits use `Math.max(1, Math.round(rawDamage - def))`, capped by remaining hull. Risky picks cost hull directly. A fresh zero-hangar Hawk caps at 175 HP with both Max HP cards and Lv3 Hull Plating. Older checkpoints keep previously earned HP above that cap. Resuming refreshes a pending Max HP offer to the current cap or replaces it if no stacks are available. Legacy-format Survivors checkpoints still convert overflow damage to the nearest ATK stack. Existing Ace checkpoints preserve the boss's remaining hull percentage on resume.

| Card | Formula | Cap |
|---|---|---|
| Attack Power | `1 + 0.08 × stacks` | 15 stacks, 2.20× |
| Defense | `1 × stacks` flat | 10 |
| Attack Speed | `max(0.35, 1 - 0.06 × stacks)` cooldown multiplier | 11 stacks, 0.35× |
| Move Speed | `1 + 0.06 × stacks` | 6 stacks, 1.36× |
| Max HP | `15 × stacks` added to max hull | 2 stacks, +30 HP |

Cruise is 88, boost is 155, and the first ignition tick is 172 at 1.00× SPD. SPD multiplies these speeds before the existing bank, pitch, and turn-exit modifiers and scales maneuver travel. Vector Thrusters retains its agility role. The Legacy path uses its existing 8 hull and 104 / 182 / 202 speeds.

## Level-up cards

Each hand deals three distinct IDs. The first draft guarantees a weapon card when a weapon is legal. Category selection offers a second category when possible. When two categories are already represented and a fresh category is available, the next slot prefers a fresh category 65% of the time. Category and card choices use the run's seeded draft RNG.

The XP needed for the next draft is `14 + round(2.4 × level + 9 × max(0, level − 14))`. The opening costs stay at 16 XP for Lv1 and 48 XP for Lv14. The Lv27 cost is 196 XP.

| Category | Eligibility |
|---|---|
| New weapon | A starter or unlocked weapon is unequipped and a weapon slot is free. |
| Weapon upgrade | The equipped weapon is below Lv7. |
| Stat | The corresponding stat has room to grow. |
| Buff | An equipped buff is below Lv3, or a starter or unlocked buff can fit in a free slot. Auto-ordnance pair buffs also need their weapon equipped or able to enter the build. |

Hawk starts with Twin. The starter pool is Twin, Wing Pods, Seeker, Phoenix, and Bomb Bay. The unlock quests still govern Rail, Flak, Ion, Drones, Arc, and the locked buffs. Standard sorties start with three weapon and three buff slots. The fourth weapon slot opens at 4:00. The fourth buff slot opens at Ace Rank 3 or on Ace arrival. The daily sortie starts with four of each.

Gear can roll an overcharged +2 levels or a risky +2 levels for 10 HP when both levels fit. Overcharged starts at 8% and grows with Salvage Beacon luck. Eligible risky cards take the next 15% of the roll. Stats add one stack. Reroll deals a new hand, banish replaces the selected gear card and excludes it on later deals, and skip spends a charge and completes the level without a card. Credit, Field Repair, and Boost Refill fill empty slots after legal gear and stats.

Bonus upgrades from chests and Bills prioritize equipped gear with room to grow, then legal unequipped gear, then stats. Evolution requires the weapon at Lv7 and its paired buff at Lv1 or higher. Before 4:00 or without a ready pair, the 3:00 Armored Transport cache grants three upgrades and saves an evolution claim. While that claim is pending, a draft can reserve one card for the closest eligible recipe among equipped weapons. Once the time and gear requirements are met, the claim presents the evolution on its own. A ready build that collects the cache at or after 4:00 can take the evolution and normal bonus immediately.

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

| Time | Phase | HP scale | Regular damage scale |
|---|---|---:|---:|
| 0:00–1:59 | Coast | 1.0 | 1.00 |
| 2:00–3:59 | Skirmish | 1.6 | 1.25 |
| 4:00–5:59 | Siege | 2.4 | 1.50 |
| 6:00–7:59 | Storm | 3.6 | 1.70 |
| 8:00–10:00 | Ace | 3.6 | 1.70 |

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

Regular bolts use travel-time lead based on the Hawk's horizontal velocity and climb rate, with a ×1.30 speed multiplier. Skimmers fire in their low plane and Spotters keep their existing committed aim and projectile speed. The threat budget starts at seven points per 20 seconds and grows ×1.18 per minute through 7:00. It permits two simultaneous approach directions and keeps a half-second spacing between admissions.

## Tension encounters

| Time | Encounter | Heat 0 hull and shot | Reward on defeat and collection |
|---|---|---|---|
| 1:30 | Armored interceptor squad | 2 × 120 HP, 26 damage each | Supply cache and 15 HP after the last member goes down |
| 3:00 | Armored Transport | 450 HP, 31 damage. Two 60 HP escorts deal 20. | First evolution cache |
| 3:30–5:00 | Rising swarm density | Regular phase tuning | Build growth and first evolution opportunity |
| 5:30 | Fast elite ambush | 3 × 320 HP, 36 damage each | Supply cache and 15 HP after the last member goes down |
| 6:30 | Escort Commander | 1,100 HP, 40 damage. Two 140 HP escorts deal 25. | Second evolution cache and 15 HP |
| 8:00 | Red Kite Ace | 28,000 HP, 62 damage | 250-credit Ace cache in standard run settlement |

The minibosses have 75-second engagement windows and wait three seconds after a salvo before requesting the next 34-tick tell. Elite squad speed is ×1.16 on the coast and ×1.28 in the ambush. Their fire intervals use ×0.80 and ×0.66 respectively. Heat 5 adds one miniboss escort.

The Ace uses ×1.20 projectile speed and Heat 0 refire intervals of 106 / 91 / 72 ticks after a salvo or a canceled lock. Reengagement is scheduled every eight seconds, then every seven from 9:00. Its tell tracks the Hawk's flight path until the 18-tick dodge window. The launch solves the three-dimensional intercept from the current muzzle along that locked path, including travel time. Guns fire one centered bolt and four offsets at ±0.09 radians in yaw and pitch. Firing-line missile tells climb or descend when space permits, so a steep approach can cross the opening of the Aegis Halo. Missiles turn toward the predicted intercept with bounded yaw and pitch rates. Heat 2+ shortens the intervals, and Heat 4+ raises Ace hull to 33,600.

## Balance verification

Run `npm run sim -- --profile <skilled|average|weak> --seeds 100 --from 1 --heat 0` for the desktop zero-hangar check. Add `--hangar mid` for the Hull 3, Growth 2, and Reroll 1 probe. An Ace defeat is a win. A live 10:00 timeout also counts toward the sortie clear rate. The active Ace fight begins when its entry finishes and ends at defeat, player death, or timeout. The entry and crash animations are excluded.

The original aim probe for average seeds 1, 2, 3, and 86 saw three salvos fire with no hits. Their aim points trailed the pilot's flight direction at release by 16.7–22.8 m. A controlled crossing-path check raised gun hits from 0/4 to 4/4 across cruise, boost, and a vertical offset. On isolated natural Ace spawns in seeds 1 and 13, holding course was hit at 2.95 and 5.27 s and exhausted 100 HP in both runs. Timed rolls canceled all 12 warnings and kept full HP through 48 s in each run. A second probe verified patrol, interceptor, and transport hits against a straight crossing path and verified that climbing after release could evade the bolts.

In isolated flat-terrain seed 1 runs with 100 HP, no weapons, and straight flight, the two elite squads exhausted hull in 7.8 s and 6.7 s after arrival. The transport and commander with their escorts exhausted it in 21.3 s and 13.1 s. These probes used the real encounter launch schedule and collision code.

### Pass 1 baseline

The first integrated run used the original XP curve and 211 / 181 / 143-tick Ace intervals. The average pilot won 100/100 and took a median of 56 level-ups. Pass 1 added the XP slope above Lv14, set Ace refire intervals to 75% of their initial values, and included the warning interval in the lead. The archived baseline used for Pass 2 is `2dc1990`.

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

Median level-ups landed in the 25–40 target band. The average pilot's Ace win and overall clear rates stayed above that pass's 80% target. The 3:00 evolution cache produced an evolution by 5:00 in 17 of 100 average runs.

### Pass 2 tuning trials

The first complete retest combined 3D aim and faster regular rounds, phase-scaled damage, stronger encounter salvos, a three-stack HP cap, and the deferred evolution claim. It produced 99% skilled, 56% average, and 9% weak clears. Median active Ace fights were already 46.7, 57.4, and 58.1 s. Skilled pilots generally avoided the Ace's rounds and average pilots could absorb several hits on a fully upgraded hull.

The next complete retest raised damage, tightened the gun spread across yaw and pitch, shortened refire delays, and cut the Max HP card cap to two. The bots used shorter threat lookahead and more time between stick inputs. The 100-seed clear rates fell to 79%, 16%, and 0%. Two further skilled-only trials reduced automatic roll frequency and precision, moving skilled clears to 71% and then 59%. Skilled retained its faster response, better aim, and better draft choices. The average and weak bots use their own settings. Repeated average, weak, and mid-hangar runs retained their replay hashes through the skilled-only calibration.

### Final zero-hangar benchmark

Both columns use Heat 0 desktop seeds 1–100 for each profile. Death phases are ordered Coast / Skirmish / Siege / Storm / Ace. Level-ups are shown as the median across all sorties / cleared sorties. First evolution and active Ace duration use the runs that reached the corresponding event, with sample counts in parentheses.

| Pilot | Clear rate | Ace wins | Deaths | Timeouts | Death phases | Median level-ups | Median hits taken | Median end/max HP | Median first evolution | Evolved by 5:00 | Median active Ace fight |
|---|---:|---:|---:|---:|---|---:|---:|---:|---|---:|---|
| Skilled | 100% → 59% | 100 → 59 | 0 → 41 | 0 → 0 | 0/0/0/0/0 → 1/5/9/4/22 | 38/38 → 37/38 | 1 → 8 | 190/190 → 51/175 | 6:35.36 (84) → 4:00 (94) | 40 → 89 | 3.96 s (100) → 36.10 s (81) |
| Average | 100% → 16% | 100 → 16 | 0 → 84 | 0 → 0 | 0/0/0/0/0 → 6/17/6/3/52 | 38/38 → 35.5/38 | 2 → 10 | 190/190 → 0/175 | 6:37.65 (78) → 4:00 (72) | 17 → 63 | 4.57 s (100) → 34.58 s (68) |
| Weak | 99% → 0% | 99 → 0 | 1 → 100 | 0 → 0 | 0/1/0/0/0 → 32/32/9/3/24 | 39/39 → 10/— | 3 → 9 | 190/190 → 0/115 | 6:39.07 (82) → 4:00 (35) | 17 → 28 | 6.07 s (99) → 26.19 s (24) |

All three clear rates met their bands. Successful skilled and average sorties both had a median of 38 level-ups. The weak pilot's 24 Ace fights all ended in deaths, with a median duration of 26.19 s, a few seconds below the approximate fight target. The baseline's median terminal max HP was 190 for each profile, with individual highs of 325, 295, and 310. The new zero-hangar cap is 175.

Median Ace projectile hits taken among pilots who reached Ace rose from 0 to 1, 3, and 3 respectively. At least one Ace round hit in 65/81 skilled, 66/68 average, and 24/24 weak encounters. The baseline counts were 1/100, 15/100, and 4/99.

### Mid-tier hangar probe

The desktop Heat 0 average pilot flew the same seeds 1–30 with each loadout. `--hangar mid` adds 30 starting HP, 6% XP, and one reroll.

| Loadout | Clears | Ace wins | Deaths | Timeouts | Reached Ace | Evolved by 5:00 | Median level-ups on clears |
|---|---:|---:|---:|---:|---:|---:|---:|
| Zero hangar | 3/30 (10.0%) | 3 | 27 | 0 | 20 | 20 | 38 |
| Hull 3, Growth 2, Reroll 1 | 8/30 (26.7%) | 8 | 22 | 0 | 23 | 25 | 41 |

The paired probe gained five clears, or 16.7 percentage points. Cleared mid-tier sorties had a median of 41 level-ups, one above the zero-hangar target range.

### Replay checks

`npm test` passed 837/837. Survivors seed 11 covers the full fight with rendering aids on and off. Its updated terminal hash is `0a9165bd1af44eed4833c2b5255b52501c49d06cac1e808a3bf23beb255d0423`. Legacy seed 1 reproduced `1ba96a2d9956f3bcb8c10a6ccf51a4db02e523d41d6132b8fa2f4658a12942d5`.

`npm run build -- --configLoader runner` passed. The existing port-5185 preview served the rebuilt HTML, JavaScript, and CSS byte for byte. Chromium verified the 28,000 HP Ace bar, 100 HP Hawk, XP bar, and DEF draft selection at 1280×720 and 390×844.

## First-pass preview captures

| PNG | Viewport | Query |
|---|---|---|
| [Desktop combat](../preview-shots/01-desktop-gameplay.png) | 1280×720 | `?seed=1&view=chase&lang=ko&fixture=survivor-hud` |
| [Mixed draft](../preview-shots/02-draft-cards.png) | 1280×720 | `?seed=4&view=chase&lang=ko&mode=survivors&fixture=draft` |
| [Portrait combat](../preview-shots/03-portrait-mobile.png) | 390×844 | `?seed=1&view=chase&lang=ko&fixture=survivor-hud&touch=1` |

Chromium ran the built preview and verified the full-width XP bar, `100 / 100` hull, the portrait controls below the combat bar, and a mobile view switch. It also verified that choosing DEF updates the HUD, that the elite and miniboss HP bars appear at their scheduled beats, and that the Ace bar reads `2200 / 2200` across all three views.
