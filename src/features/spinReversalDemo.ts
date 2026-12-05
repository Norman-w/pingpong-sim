//#region 导入/依赖
import * as THREE from 'three';
import {
  getPreset,
  profileForSpinReversalMode,
  sampleSpinTrajectory,
  simulateSpinReversal,
  solveLaunch,
  TABLE_IMPACT_PROFILES,
  type LaunchSolution,
  type SpinReversalResult,
  type TableImpactProfile,
} from '../serveMachine';
//#endregion

//#region 常量/配置
//#endregion

//#region 模型/类型
export type SpinReversalMode = 'standard' | 'critical' | 'reversal';

export interface SpinReversalRun {
  solution: LaunchSolution;
  standardSolution: LaunchSolution;
  comparisonSolution: LaunchSolution;
  standard: SpinReversalResult;
  comparison: SpinReversalResult;
  /** Recording-only tracks continue through one natural post-second bounce. */
  recordingStandard: SpinReversalResult;
  recordingComparison: SpinReversalResult;
  comparisonProfile: TableImpactProfile;
}

export interface SpinReversalRunOptions {
  /** Optional recording-only launch tuning; the normal topic keeps the baseline model. */
  standardTopSpinRpm?: number;
  comparisonTopSpinRpm?: number;
}
//#endregion

//#region 私有成员
/**
 * The first-part edit ends while the ball is descending toward the third
 * table contact. The third impact remains in the physical source so later
 * chapters can use it, but it must not appear in this editorial take.
 */
export const RECORDING_END_BEFORE_NEXT_IMPACT_MS = 100;

export function recordingEditorialEndMs(result: SpinReversalResult): number {
  const lastPointMs = result.points.at(-1)?.timeMs ?? 0;
  const nextImpactMs = result.impacts[2]?.timeMs;
  if (nextImpactMs === undefined) return lastPointMs;
  const previousImpactMs = result.impacts[1]?.timeMs ?? 0;
  return Math.max(previousImpactMs, nextImpactMs - RECORDING_END_BEFORE_NEXT_IMPACT_MS);
}

function recordingEditorialPoints(result: SpinReversalResult): SpinReversalResult['points'] {
  const endMs = recordingEditorialEndMs(result);
  const points = result.points.filter(point => point.timeMs < endMs);
  const finalPoint = sampleSpinTrajectory(result, endMs);
  if (points.length === 0 || points.at(-1)!.timeMs < endMs) points.push(finalPoint);
  return points;
}

function comparisonProfileForMode(mode: SpinReversalMode): TableImpactProfile {
  return mode === 'standard'
    ? TABLE_IMPACT_PROFILES['low-grip']
    : profileForSpinReversalMode(mode);
}

function spinSolution(topSpinRpm = -3200): LaunchSolution {
  const preset = { ...getPreset('serve-back-short'), topRpm: topSpinRpm };
  return solveLaunch(preset, {
    strength: 1,
    cadence: preset.cadence,
    targetLane: 'middle',
    randomize: false,
    playerLevel: 'club',
  });
}

function comparisonTopSpinRpmForMode(mode: SpinReversalMode): number {
  // This critical take is intentionally still negative after the second
  // bounce, but close enough to zero to make the remaining backspin visible.
  if (mode === 'critical') return -2100;
  if (mode === 'reversal') return -1860;
  return -3200;
}

function spinOrigin(solution: LaunchSolution, zOffsetMm: number): {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
} {
  return {
    x: solution.originMm.x / 1000,
    y: solution.originMm.y / 1000,
    z: solution.originMm.z / 1000 + zOffsetMm / 1000,
    vx: solution.velocityMm.x / 1000,
    vy: solution.velocityMm.y / 1000,
    vz: solution.velocityMm.z / 1000,
  };
}

function spinSenseLabel(sense: SpinReversalResult['finalSense']): string {
  if (sense === 'topspin') return '上旋';
  if (sense === 'backspin') return '下旋';
  return '接近不转';
}

function spinRpmLabel(rpm: number): string {
  if (Math.abs(rpm) <= 25) return '接近不转';
  return `${rpm > 0 ? '上旋' : '下旋'} ${Math.abs(Math.round(rpm))} rpm`;
}

function spinImpactSummary(result: SpinReversalResult): string {
  if (result.impacts.length === 0) return '未检测到有效落台';
  return result.impacts.map(impact =>
    `第${impact.bounceIndex}跳 ${spinRpmLabel(impact.beforeTopSpinRpm)}→${spinRpmLabel(impact.afterTopSpinRpm)}`,
  ).join('；');
}

function comparisonDisplayLabel(profile: TableImpactProfile): string {
  if (profile.id === 'critical') return '下旋调小';
  if (profile.id === 'high-grip') return '过零这一档';
  return '常规下旋';
}
//#endregion

//#region 公开 API
export function createSpinReversalRun(
  mode: SpinReversalMode,
  options: SpinReversalRunOptions = {},
): SpinReversalRun {
  const standardSolution = spinSolution(options.standardTopSpinRpm ?? -3200);
  const comparisonSolution = spinSolution(options.comparisonTopSpinRpm ?? comparisonTopSpinRpmForMode(mode));
  const comparisonProfile = comparisonProfileForMode(mode);
  const standardOrigin = spinOrigin(standardSolution, -180);
  const comparisonOrigin = spinOrigin(comparisonSolution, 180);
  return {
    // Kept as the baseline alias for existing consumers. New callers should
    // use the two explicit solutions below because critical/reversal are
    // different incoming-spin trials under the same physical table model.
    solution: standardSolution,
    standardSolution,
    comparisonSolution,
    standard: simulateSpinReversal({
      origin: standardOrigin,
      angularVelocity: standardSolution.angularVelocity,
      tableProfile: TABLE_IMPACT_PROFILES.standard,
    }),
    comparison: simulateSpinReversal({
      origin: comparisonOrigin,
      angularVelocity: comparisonSolution.angularVelocity,
      tableProfile: comparisonProfile,
    }),
    recordingStandard: simulateSpinReversal({
      origin: standardOrigin,
      angularVelocity: standardSolution.angularVelocity,
      tableProfile: TABLE_IMPACT_PROFILES.standard,
      maxSeconds: 2.0,
      maxImpacts: 3,
      postImpactSeconds: 0.2,
    }),
    recordingComparison: simulateSpinReversal({
      origin: comparisonOrigin,
      angularVelocity: comparisonSolution.angularVelocity,
      tableProfile: comparisonProfile,
      maxSeconds: 2.0,
      maxImpacts: 3,
      postImpactSeconds: 0.2,
    }),
    comparisonProfile,
  };
}

export function spinOriginFromSolution(solution: LaunchSolution, zOffsetMm: number): {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
} {
  return spinOrigin(solution, zOffsetMm);
}

export function spinMetricsHtml(run: SpinReversalRun): string {
  const standardRpm = run.standard.impacts.at(-1)?.afterTopSpinRpm ?? 0;
  const comparisonRpm = run.comparison.impacts.at(-1)?.afterTopSpinRpm ?? 0;
  return `<strong>蓝色球（常规下旋）</strong>：两次落台后仍是${spinSenseLabel(run.standard.finalSense)}<br>` +
    `<strong>红色球（${comparisonDisplayLabel(run.comparisonProfile)}）</strong>：第二跳后${spinSenseLabel(run.comparison.finalSense)}<br>` +
    `<span class="spin-rpm-note">仿真读数：蓝 ${Math.round(standardRpm)} rpm · 红 ${comparisonRpm > 0 ? '+' : ''}${Math.round(comparisonRpm)} rpm</span><br>` +
    `<span class="spin-caveat">蓝红只差出手时的下旋大小，球台条件不换。</span><br>` +
    `<span class="spin-caveat">球速、落台角度和起手转速，都会影响最后的结果。</span><br>` +
    `<span class="spin-caveat">球面彩色分区跟着球一起转，方便看清自转方向。</span><br>` +
    `<span class="spin-caveat">这只是当前这组条件下的仿真结果。</span>`;
}

/** Keep the recording card readable at a glance; detailed source ranges stay
 * in the normal simulation panel and the physics audit document. */
export function spinRecordingMetricsHtml(run: SpinReversalRun): string {
  const standardRpm = run.standard.impacts.at(-1)?.afterTopSpinRpm ?? 0;
  const comparisonRpm = run.comparison.impacts.at(-1)?.afterTopSpinRpm ?? 0;
  const comparisonLabel = comparisonDisplayLabel(run.comparisonProfile);
  const focus = run.comparisonProfile.id === 'critical'
    ? { tone: 'critical', label: '临界条件｜红球：第二跳后接近不转' }
    : run.comparisonProfile.id === 'high-grip'
      ? { tone: 'reversal', label: '过零条件｜红球：第二跳后显示上旋' }
      : { tone: 'standard', label: '标准条件｜蓝球：两次碰台后仍是下旋' };
  const outcome = run.comparison.outcome === 'reversed'
    ? '第二跳后过零，变成上旋'
    : run.comparison.outcome === 'near-zero'
      ? '第二跳后接近不转'
      : '第二跳后仍是下旋';
  const standardFocusClass = focus.tone === 'standard' ? ' is-focus' : '';
  const comparisonFocusClass = focus.tone === 'standard' ? '' : ' is-focus';
  const comparisonSignedRpm = `${comparisonRpm > 0 ? '+' : ''}${Math.round(comparisonRpm)}`;
  return `<div class="recording-data-head">` +
    `<div><span class="recording-data-kicker">碰台后的结果</span><strong>转速读数</strong></div>` +
    `</div>` +
    `<div class="recording-data-focus ${focus.tone}"><span class="recording-data-focus-dot"></span><span>${focus.label}</span></div>` +
    `<div class="recording-data-row blue${standardFocusClass}">` +
      `<span class="recording-data-dot"></span>` +
      `<div class="recording-data-copy"><b>蓝球</b><span>标准条件 · 两次落台后仍是下旋</span></div>` +
      `<strong class="recording-data-state blue">下旋</strong>` +
    `</div>` +
    `<div class="recording-data-row red${comparisonFocusClass}">` +
      `<span class="recording-data-dot"></span>` +
      `<div class="recording-data-copy"><b>红球</b><span>${comparisonLabel} · ${outcome}</span></div>` +
      `<strong class="recording-data-state red">${run.comparison.finalSense === 'topspin' ? '上旋' : run.comparison.finalSense === 'backspin' ? '下旋' : '近零'}</strong>` +
    `</div>` +
    `<div class="recording-data-rpm"><span>带符号转速 · 仿真计算值</span><strong><i class="blue">蓝 ${Math.round(standardRpm)} RPM</i><i class="red">红 ${comparisonSignedRpm} RPM</i></strong></div>` +
    `<div class="recording-data-legend">正值＝上旋 · 负值＝下旋 · 接近 0＝近零　单位：转/分钟</div>` +
    `<div class="recording-data-foot"><span class="recording-data-foot-dot"></span>同一球台 · 只调整出手时的下旋</div>`;
}

export function spinOverlayStatus(run: SpinReversalRun): string {
  const comparisonOutcome = run.comparison.outcome === 'reversed'
    ? '第二跳过零，变成上旋'
    : run.comparison.outcome === 'near-zero'
      ? '第二跳接近不转'
      : '第二跳仍是下旋';
  return `蓝球：标准条件·下旋减弱；红球：${comparisonOutcome}。`;
}

export function buildSpinTrajectoryLines(
  run: SpinReversalRun,
  recording = false,
  singleBall?: { track: 'standard' | 'comparison'; color: number },
): THREE.Line[] {
  const lines: Array<[SpinReversalResult, number]> = singleBall
    ? [[
      singleBall.track === 'comparison'
        ? recording ? run.recordingComparison : run.comparison
        : recording ? run.recordingStandard : run.standard,
      singleBall.color,
    ]]
    : [
      [recording ? run.recordingStandard : run.standard, 0x54d6ff],
      [recording ? run.recordingComparison : run.comparison, 0xff5d73],
    ];
  return lines.map(([result, color]) => {
    const sourcePoints = recording ? recordingEditorialPoints(result) : result.points;
    const points = sourcePoints.map(point => new THREE.Vector3(
      point.xMm,
      point.yMm,
      point.zMm,
    ));
    return new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92 }),
    );
  });
}
//#endregion

//#region 业务逻辑
//#endregion

//#region 方法/工具
//#endregion
