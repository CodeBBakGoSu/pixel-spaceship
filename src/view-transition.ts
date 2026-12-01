import { Camera, Euler, Matrix4, Vector3, type OrthographicCamera } from 'three';
import type { StageState } from './stage-types.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';

export const VIEW_CHANGE_SECONDS = 1.4;
const shortest = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
export const overheadZoom = (altitude: number) => 1 + Math.max(altitude - 170, 0) / 1500;

export class OverheadFollow {
  yaw = 0;
  leadX = 0;
  leadZ = 0;
  private heading = 0;
  private previous = NaN;

  advance(yaw: number, boost: number, dt: number, reset: boolean, reduced: boolean): void {
    const snap = reset || !Number.isFinite(this.previous);
    this.heading = snap || reduced ? shortest(yaw) : this.heading + shortest(yaw - this.previous);
    this.previous = yaw;
    const headingWeight = snap ? 1 : -Math.expm1(-1.6 * dt);
    this.yaw = reduced ? 0 : this.yaw + (this.heading * 0.6 - this.yaw) * headingWeight;
    const lead = 22 + (reduced ? 0 : 16 * boost);
    const leadWeight = snap ? 1 : -Math.expm1(-3.5 * dt);
    this.leadX += (Math.sin(yaw) * lead - this.leadX) * leadWeight;
    this.leadZ += (Math.cos(yaw) * lead - this.leadZ) * leadWeight;
  }

  frame(camera: OrthographicCamera, player: StageState['player'], altitude: number, aspect: number,
    halfHeight: number, centerOffset: number, flat: boolean): void {
    const sin = flat ? 0 : Math.sin(this.yaw), cos = flat ? 1 : Math.cos(this.yaw);
    const x = player.x + (flat ? 0 : this.leadX) + sin * centerOffset;
    const z = player.z + (flat ? 0 : this.leadZ) + cos * centerOffset;
    // Equal steps in altitude and forward depth rise equally in the reference's
    // parallel projection. A 45° orthographic view needs sqrt(2) vertical gain.
    const halfSpan = flat ? halfHeight : halfHeight / Math.SQRT2;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfSpan;
    camera.bottom = -halfSpan;
    camera.up.set(sin, 0, -cos);
    const lift = 230;
    camera.position.set(x - (flat ? 0 : sin * lift), altitude + lift, -z + (flat ? 0 : cos * lift));
    camera.lookAt(x, altitude, -z);
    camera.updateProjectionMatrix();
  }
}

// Homogeneous projection matrices can be scaled without changing screen coordinates.
// Match their w at a common depth before crossing between orthographic and perspective.
function normalizeProjection(out: Matrix4, matrix: Matrix4): void {
  const e = matrix.elements;
  out.copy(matrix).multiplyScalar(1 / (e[15] - 80 * e[11]));
}

export class ViewTransition {
  private readonly camera = new Camera();
  private readonly fromAngles = new Euler(0, 0, 0, 'YXZ');
  private readonly angles = new Euler(0, 0, 0, 'YXZ');
  private readonly lastGoal = new Euler(0, 0, 0, 'YXZ');
  private readonly rotationDelta = new Vector3();
  private readonly fromLocal = new Vector3();
  private readonly destLocal = new Vector3();
  private readonly anchor = new Vector3();
  private readonly fromLens = new Matrix4();
  private readonly destLens = new Matrix4();
  private previousCamera: Camera | null = null;
  private view?: StageState['view'];
  private start = -Infinity;
  private lastTick = -Infinity;
  progress = 1;
  cockpitWeight = 0;
  private fromCockpitWeight = 0;

  update(view: StageState['view'], destination: Camera, player: StageState['player'], tick: number, instant: boolean): Camera {
    const previous = this.previousCamera;
    const changed = view !== this.view;
    if (instant || !previous || tick < this.lastTick || tick - this.lastTick > TICKS_PER_SECOND) {
      this.start = -Infinity;
    } else if (changed) {
      this.start = tick;
      this.fromCockpitWeight = this.cockpitWeight;
      this.fromAngles.setFromQuaternion(previous.quaternion, 'YXZ');
      this.fromLocal.copy(this.anchor).applyMatrix4(previous.matrixWorldInverse).negate();
      normalizeProjection(this.fromLens, previous.projectionMatrix);
    }
    this.view = view;
    this.lastTick = tick;
    this.anchor.set(player.x, player.altitude, -player.z);
    const t = Math.min(1, (tick - this.start) / (VIEW_CHANGE_SECONDS * TICKS_PER_SECOND));
    this.progress = t * t * t * (t * (t * 6 - 15) + 10);
    this.cockpitWeight = this.fromCockpitWeight + (Number(view === 'cockpit') - this.fromCockpitWeight) * this.progress;
    if (t === 1) return (this.previousCamera = destination);

    const a = this.progress;
    const camera = this.camera;
    this.angles.setFromQuaternion(destination.quaternion, 'YXZ');
    // Interpolate yaw and pitch independently so a turn toward TOP cannot induce a horizon roll.
    for (const key of ['x', 'y', 'z'] as const) {
      const goal = this.angles[key];
      this.rotationDelta[key] = changed ? shortest(goal - this.fromAngles[key])
        : this.rotationDelta[key] + shortest(goal - this.lastGoal[key]);
      this.lastGoal[key] = goal;
      this.angles[key] = this.fromAngles[key] + this.rotationDelta[key] * a;
    }
    camera.quaternion.setFromEuler(this.angles);
    this.destLocal.copy(this.anchor).applyMatrix4(destination.matrixWorldInverse).negate();
    camera.position.lerpVectors(this.fromLocal, this.destLocal, a).applyQuaternion(camera.quaternion).add(this.anchor);
    normalizeProjection(this.destLens, destination.projectionMatrix);
    for (let i = 0; i < 16; i++) {
      camera.projectionMatrix.elements[i] = this.fromLens.elements[i] * (1 - a) + this.destLens.elements[i] * a;
    }
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.layers.mask = destination.layers.mask;
    camera.updateMatrixWorld();
    return (this.previousCamera = camera);
  }
}
