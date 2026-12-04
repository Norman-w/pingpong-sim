//#region 导入/依赖
import {
  advanceSimulation,
  type SimState,
} from './trajectorySim';
import { integrateAerodynamicSpin } from './aerodynamics';
import {
  classifySpin,
  resolveTableImpactKinematics,
  TABLE_CONTACT_Y,
  TABLE_IMPACT_PROFILES,
  topSpinRpmFromAngularZ,
  type SpinSense,
  type TableImpactEvent,
  type TableImpactProfile,
} from './tableImpact';
//#endregion

//#region 常量/配置
const SIMULATION_DT = 1 / 480;
const TABLE_MIN_X = 0.020;
const TABLE_MAX_X = 2.720;
const TABLE_MIN_Z = -1.505;
const TABLE_MAX_Z = -0.020;
// Keep a measured post-second-bounce flight segment in the recording source.
// A short 0.16 s tail became an almost static last frame after the replay was
// intentionally slowed for inspection, so retain enough real motion to show
// the ball leaving the second landing before the source track ends.
const POST_LAST_IMPACT_SECONDS = 0.55;
//#endregion

//#region 模型/类型
export type ReceiverVerticalTrend = 'upward' | 'downward' | 'neutral';
export type SpinReversalOutcome = 'reversed' | 'near-zero' | 'weakened';

export interface SpinReversalConfig {
  origin: SimState;
  angularVelocity: { x: number; y: number; z: number };
  tableProfile: TableImpactProfile;
  maxSeconds?: number;
  maxImpacts?: number;
  /** Optional tail length after the final modeled contact. */
  postImpactSeconds?: number;
}

export interface SpinReversalImpact extends TableImpactEvent {
  bounceIndex: number;
  timeMs: number;
  xMm: number;
  zMm: number;
}

export interface SpinQuaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface SpinTrajectoryPoint {
  xMm: number;
  yMm: number;
  zMm: number;
  timeMs: number;
  linearVelocity: { x: number; y: number; z: number };
  angularVelocity: { x: number; y: number; z: number };
  /** The integrated world-space rigid-body orientation at this physical time. */
  rotation: SpinQuaternion;
}

export interface SpinReversalResult {
  points: SpinTrajectoryPoint[];
  impacts: SpinReversalImpact[];
  initialTopSpinRpm: number;
  finalTopSpinRpm: number;
  initialSense: SpinSense;
  finalSense: SpinSense;
  outcome: SpinReversalOutcome;
  receiverTrend: ReceiverVerticalTrend;
}
//#endregion

//#region 私有成员
function receiverTrendForSpin(sense: SpinSense): ReceiverVerticalTrend {
  // Operational test only: a vertical, non-active inverted-rubber face is
  // held constant, so the vertical friction tendency is what is compared.
  if (sense === 'topspin') return 'upward';
  if (sense === 'backspin') return 'downward';
  return 'neutral';
}

function isTableImpact(state: SimState, previousY: number): boolean {
  return state.vy < 0 && previousY >= TABLE_CONTACT_Y && state.y <= TABLE_CONTACT_Y &&
    state.x >= TABLE_MIN_X && state.x <= TABLE_MAX_X &&
    state.z >= TABLE_MIN_Z && state.z <= TABLE_MAX_Z;
}

function toPoint(
  state: SimState,
  timeMs: number,
  angularVelocity: { x: number; y: number; z: number },
  rotation: SpinQuaternion,
): SpinTrajectoryPoint {
  return {
    xMm: state.x * 1000,
    yMm: state.y * 1000,
    zMm: state.z * 1000,
    timeMs,
    linearVelocity: { x: state.vx, y: state.vy, z: state.vz },
    angularVelocity: { ...angularVelocity },
    rotation: { ...rotation },
  };
}

function normalizeQuaternion(q: SpinQuaternion): SpinQuaternion {
  const length = Math.hypot(q.x, q.y, q.z, q.w);
  if (length <= 1e-12) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
}

function multiplyQuaternion(a: SpinQuaternion, b: SpinQuaternion): SpinQuaternion {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

/** Integrate a world-space angular velocity exactly as Rapier's visual pose convention: q' = dq * q. */
function integrateRotation(
  rotation: SpinQuaternion,
  angularVelocity: { x: number; y: number; z: number },
  dt: number,
): SpinQuaternion {
  const speed = Math.hypot(angularVelocity.x, angularVelocity.y, angularVelocity.z);
  if (speed <= 1e-12 || dt <= 0) return { ...rotation };
  const halfAngle = speed * dt * 0.5;
  const scale = Math.sin(halfAngle) / speed;
  const delta: SpinQuaternion = {
    x: angularVelocity.x * scale,
    y: angularVelocity.y * scale,
    z: angularVelocity.z * scale,
    w: Math.cos(halfAngle),
  };
  return normalizeQuaternion(multiplyQuaternion(delta, rotation));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clonePoint(point: SpinTrajectoryPoint): SpinTrajectoryPoint {
  return {
    ...point,
    linearVelocity: { ...point.linearVelocity },
    angularVelocity: { ...point.angularVelocity },
    rotation: { ...point.rotation },
  };
}

function slerpQuaternion(a: SpinQuaternion, b: SpinQuaternion, t: number): SpinQuaternion {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (dot > 0.9995) {
    return normalizeQuaternion({
      x: lerp(a.x, bx, t),
      y: lerp(a.y, by, t),
      z: lerp(a.z, bz, t),
      w: lerp(a.w, bw, t),
    });
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinTheta = Math.sin(theta);
  const aWeight = Math.sin((1 - t) * theta) / sinTheta;
  const bWeight = Math.sin(t * theta) / sinTheta;
  return normalizeQuaternion({
    x: a.x * aWeight + bx * bWeight,
    y: a.y * aWeight + by * bWeight,
    z: a.z * aWeight + bz * bWeight,
    w: a.w * aWeight + bw * bWeight,
  });
}
//#endregion

//#region 公开 API
export function simulateSpinReversal(config: SpinReversalConfig): SpinReversalResult {
  const state = { ...config.origin };
  const angularVelocity = { ...config.angularVelocity };
  const maxSeconds = config.maxSeconds ?? 1.6;
  const maxImpacts = config.maxImpacts ?? 2;
  const postImpactSeconds = config.postImpactSeconds ?? POST_LAST_IMPACT_SECONDS;
  const initialTopSpinRpm = topSpinRpmFromAngularZ(angularVelocity.z);
  let rotation: SpinQuaternion = { x: 0, y: 0, z: 0, w: 1 };
  const points: SpinTrajectoryPoint[] = [toPoint(state, 0, angularVelocity, rotation)];
  const impacts: SpinReversalImpact[] = [];
  let time = 0;
  let stopAfter = Number.POSITIVE_INFINITY;

  for (let step = 0; step < maxSeconds / SIMULATION_DT; step += 1) {
    const previousY = state.y;
    const angularBeforeStep = { ...angularVelocity };
    advanceSimulation(state, angularVelocity, SIMULATION_DT);
    integrateAerodynamicSpin(angularVelocity, {
      x: state.vx,
      y: state.vy,
      z: state.vz,
    }, SIMULATION_DT);
    // The orientation is part of the physical recording, not a render-time
    // effect. Use the free-flight midpoint angular velocity for this step;
    // the instantaneous table impulse is applied after the pose has reached
    // the contact point and therefore affects the next sample.
    rotation = integrateRotation(rotation, {
      x: (angularBeforeStep.x + angularVelocity.x) * 0.5,
      y: (angularBeforeStep.y + angularVelocity.y) * 0.5,
      z: (angularBeforeStep.z + angularVelocity.z) * 0.5,
    }, SIMULATION_DT);
    time += SIMULATION_DT;

    let resolvedTableImpact = false;
    if (impacts.length < maxImpacts && isTableImpact(state, previousY)) {
      resolvedTableImpact = true;
      const resolved = resolveTableImpactKinematics({
        linearVelocity: { x: state.vx, y: state.vy, z: state.vz },
        angularVelocity,
      }, config.tableProfile);
      state.y = TABLE_CONTACT_Y;
      state.vx = resolved.kinematics.linearVelocity.x;
      state.vy = resolved.kinematics.linearVelocity.y;
      state.vz = resolved.kinematics.linearVelocity.z;
      angularVelocity.x = resolved.kinematics.angularVelocity.x;
      angularVelocity.y = resolved.kinematics.angularVelocity.y;
      angularVelocity.z = resolved.kinematics.angularVelocity.z;
      impacts.push({
        ...resolved.event,
        bounceIndex: impacts.length + 1,
        timeMs: time * 1000,
        xMm: state.x * 1000,
        zMm: state.z * 1000,
      });
      if (impacts.length >= maxImpacts) stopAfter = time + postImpactSeconds;
    }

    // Never let an intentionally truncated recording source tunnel through a
    // later table crossing. A full recording replay models an extra bounce;
    // the guard remains for analysis sources that deliberately stop after two.
    const reachedUnmodeledTableImpact = !resolvedTableImpact && impacts.length >= maxImpacts && isTableImpact(state, previousY);
    if (reachedUnmodeledTableImpact) {
      state.y = TABLE_CONTACT_Y;
    }
    points.push(toPoint(state, time * 1000, angularVelocity, rotation));
    if (reachedUnmodeledTableImpact || time >= stopAfter || state.y <= 0 || state.x > 3.35 || Math.abs(state.z) > 2.2) break;
  }

  const initialSense = classifySpin(initialTopSpinRpm);
  const finalTopSpinRpm = impacts.at(-1)?.afterTopSpinRpm ?? initialTopSpinRpm;
  const finalSense = classifySpin(finalTopSpinRpm);
  const outcome: SpinReversalOutcome = impacts.some(impact => impact.spinReversed)
    ? 'reversed'
    : finalSense === 'neutral' || impacts.some(impact => impact.afterSense === 'neutral')
      ? 'near-zero'
      : 'weakened';
  return {
    points,
    impacts,
    initialTopSpinRpm,
    finalTopSpinRpm,
    initialSense,
    finalSense,
    outcome,
    receiverTrend: receiverTrendForSpin(finalSense),
  };
}

/** Sample only the already-integrated physical recording; presentation speed never changes this data. */
export function sampleSpinTrajectory(result: SpinReversalResult, timeMs: number): SpinTrajectoryPoint {
  const points = result.points;
  if (points.length === 0) {
    throw new Error('Cannot sample an empty spin trajectory');
  }
  if (timeMs <= points[0].timeMs) return clonePoint(points[0]);
  if (timeMs >= points.at(-1)!.timeMs) return clonePoint(points.at(-1)!);

  let low = 0;
  let high = points.length - 1;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].timeMs <= timeMs) low = middle;
    else high = middle;
  }
  const a = points[low];
  const b = points[high];
  const span = Math.max(1e-9, b.timeMs - a.timeMs);
  const t = Math.max(0, Math.min(1, (timeMs - a.timeMs) / span));
  return {
    xMm: lerp(a.xMm, b.xMm, t),
    yMm: lerp(a.yMm, b.yMm, t),
    zMm: lerp(a.zMm, b.zMm, t),
    timeMs,
    linearVelocity: {
      x: lerp(a.linearVelocity.x, b.linearVelocity.x, t),
      y: lerp(a.linearVelocity.y, b.linearVelocity.y, t),
      z: lerp(a.linearVelocity.z, b.linearVelocity.z, t),
    },
    angularVelocity: {
      x: lerp(a.angularVelocity.x, b.angularVelocity.x, t),
      y: lerp(a.angularVelocity.y, b.angularVelocity.y, t),
      z: lerp(a.angularVelocity.z, b.angularVelocity.z, t),
    },
    rotation: slerpQuaternion(a.rotation, b.rotation, t),
  };
}

export function profileForSpinReversalMode(mode: 'standard' | 'critical' | 'reversal'): TableImpactProfile {
  if (mode === 'critical') return TABLE_IMPACT_PROFILES.critical;
  if (mode === 'reversal') return TABLE_IMPACT_PROFILES['high-grip'];
  return TABLE_IMPACT_PROFILES.standard;
}
//#endregion

//#region 业务逻辑
//#endregion

//#region 方法/工具
//#endregion
