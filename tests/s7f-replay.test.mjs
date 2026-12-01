import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { autopilotInput } from '../src/autoplay.ts';
import { observeDamage } from '../src/combat-feedback.ts';
import { ImpactBatch } from '../src/impact-audio.ts';
import { PickupVisuals } from '../src/pickup-visuals.ts';
import { ProjectileTrails } from '../src/projectile-trails.ts';
import { AdaptiveQuality } from '../src/render-quality.ts';
import { createStage, parseStageOptions, RUN_END_TICK, stepStage } from '../src/stage.ts';
import { World } from '../src/world.ts';

// Survivors seed 1 exercises the boost ramp through all scheduled wings and reaches the third-phase Ace.
const terminalReplays = {
  legacy: { seed: 1, outcome: 'clear', hash: '1ba96a2d9956f3bcb8c10a6ccf51a4db02e523d41d6132b8fa2f4658a12942d5' },
  survivors: { seed: 1, outcome: 'lost', hash: 'c817cb7d8d32529cafec6ebde817e8835b9d0d4647550a908207b813ee5daab8' },
};
const world = new World();
const ground = (x, z) => world.height(x, z);

for (const [mode, { seed, outcome, hash }] of Object.entries(terminalReplays)) {
  test(`${mode} keeps its replay hash with fidelity rendering enabled or disabled`, () => {
    for (const enabled of [false, true]) {
      const stage = createStage(parseStageOptions(`?autoplay=1&mode=${mode}&seed=${seed}`), ground);
      const pickups = enabled ? new PickupVisuals() : null;
      const quality = enabled ? new AdaptiveQuality('high') : null;
      const trails = enabled ? new ProjectileTrails() : null;
      const impacts = enabled ? new ImpactBatch() : null;
      if (impacts) observeDamage(stage, (_id, damage, critical) => impacts.hit(stage.tick * 1000 / 60, damage, critical));
      for (let i = 0; i < RUN_END_TICK * 2 && ['playing', 'draft', 'chest'].includes(stage.phase); i++) {
        impacts?.drain(stage.tick * 1000 / 60);
        stepStage(stage, autopilotInput(stage, 'full', ground), ground);
        pickups?.update(stage, stage.view === 'overhead' ? stage.player.altitude : undefined);
        trails?.advance(stage.shots, stage.tick, stage.run?.weaponLevels.twin ?? 1, true);
        quality?.observe(18);
      }
      if (quality) assert.equal(quality.tier, 'low');
      assert.equal(stage.phase, outcome);
      if (mode === 'survivors') {
        assert.equal(stage.boss?.phase, 3);
        assert.equal(stage.hull, 0);
      }
      assert.equal(createHash('sha256').update(JSON.stringify(stage)).digest('hex'), hash);
    }
  });
}
