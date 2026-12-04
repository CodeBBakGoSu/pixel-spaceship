import { createGearIcon } from './gear-icons.ts';
import type { createTranslator, Language } from './i18n.ts';
import { equippedBuffSlots, equippedWeaponSlots, type SlotModel } from './loadout-model.ts';
import { clockText, hudHullTone, shieldActive } from './numeric-hud.ts';
import { runStats, type RunProgression } from './progression.ts';
import { endTick, requiredXp } from './stage.ts';
import { clamp, TICKS_PER_SECOND } from './stage-combat.ts';
import type { StageState } from './stage-types.ts';
import { activeSurvivorEncounter } from './survivor-encounters.ts';

type Translate = ReturnType<typeof createTranslator>;

function text(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

export function survivorStatLabels(run: RunProgression) {
  const { atk, def, aspd, spd } = runStats(run);
  return { atk: atk.toFixed(2), def: String(def), aspd: aspd.toFixed(2), spd: spd.toFixed(2) };
}

function setMeter(element: HTMLElement, current: number, max: number): void {
  const value = String(current), limit = String(max);
  if (element.getAttribute('aria-valuemax') === limit && element.getAttribute('aria-valuenow') === value) return;
  element.setAttribute('aria-valuenow', value);
  element.setAttribute('aria-valuemax', limit);
  element.style.setProperty('--survivor-fill', `${clamp(current / max, 0, 1) * 100}%`);
}

export class SurvivorHud {
  private readonly root: HTMLElement;
  private readonly el;
  private gearKey = '';
  private lastSecond = -1;

  constructor(root: HTMLElement) {
    this.root = root;
    const get = (id: string) => root.querySelector<HTMLElement>(`#survivor-${id}`)!;
    this.el = {
      xp: get('xp'), level: get('level'), time: get('time') as HTMLTimeElement, kills: get('kills'), credits: get('credits'),
      encounter: get('encounter'), encounterName: get('encounter-name'), encounterValue: get('encounter-value'),
      encounterHp: get('encounter-hp'), hp: get('hp'), hpValue: get('hp-value'), shield: get('shield'), weapons: get('weapons'),
      buffs: get('buffs'),
      atk: get('atk'), def: get('def'), aspd: get('aspd'), spd: get('spd'),
    };
  }

  update(state: StageState, t: Translate, language: Language): void {
    const { run } = state;
    this.root.hidden = !run || state.phase === 'title';
    if (this.root.hidden || !run) return;
    const el = this.el;
    const xpCost = requiredXp(state.level, true);
    setMeter(el.xp, xpCost === null ? 1 : Math.min(state.xp, xpCost), xpCost ?? 1);
    text(el.level, t('survivor.level', { level: state.level }));
    const seconds = Math.floor(Math.min(state.tick, endTick(state)) / TICKS_PER_SECOND);
    if (this.lastSecond !== seconds) {
      this.lastSecond = seconds;
      text(el.time, clockText(seconds));
      el.time.dateTime = `PT${seconds}S`;
    }
    text(el.kills, String(state.kills));
    text(el.credits, String(Math.floor(run.credits)));
    const hp = Math.max(0, state.hull);
    setMeter(el.hp, hp, state.maxHull);
    text(el.hpValue, `${hp} / ${state.maxHull}`);
    el.hp.dataset.tone = hudHullTone(state);
    el.shield.hidden = !shieldActive(state);

    const stats = survivorStatLabels(run);
    text(el.atk, `${stats.atk}×`);
    text(el.def, stats.def);
    text(el.aspd, `${stats.aspd}×`);
    text(el.spd, `${stats.spd}×`);
    this.updateGear(run, language, t);
    this.updateEncounter(state, t);
  }

  private updateGear(run: RunProgression, language: Language, t: Translate): void {
    // A draft or cache mutates the equipped levels and evolutions in place.
    const key = JSON.stringify([language, run.weaponLevels, run.buffLevels, run.evolutions]);
    if (key === this.gearKey) return;
    this.gearKey = key;
    const renderSlot = (slot: Extract<SlotModel, { kind: 'equipped' }>) => {
      const cell = document.createElement('li');
      cell.title = `${slot.name} · ${t('survivor.level', { level: slot.level })}`;
      if (slot.evolved) cell.dataset.evolved = 'true';
      const label = document.createElement('span');
      label.textContent = String(slot.level);
      label.setAttribute('aria-hidden', 'true');
      cell.append(createGearIcon(slot.icon), label);
      cell.setAttribute('aria-label', cell.title);
      return cell;
    };
    this.el.weapons.replaceChildren(...equippedWeaponSlots(run, t).map(renderSlot));
    this.el.buffs.replaceChildren(...equippedBuffSlots(run, t).map(renderSlot));
  }

  private updateEncounter(state: StageState, t: Translate): void {
    const el = this.el;
    const playing = state.phase === 'playing' || state.phase === 'draft' || state.phase === 'chest';
    const encounter = playing ? activeSurvivorEncounter(state) : null;
    el.encounter.hidden = !encounter;
    if (!encounter) return;
    const name = t(`encounter.${encounter.id}`);
    if (el.encounterName.textContent !== name) {
      text(el.encounterName, name);
      el.encounterHp.setAttribute('aria-label', t('survivor.encounterHp', { name }));
    }
    const hp = Math.ceil(encounter.hp);
    setMeter(el.encounterHp, hp, encounter.maxHp);
    text(el.encounterValue, `${hp} / ${encounter.maxHp}`);
  }
}
