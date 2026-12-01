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

// Survivors seed 3 defeats the third-phase Ace after flying the full encounter schedule.
const terminalReplays = {
  legacy: { seed: 1, hash: '1ba96a2d9956f3bcb8c10a6ccf51a4db02e523d41d6132b8fa2f4658a12942d5' },
  survivors: { seed: 3, hash: '92cbf2d8900085565c73c15b647489e8fcc330211804797dedab5b629c75d9f5' },
};
const world = new World();
const ground = (x, z) => world.height(x, z);

for (const [mode, { seed, hash }] of Object.entries(terminalReplays)) {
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
      assert.equal(stage.phase, 'clear');
      if (mode === 'survivors') {
        assert.equal(stage.boss?.phase, 3);
        assert.equal(stage.boss.crashed, true);
      }
      assert.equal(createHash('sha256').update(JSON.stringify(stage)).digest('hex'), hash);
    }
  });
}
