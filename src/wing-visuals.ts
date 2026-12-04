import { BoxGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, MeshBasicMaterial, Object3D, Vector3 } from 'three';
import type { Enemy, Position, StageState } from './stage-types.ts';
import { rollAttitude } from './roll.ts';
import type { WingCombatCue } from './hostile-events.ts';
import { wingMounts } from './wing-hardpoints.ts';
import { hullPieces, type HullPiece, type WreckKind } from './wing-fragments.ts';

type Impact = { position: Position; tick: number; actorId: number; shield: boolean };
type Wreck = { position: Position; id: number; tick: number; kind: WreckKind; yaw: number };
type Fragments = { part: HullPiece; mesh: InstancedMesh }[];
const IMPACT_SLOTS = 24, SWARM_WRECKS = 12, OTHER_WRECKS = 8;
const metal = new MeshBasicMaterial({ vertexColors: true });
const wrap = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));

export class WingVisuals {
  readonly group = new Group();
  private readonly lights = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial({ fog: false }), 256);
  private readonly pose = new Object3D();
  private readonly local = new Vector3();
  private readonly aim = new Vector3();
  private readonly color = new Color();
  private readonly hulls = new Map<WreckKind, Fragments>();
  private readonly impacts: Impact[] = [];
  private readonly swarm: Wreck[] = [];
  private readonly heavy: Wreck[] = [];

  constructor() {
    this.lights.name = 'Weapon ports and contact sparks';
    this.lights.frustumCulled = false;
    this.lights.count = 0;
    this.lights.instanceMatrix.setUsage(DynamicDrawUsage);
    // Allocate the instanced-color shader variant before the first weapon cue.
    this.lights.setColorAt(0, this.color);
    this.lights.instanceColor!.setUsage(DynamicDrawUsage);
    this.group.name = 'Survivor combat';
    this.group.add(this.lights);
  }

  impact(cue: WingCombatCue): void {
    if (cue.kind !== 'shield' && cue.kind !== 'hit') return;
    if (this.impacts.length === IMPACT_SLOTS) this.impacts.shift();
    this.impacts.push({position: cue.position, tick: cue.tick, actorId: cue.actorId, shield: cue.kind === 'shield'});
  }

  defeat(id: number, kind: WreckKind, tick: number, position: Position, yaw: number): void {
    const swarm = kind === 'gnat', pool = swarm ? this.swarm : this.heavy;
    if (pool.length === (swarm ? SWARM_WRECKS : OTHER_WRECKS)) pool.shift();
    pool.push({id, kind, tick, position: { ...position }, yaw});
    if (this.hulls.has(kind)) return;
    const parts = hullPieces(kind).map(part => {
      const mesh = new InstancedMesh(part.geometry, metal, swarm ? SWARM_WRECKS : OTHER_WRECKS);
      mesh.name = kind + ' hull fragment';
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      this.group.add(mesh);
      return {part, mesh};
    });
    this.hulls.set(kind, parts);
  }

  clear(): void {
    this.impacts.length = this.swarm.length = this.heavy.length = 0;
    for (const parts of this.hulls.values()) for (const {mesh} of parts) mesh.count = 0;
  }

  dispose(): void {
    for (const parts of this.hulls.values()) for (const {mesh} of parts) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.lights.geometry.dispose();
    this.lights.material.dispose();
    this.lights.dispose();
  }

  private writeLight(width: number, height: number, length: number, color: number): void {
    const index = this.lights.count;
    if (index >= this.lights.instanceMatrix.count) return;
    this.pose.scale.set(width, height, length);
    this.pose.updateMatrix();
    this.lights.setMatrixAt(index, this.pose.matrix);
    this.lights.setColorAt(index, this.color.setHex(color));
    this.lights.count++;
  }

  private port(x: number, height: number, forward: number, width: number, tall: number, length: number,
    color: number, actor: Position, plane?: number): void {
    this.local.set(x, height, -forward).applyQuaternion(this.pose.quaternion);
    this.pose.position.set(actor.x, plane ?? actor.alt, -actor.z).add(this.local);
    this.writeLight(width, tall, length, color);
  }

  private hardpoints(enemy: Enemy, tick: number, plane?: number): void {
    const kind = enemy.kind;
    if (kind !== 'electrode' && kind !== 'afterimage' && kind !== 'aegis' && kind !== 'bomber' && kind !== 'twin-chaser') return;
    const [lateral, height, forward] = wingMounts[kind];
    this.pose.rotation.set(0, -enemy.yaw, plane === undefined ? enemy.bank : 0, 'YXZ');
    if (kind === 'aegis' && (enemy.shieldFlashUntil ?? -1) > tick) {
      this.port(0, height, forward, 14.8, 2.1, 1.25, 0xb5faff, enemy, plane);
    } else if (kind === 'bomber' && enemy.batterySide && enemy.tell?.kind === 'gun') {
      const progress = wrap(1 - (enemy.tell.until - tick) / Math.max(1, enemy.tell.until - (enemy.tell.started ?? tick)));
      this.port(enemy.batterySide * lateral, height, forward, 2.2 + progress * 1.4, 1.8, 4, progress > 0.68 ? 0xffe6ba : 0xff749a, enemy, plane);
    } else if (kind === 'twin-chaser' && enemy.charge && enemy.charge.phase !== 'recovery') {
      for (const side of [-1, 1]) this.port(side * lateral, height, forward, 1.55, 1.6, 3.8, 0xffcd8a, enemy, plane);
    } else if (kind === 'electrode' && enemy.wingAttack && (enemy.wingAttack.phase === 'warning' || enemy.wingAttack.phase === 'active')) {
      for (const side of [-1, 1]) this.port(side * lateral, height, forward, 2, 2.4, 3, 0xe2ff93, enemy, plane);
    } else if (kind === 'afterimage' && enemy.wingAttack && (enemy.wingAttack.phase === 'warning' || enemy.wingAttack.phase === 'active')) {
      for (const side of [-1, 1]) this.port(side * lateral, height, forward, 1.8, 1.6, 3, 0xffb5fa, enemy, plane);
    }
  }

  private beam(from: Position, to: Position, warning: boolean, tick: number, plane?: number): void {
    const dx = to.x - from.x, dy = plane === undefined ? to.alt - from.alt : 0, dz = from.z - to.z;
    const span = Math.hypot(dx, dy, dz);
    if (span < 0.1) return;
    const segments = 12, width = warning ? 0.8 : 1.55, y = plane ?? from.alt;
    let px = from.x, py = y, pz = -from.z;
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const x = from.x + t * dx, z = -from.z + t * dz;
      const h = y + t * dy + (i === segments ? 0 : Math.sin(i * 2.3 + Math.floor(tick / 6)) * (warning ? 0.55 : 2.8));
      if (!warning || i % 2) {
        this.aim.set(x - px, h - py, z - pz);
        const length = this.aim.length();
        this.pose.quaternion.setFromUnitVectors(FORWARD, this.aim.normalize());
        this.pose.position.set((x + px) / 2, (h + py) / 2, (z + pz) / 2);
        this.writeLight(width, width, length, warning ? 0x9ddf7a : i % 2 ? 0xe7ffb3 : 0x92ffe2);
      }
      px = x; py = h; pz = z;
    }
  }

  private drawWrecks(pool: Wreck[], tick: number, reduced: boolean, plane?: number): void {
    for (let i = pool.length - 1; i >= 0; i--) {
      const item = pool[i], age = (tick - item.tick) / 60;
      const lifetime = item.kind === 'gnat' ? 0.55 : 0.92;
      if (age < 0 || age >= lifetime) { pool.splice(i, 1); continue; }
      const shrink = wrap((lifetime - age) / 0.25), drift = reduced ? 0.45 : 1;
      const fragments = this.hulls.get(item.kind)!;
      for (const [index, {part, mesh}] of fragments.entries()) {
        const [x, h, z] = part.center;
        this.pose.rotation.set(0, -item.yaw, 0);
        this.local.set(x + Math.sign(x) * age * 12 * drift, h, z + (index - 1) * age * 8 * drift).applyQuaternion(this.pose.quaternion);
        const rise = 10 * age - 25 * age * age;
        this.pose.position.set(item.position.x, (plane ?? item.position.alt) + rise, -item.position.z).add(this.local);
        this.pose.rotateX(age * (index + 1) * drift);
        this.pose.rotateZ(age * (index % 2 ? 3 : -4) * drift);
        this.pose.scale.setScalar(shrink);
        this.pose.updateMatrix();
        mesh.setMatrixAt(mesh.count++, this.pose.matrix);
      }
    }
  }

  update(state: StageState, plane: number | undefined, reduced: boolean): void {
    this.lights.count = 0;
    const tick = state.tick;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      this.hardpoints(enemy, tick, plane);
      const attack = enemy.wingAttack;
      if (enemy.kind === 'electrode' && attack?.mateId !== undefined && enemy.id < attack.mateId && (attack.phase === 'warning' || attack.phase === 'active')) {
        const mate = state.enemies.find(e => e.id === attack.mateId && e.hp > 0);
        if (mate) this.beam(enemy, mate, attack.phase === 'warning', reduced ? 0 : tick, plane);
      }
    }
    for (const wake of state.echoWakes ?? []) {
      const hot = tick >= wake.detonateAt;
      const radius = hot ? 18 : 5 + 13 * wrap(1 - (wake.detonateAt - tick) / 72);
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        this.pose.position.set(wake.position.x + Math.sin(a) * radius, (plane ?? wake.position.alt) + 1,
          -wake.position.z + Math.cos(a) * radius);
        this.pose.rotation.set(0, a, 0);
        this.writeLight(radius * 0.65, hot ? 2.5 : 1.1, hot ? 2.8 : 1.2, hot ? 0xffd4a2 : 0xe9a4ff);
      }
    }
    if (state.boss && state.boss.hp > 0 && (state.boss.counterUntil ?? 0) > tick) {
      const boss = state.boss;
      this.pose.rotation.set(boss.pitch, -boss.yaw, boss.roll ? rollAttitude(boss.roll) : -boss.bank, 'YXZ');
      const hullPlane = plane === undefined ? undefined : plane + 1;
      this.port(0, 2.4, -6, 4.8, 1.6, 5.4, 0xffc171, boss, hullPlane);
      this.port(0, 3.4, -6, 2.4, 1, 3.8, 0xfff2bc, boss, hullPlane);
    }

    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const mark = this.impacts[i], age = tick - mark.tick;
      const duration = mark.shield ? 13 : 7;
      if (age < 0 || age >= duration) { this.impacts.splice(i, 1); continue; }
      const p = age / duration, origin = mark.position;
      const actor = mark.shield && state.enemies.find(e => e.id === mark.actorId);
      const count = mark.shield ? 2 : 3;
      for (let j = 0; j < count; j++) {
        const angle = actor ? actor.yaw + (j ? -1 : 1) * Math.PI / 2 : mark.actorId + j * 2.1;
        const distance = p * (mark.shield ? 7 : 3.8);
        this.pose.position.set(origin.x + Math.sin(angle) * distance, (plane ?? origin.alt) + 1 + p * (mark.shield ? 0.5 : 2),
          -origin.z - Math.cos(angle) * distance);
        this.pose.rotation.set(0, -angle, 0);
        this.writeLight((1 - p) * 1.5, (1 - p) * 1.1, mark.shield ? 4 : 1.8, mark.shield ? 0x94f8ff : 0xffd297);
      }
    }
    for (const parts of this.hulls.values()) for (const {mesh} of parts) mesh.count = 0;
    this.drawWrecks(this.swarm, tick, reduced, plane);
    this.drawWrecks(this.heavy, tick, reduced, plane);
    for (const parts of this.hulls.values()) for (const {mesh} of parts) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
    this.lights.visible = this.lights.count > 0;
    if (this.lights.visible) this.lights.instanceMatrix.needsUpdate = this.lights.instanceColor!.needsUpdate = true;
  }
}

const FORWARD = new Vector3(0, 0, 1);
