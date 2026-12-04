import test from 'node:test';
import { Color, LinearSRGBColorSpace } from 'three';
import assert from 'node:assert/strict';
import grids from '../src/data/wing-grid.json' with { type: 'json' };
import { ENEMY_FACTION, ENEMY_TIER_SWATCHES, enemyTier } from '../src/data/enemy-palette.ts';
import { factionPalette, importedAirframe, importedGnat } from '../src/wing-assets.ts';

const allowed = new Set(Object.values(ENEMY_FACTION));
const hue = hex => {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.12) return null; // the spec's charcoal and slate armor are near-neutral
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

test('every hostile airframe is repainted only in the Obsidian & Crimson faction swatches', () => {
  for (const kind of Object.keys(grids)) {
    const palette = factionPalette(kind);
    assert.equal(palette.length, grids[kind].palette.length, kind);
    for (const hex of palette) {
      assert.ok(allowed.has(hex), `${kind} uses ${hex}`);
      const h = hue(hex);
      // No orange/apricot (player), blue/teal (sky, sea) or green/olive (terrain).
      assert.ok(h === null || h >= 300 || h <= 8, `${kind} ${hex} hue ${h}`);
    }
    const { palette: rgb } = importedAirframe(kind, false);
    assert.equal(rgb.length, palette.length + 1);
  }
});

test('the largest painted area becomes the hull and tiers set the crimson share', () => {
  assert.equal(enemyTier('gnat'), 'swarm');
  assert.equal(enemyTier('patrol'), 'fighter');
  for (const kind of ['turret', 'bomber', 'aegis', 'electrode', 'afterimage', 'mender', 'ace']) assert.equal(enemyTier(kind), 'heavy');
  assert.equal(factionPalette('bomber')[0], ENEMY_FACTION.shadow);
  assert.equal(factionPalette('patrol')[0], ENEMY_FACTION.armor);
  assert.deepEqual(ENEMY_TIER_SWATCHES.heavy.slice(-1), [ENEMY_FACTION.core]);
});

test('the swarm batch mesh takes its colors from the repainted Gnat', () => {
  const colors = importedGnat(true).getAttribute('color').array;
  const swatches = factionPalette('gnat').map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));
  const lit = new Color();
  // Each facet pair is a lit top (one swatch) and a 45% underside.
  for (let i = 0; i < colors.length; i += 18) {
    lit.setRGB(colors[i], colors[i + 1], colors[i + 2], LinearSRGBColorSpace).convertLinearToSRGB();
    assert.ok(swatches.some(([r, g, b]) => Math.abs(r - lit.r) + Math.abs(g - lit.g) + Math.abs(b - lit.b) < 0.02),
      `facet ${lit.getHexString()} is a faction swatch`);
  }
});
