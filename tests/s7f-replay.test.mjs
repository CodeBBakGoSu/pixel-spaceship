import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { autopilotInput } from '../src/autoplay.ts';
import { createBot } from '../src/bot.ts';
import { observeDamage } from '../src/combat-feedback.ts';
import { ImpactBatch } from '../src/impact-audio.ts';
import { PickupVisuals } from '../src/pickup-visuals.ts';
import { ProjectileTrails } from '../src/projectile-trails.ts';
import { AdaptiveQuality } from '../src/render-quality.ts';
import { createStage, parseStageOptions, RUN_END_TICK, stepStage } from '../src/stage.ts';
import { World } from '../src/world.ts';

// The skilled Survivors replay exercises scheduled wings and the full Ace fight.
const terminalReplays = {
  legacy: { seed: 1, outcome: 'clear', hash: '2965b6ea25b192b2888a9b250412b69f3f646ebd3379c19ecf269ff66f21e145' },
  survivors: { seed: 1, outcome: 'clear', hash: '168616b63cc58d2f79ac23449d89f64548bc92d4a4253b7e1f22afddd8df716c' },
};
const world = new World();
const ground = (x, z) => world.height(x, z);

for (const [mode, { seed, outcome, hash }] of Object.entries(terminalReplays)) {
  test(`${mode} keeps its replay hash with fidelity rendering enabled or disabled`, () => {
    for (const enabled of [false, true]) {
      const stage = createStage(parseStageOptions(`?autoplay=1&mode=${mode}&seed=${seed}`), ground);
      const pilot = mode === 'survivors' ? createBot('skilled', seed) : state => autopilotInput(state, 'full', ground);
      const pickups = enabled ? new PickupVisuals() : null;
      const quality = enabled ? new AdaptiveQuality('high') : null;
      const trails = enabled ? new ProjectileTrails() : null;
      const impacts = enabled ? new ImpactBatch() : null;
      if (impacts) observeDamage(stage, (_id, damage, critical) => impacts.hit(stage.tick * 1000 / 60, damage, critical));
      for (let i = 0; i < RUN_END_TICK * 2 && ['playing', 'draft', 'chest'].includes(stage.phase); i++) {
        impacts?.drain(stage.tick * 1000 / 60);
        stepStage(stage, pilot(stage, ground), ground);
        pickups?.update(stage, stage.view === 'overhead' ? stage.player.altitude : undefined);
        trails?.advance(stage.shots, stage.tick, stage.run?.weaponLevels.twin ?? 1, true);
        quality?.observe(18);
      }
      if (quality) assert.equal(quality.tier, 'low');
      assert.equal(stage.phase, outcome);
      if (mode === 'survivors') {
        if (outcome === 'clear') assert.equal(stage.boss?.phase, 3);
        assert.equal(stage.hull > 0, outcome === 'clear');
      }
      assert.equal(createHash('sha256').update(JSON.stringify(stage)).digest('hex'), hash);
    }
  });
}
