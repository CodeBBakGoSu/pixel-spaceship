import type { Rect } from './layout.ts';
import type { ContactProjection } from './contact-projection.ts';
import type { createTranslator } from './i18n.ts';
import type { StageState } from './stage-types.ts';
import type { WingFocus } from './wing-focus.ts';

export function wingBearing(state: StageState, focus: WingFocus, viewYaw: number): number {
  const dx = focus.point.x - state.player.x, dz = focus.point.z - state.player.z;
  const heading = state.view === 'overhead' ? 0 : viewYaw;
  return Math.atan2(dx, dz) - heading;
}

/** Find the closest free space on the edge that faces the threat. */
export function placeWingChip(bearing: number, field: Rect, obstacles: readonly Rect[]): Rect | null {
  const width = Math.min(144, field.width - 10), height = 34;
  const left = Math.ceil(field.x + 5), right = Math.floor(field.x + field.width - width - 5);
  const top = Math.ceil(field.y + 4), bottom = Math.max(top, Math.floor(field.y + field.height - height - 4));
  const rx = (right - left) / 2, ry = (bottom - top) / 2;
  const sx = Math.sin(bearing), sy = -Math.cos(bearing);
  const distance = Math.min(Math.abs(rx / (sx || Number.EPSILON)), Math.abs(ry / (sy || Number.EPSILON)));
  const idealX = Math.round(left + rx + sx * distance), idealY = Math.round(top + ry + sy * distance);
  const free = (x: number, y: number) => !obstacles.some(rect => x < rect.x + rect.width + 3 && x + width > rect.x - 3
    && y < rect.y + rect.height + 3 && y + height > rect.y - 3);
  if (free(idealX, idealY)) return { x: idealX, y: idealY, width, height };

  // If the ideal point is covered, the nearest free span begins or ends at an instrument boundary.
  const xs = [left, right, idealX], ys = [top, bottom, idealY];
  for (const rect of obstacles) {
    xs.push(Math.floor(rect.x - width - 3), Math.ceil(rect.x + rect.width + 3));
    ys.push(Math.floor(rect.y - height - 3), Math.ceil(rect.y + rect.height + 3));
  }
  let best: Rect | null = null, closest = Infinity;
  for (const x of xs) for (const y of ys) {
    if (x < left || x > right || y < top || y > bottom) continue;
    const edge = x === left || x === right || y === top || y === bottom;
    const cost = (x - idealX) ** 2 + (y - idealY) ** 2 + (edge ? 0 : field.width ** 2 + field.height ** 2);
    if (cost < closest && free(x, y)) {
      closest = cost;
      best = { x, y, width, height };
    }
  }
  return best;
}

export class WingFocusDisplay {
  private arrow: HTMLElement;
  private role: HTMLElement;
  private action: HTMLElement;
  private chip: HTMLElement;
  private bracket: HTMLElement;
  private occupied: Rect[] = [];
  private measureAgain = true;
  private labels: HTMLElement[];
  constructor(chip: HTMLElement, bracket: HTMLElement, labels: HTMLElement[]) {
    this.chip = chip;
    this.bracket = bracket;
    this.arrow = chip.querySelector('i')!;
    this.role = chip.querySelector('b')!;
    this.action = chip.querySelector('span')!;
    this.labels = labels;
    const resize = new ResizeObserver(() => this.layoutChanged());
    for (const element of labels) resize.observe(element);
  }

  layoutChanged(): void { this.measureAgain = true; }

  draw(focus: WingFocus | null, state: StageState, viewYaw: number, projected: ContactProjection,
    field: Rect, obstacles: readonly Rect[], t: ReturnType<typeof createTranslator>): void {
    this.chip.hidden = this.bracket.hidden = true;
    if (!focus || field.width < 100 || field.height < 38) return;
    if (this.measureAgain) {
      this.occupied = this.labels.map(element => element.getBoundingClientRect())
        .filter(rect => rect.width > 0 && rect.height > 0);
      this.measureAgain = false;
    }
    const occupied = [...obstacles, ...this.occupied];
    const bearing = wingBearing(state, focus, viewYaw);
    const chip = placeWingChip(bearing, field, occupied);
    if (chip) {
      this.chip.style.transform = `translate(${chip.x}px, ${chip.y}px)`;
      this.chip.style.width = `${chip.width}px`;
      this.chip.hidden = false;
    }
    this.chip.dataset.phase = this.bracket.dataset.phase = focus.phase;
    this.chip.dataset.actor = String(focus.actorId);
    const role = t(focus.role === 'ace' ? 'wing.ace' : `enemy.${focus.role}`);
    const action = t(focus.action);
    if (this.role.textContent !== role) this.role.textContent = role;
    if (this.action.textContent !== action) this.action.textContent = action;
    this.arrow.style.transform = `rotate(${bearing}rad)`;
    const progress = focus.phase === 'warning' && focus.since < state.tick
      ? (state.tick - focus.since) / Math.max(1, focus.until - focus.since) : focus.phase === 'warning' ? 0 : 1;
    this.chip.style.setProperty('--wing-progress', String(Math.min(1, progress)));
    const { x, y, depth } = projected;
    if (depth <= .05 || x < field.x + 12 || x > field.x + field.width - 12
      || y < field.y + 12 || y > field.y + field.height - 12
      || occupied.some(rect => x >= rect.x - 9 && x <= rect.x + rect.width + 9 && y >= rect.y - 9 && y <= rect.y + rect.height + 9)) return;
    this.bracket.style.transform = `translate(${Math.round(x) - 9}px, ${Math.round(y) - 9}px)`;
    this.bracket.hidden = false;
  }
}
