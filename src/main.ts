//#region 导入/依赖
import * as THREE from 'three';
import { createIcons, MousePointer2, ArrowDown, X, Wrench, Bot, Eye, FlaskConical, BarChart3, Minus, Play } from 'lucide';
import { createSceneBootstrap } from './scene/sceneBootstrap';
import { initBallVisuals } from './scene/ballVisuals';
import { loadSceneStls } from './scene/stlLoader';
import { initWindowManager } from './ui/windowManager';
import { init as initPhysics, getBalls, removeBall, step as physicsStep, syncMeshes, getBallCount, type RapierBall } from './physics';
import { SHOT_PRESETS, sampleSpinTrajectory, topSpinRpmFromAngularZ, type SpinReversalResult } from './serveMachine';
import { initReceiveStance } from './features/receiveStance';
import { initMachineUi, type MachineUiApi } from './features/machineUi';
import { initTrackingReplay, type TrackingReplayApi } from './features/trackingReplay';
import { initTrackingDemo, type TrackingDemoApi } from './features/trackingDemo';
import { initTopicDemo, type TopicDemoApi, type DemoId } from './features/topicDemo';
import {
  initRecordingCamera,
  RECORDING_CAMERA_CYCLE_SECONDS,
  type RecordingCameraShot,
  type RecordingCameraPhase,
  type RecordingCameraApi,
} from './features/recordingCamera';
import { initRecordingEffects, type RecordingEffectsApi } from './features/recordingEffects';
import { recordingEditorialEndMs } from './features/spinReversalDemo';
import { initRecordingSpeedometer } from './ui/recordingSpeedometer';
import {
  RECORDING_BALL_COLORS,
  recordingBallColorFromQuery,
  recordingBallLabel as recordingPaletteBallLabel,
} from './features/recordingPalette';

//#endregion

//#region 常量/配置
//#endregion

//#region 模型/类型
//#endregion
//#region 私有成员
createIcons({ icons: { MousePointer2, ArrowDown, X, Wrench, Bot, Eye, FlaskConical, BarChart3, Minus, Play } });

let machineUiApi!: MachineUiApi;
let trackingReplayApi!: TrackingReplayApi;
let trackingDemoApi!: TrackingDemoApi;
let topicDemoApi!: TopicDemoApi;

const { syncWindowIndicators } = initWindowManager({
  isMachineActive: () => machineUiApi?.machineRunning ?? false,
  isTrackingActive: () => trackingDemoApi?.isTrackingEnabled() ?? false,
  isDemoActive: () => topicDemoApi?.isDemoActive() ?? false,
});

const {
  canvas: c,
  scene,
  camera,
  renderer,
  controls,
  TABLE_TOP_Y,
  TABLE_LENGTH,
  TABLE_CENTER_X,
  TABLE_CENTER_Z,
  VENUE_WIDTH,
} = createSceneBootstrap();

const {
  bGeo,
  ballMaterial,
  machineBallMeta,
  setBallStyle,
  spawnPhysicsBall,
  dropBall,
  clearBalls,
  setResetMachineOnClear,
  BALL_RADIUS,
} = initBallVisuals({ scene, tableTopY: TABLE_TOP_Y });

const receiveStance = initReceiveStance({
  scene,
  camera,
  controls,
  TABLE_TOP_Y,
  TABLE_CENTER_X,
  TABLE_CENTER_Z,
  VENUE_WIDTH,
  getActivePreset: () => machineUiApi.activePreset,
  getTargetLane: () => machineUiApi.targetLane,
  getIntendedLandingMm: () => ({
    x: machineUiApi.targetMarker.position.x,
    z: machineUiApi.targetMarker.position.z,
  }),
  isTrackingReplayMode: () => trackingReplayApi.isReplayMode(),
  getTrackingReplayMesh: () => trackingReplayApi.getReplayMesh(),
  isTrackingEnabled: () => trackingDemoApi.isTrackingEnabled(),
  onStartTrackingDemo: () => { void trackingDemoApi.startTrackingDemo(); },
});

machineUiApi = initMachineUi({
  scene,
  TABLE_TOP_Y,
  TABLE_CENTER_X,
  TABLE_CENTER_Z,
  BALL_RADIUS,
  spawnPhysicsBall,
  machineBallMeta,
  setBallStyle,
  syncWindowIndicators,
  stopTrackingDemo: () => trackingDemoApi.stopTrackingDemo(),
  clearDemoLines: () => topicDemoApi.clearDemoLines(),
  setActiveDemoItem: id => topicDemoApi.setActiveDemoItem(id as DemoId | null),
  exitTopicDemo: () => topicDemoApi?.exitTopicDemo(),
  refreshReplayCuePointsUi: () => trackingReplayApi?.refreshCuePointsUi(),
  receiveStance,
  isTrackingEnabled: () => trackingDemoApi?.isTrackingEnabled() ?? false,
  isTrackingReplayMode: () => trackingReplayApi?.isReplayMode() ?? false,
  isTrackingContinuous: () => trackingDemoApi?.isTrackingContinuous() ?? false,
  hasTrackingSession: () => trackingDemoApi?.hasTrackingSession() ?? false,
});

receiveStance.applyViewPreset();
receiveStance.updateContactGuide(false);
receiveStance.updateReceiverLevelDisplay();

trackingReplayApi = initTrackingReplay({
  scene,
  camera,
  controls,
  bGeo,
  ballMaterial,
  receiveStance,
  machineUiApi,
  syncWindowIndicators,
  onAutoReplayEnabled: () => trackingDemoApi.clearContinuousQueue(),
  onAutoReplayDisabled: () => trackingDemoApi.resumeContinuousIfActive(),
  onReplayStateChanged: () => trackingDemoApi.updateControlState(),
  onContinuousFollowDemoCycle: () => {
    // Next full-table lob target, then 1 live + 1× full-speed replay + 2× slow.
    machineUiApi.discardBallsExcept(null);
    machineUiApi.rollAndLockLobDemoTarget();
    trackingDemoApi.launchNextLiveDemoBall();
  },
});

let lastT = performance.now();
trackingDemoApi = initTrackingDemo({
  camera,
  controls,
  TABLE_TOP_Y,
  TABLE_LENGTH,
  BALL_RADIUS,
  receiveStance,
  machineUiApi,
  trackingReplay: trackingReplayApi,
  clearBalls,
  syncWindowIndicators,
  // After a feed, drop hitch time so the new ball is not stepped mid-arc.
  onLiveBallLaunched: () => { lastT = performance.now(); },
  isDemoActive: () => topicDemoApi?.isDemoActive() ?? false,
  exitTopicDemo: () => topicDemoApi?.exitTopicDemo(),
});

topicDemoApi = initTopicDemo({
  scene,
  TABLE_TOP_Y,
  BALL_RADIUS,
  spawnPhysicsBall,
  clearBalls,
  machineUiApi,
  receiveStance,
  trackingDemo: trackingDemoApi,
  trackingReplay: trackingReplayApi,
  syncWindowIndicators,
});

const recordingParams = new URLSearchParams(window.location.search);
const recordingMode = recordingParams.get('recording');
const requestedSpinMode = recordingParams.get('mode');
const requestedRecordingFps = Number(recordingParams.get('recordingFps'));
const requestedRecordingDuration = Number(recordingParams.get('recordingDuration'));
const requestedRecordingReplayDuration = Number(recordingParams.get('recordingReplayDuration'));
const requestedRecordingShot = recordingParams.get('recordingShot');
const requestedRecordingChapter = recordingParams.get('recordingChapter');
const recordingCaptionsEnabled = recordingParams.get('recordingCaptions') !== '0';
const recordingAdjustmentMode = recordingMode === 'spin-reversal' && requestedRecordingChapter === 'adjustment';
const recordingReversalMode = recordingMode === 'spin-reversal' && requestedRecordingChapter === 'reversal';
const requestedRecordingBallColor = recordingBallColorFromQuery(recordingParams);
// The normal-speed voice track is the timing master for the opening take.
// These are the starts from the generated SRT; the canvas captions follow
// them instead of shortening or time-stretching the audio to fit the picture.
const recordingVoiceoverCueTimesSeconds = recordingReversalMode
  ? [1.80, 10.40, 19.24, 23.32, 31.80, 37.96, 41.52, 48.20, 51.64, 61.04] as const
  : recordingAdjustmentMode
  ? [2.16, 11.36, 18.68, 26.96, 31.00] as const
  : [1.68, 6.60, 10.16, 16.52, 24.16] as const;
// The external capture target is 60 fps by default. A capped elapsed step
// keeps one long browser hitch from teleporting the ball across a whole
// capture interval; the browser can hold the previous canvas frame instead.
const recordingCaptureFps = Number.isFinite(requestedRecordingFps) && requestedRecordingFps >= 24 && requestedRecordingFps <= 60
  ? requestedRecordingFps
  : 60;
const recordingCameraShot: RecordingCameraShot = requestedRecordingShot === 'contact' || requestedRecordingShot === 'force'
  ? requestedRecordingShot
  : 'overview';
if (recordingMode === 'spin-reversal') {
  document.body.dataset.recordingShot = recordingCameraShot;
  document.body.dataset.recordingChapter = recordingReversalMode ? 'reversal' : recordingAdjustmentMode ? 'adjustment' : 'first';
}
// The narration duration is the editorial clock. The physical trajectory is
// sampled at one constant rate for the whole take; only the measured contact
// instants insert a short hold. No section-specific speed multipliers are
// allowed, because they make slow motion visibly accelerate or decelerate.
const recordingTargetDurationSeconds = Number.isFinite(requestedRecordingDuration) && requestedRecordingDuration > 1
  ? requestedRecordingDuration
  : 29.389;
// The adjustment take contains a longer voice track, but its physical motion
// keeps the same editorial sampling rate as the opening take. The reversal
// take keeps the 67 s narration clock while replaying the measured trajectory
// in a 45 s physical window, so the two contact instants land on the locked
// 10.4 s / 31.8 s narration cues; the remaining tail holds the measured end
// state instead of restarting or making the ball disappear.
const recordingReplayTargetDurationSeconds = Number.isFinite(requestedRecordingReplayDuration) && requestedRecordingReplayDuration > 1
  ? requestedRecordingReplayDuration
  : recordingReversalMode ? 45 : recordingAdjustmentMode ? 38.389 : recordingTargetDurationSeconds;
const recordingImpactPauseSeconds = recordingCameraShot === 'force'
  ? 7.80
  : 0.72;
// Hold the first measured landing long enough to prove the first bounce, then
// hand the camera to the recorded opponent-side landing.
const recordingFirstBounceFocusHoldSeconds = 1.80;
// The gauge is an editorial readout of the same physical replay sample. Ten
// m/s keeps the short-serve range legible without implying a universal speed
// limit for every shot in the simulator.
const recordingSpeedometerMaxMps = 10;
const recordingSpinometerMaxRpm = 6000;
const recordingSpeedometer = initRecordingSpeedometer(document.body, {
  maxSpeedMps: recordingSpeedometerMaxMps,
  maxRpm: recordingSpinometerMaxRpm,
});
type RecordingContactSlowPhase = 'idle' | 'ramp-in' | 'hold' | 'ramp-out';
type RecordingBetweenBouncePhase = 'idle' | 'ramp-in' | 'hold' | 'ramp-out';
const recordingSpinMode = requestedSpinMode === 'standard' || requestedSpinMode === 'critical' || requestedSpinMode === 'reversal'
  ? requestedSpinMode
  : 'reversal';
const recordingSingleBall = recordingMode === 'spin-reversal'
  && recordingParams.get('recordingBallMode') === 'single';
const RECORDING_SINGLE_BALL_COLOR = RECORDING_BALL_COLORS[requestedRecordingBallColor];

function recordingFocusColor(): number {
  if (recordingSingleBall) return RECORDING_SINGLE_BALL_COLOR;
  return recordingSpinMode === 'standard' ? 0x54d6ff : 0xff5d73;
}

function recordingBallLabel(color?: number): string {
  if (recordingSingleBall && color === RECORDING_SINGLE_BALL_COLOR) return recordingPaletteBallLabel(requestedRecordingBallColor);
  if (color === 0x54d6ff) return '蓝球';
  if (color === 0xff5d73) return '红球';
  return '球';
}
// The two launch lanes are deliberately separated in z.  Start each detail
// camera on the lane that the narration actually follows; using one midpoint
// anchor made the blue standard ball miss the first contact by a full lane.
const recordingFocusAnchor = recordingMode === 'spin-reversal'
  ? new THREE.Vector3(742, TABLE_TOP_Y + 8, recordingSpinMode === 'standard' ? -1137 : -777)
  : undefined;
const recordingCamera: RecordingCameraApi | null = recordingMode === 'spin-reversal'
  ? initRecordingCamera({
    camera,
    controls,
    shot: recordingCameraShot,
    cycleSeconds: recordingReversalMode ? recordingTargetDurationSeconds + 1 : undefined,
    focusAnchor: recordingFocusAnchor,
    getFocusPoint: () => recordingCameraFocusPoint?.clone() ?? null,
  })
  : null;
// Every recording shot gets the measured ring/rubbing mark and one force
// vector at a time. Only the force insert adds the explanatory card; overview
// and contact shots keep the flight path clear while the arrow remains tied
// to the measured contact point.
const recordingEffects: RecordingEffectsApi | null = recordingMode === 'spin-reversal' && (recordingCameraShot === 'overview' || recordingCameraShot === 'contact' || recordingCameraShot === 'force')
  ? initRecordingEffects({
    scene,
    tableTopY: TABLE_TOP_Y,
    focusBallLabel: recordingBallLabel(recordingFocusColor()),
    // Overview takes keep the single in-place force arrow and contact ring,
    // while the force insert additionally carries the explanatory card. This
    // makes the friction direction visible without putting a large panel over
    // the flight path.
    showArrows: true,
    showCard: recordingCameraShot === 'force',
  })
  : null;
const recordingDemoRestartSeconds = recordingReversalMode
  ? recordingTargetDurationSeconds + 1
  : RECORDING_CAMERA_CYCLE_SECONDS;
// Keep the last sampled post-bounce pose visible after the physical source
// track ends; the next cycle starts from a fresh deterministic recording.
// Give the opening frame a real preparation beat.  The source take must show
// the ball at its launch point before the flight begins; otherwise the first
// visible frame reads like a crop from the middle of a rally.
const recordingPreLaunchHoldSeconds = recordingAdjustmentMode ? 9.60 : 0.60;
let recordingCycleElapsed = 0;
let recordingLaunchPending = false;
let recordingPreLaunchRemaining = 0;
// Recording playback has its own presentation clock. The physical trajectory
// and rigid-body orientation are integrated once by simulateSpinReversal and
// sampled here; no slowed Rapier step is allowed to create a second version
// of the motion.
const recordingReplayContactWindowSeconds = 0.055;
let recordingReplayPhysicalTimeSeconds = 0;
let recordingReplayUniformScale = 0;
const recordingImpactCounts = new WeakMap<RapierBall, number>();
let recordingContactSlowPhase: RecordingContactSlowPhase = 'idle';
let recordingContactSlowPhaseElapsed = 0;
let recordingImpactPauseRemaining = 0;
let recordingBetweenBouncePhase: RecordingBetweenBouncePhase = 'idle';
let recordingBetweenBouncePhaseElapsed = 0;
let recordingCameraFocusPoint: THREE.Vector3 | null = null;
let recordingScheduledCameraFocusPoint: THREE.Vector3 | null = null;
let recordingPendingCameraFocusPoint: THREE.Vector3 | null = null;
let recordingFocusImpact = 0;

const recordingPhaseLabels: Record<RecordingCameraPhase, string> = {
  establish: recordingSingleBall ? '开场 · 球拍摩擦球的中下部' : '开场 · 先看两球的起始状态',
  approach: '推进 · 跟到球网和落点区域',
  contact: '接触 · 看清落台和旋转变化',
  hold: '停留 · 给数据和结论留出时间',
};

async function startRecordingSpinCycle(): Promise<void> {
  if (recordingLaunchPending) return;
  recordingLaunchPending = true;
  recordingCycleElapsed = 0;
  recordingPreLaunchRemaining = 0;
  recordingReplayPhysicalTimeSeconds = 0;
  recordingReplayUniformScale = 0;
  recordingContactSlowPhase = 'idle';
  recordingContactSlowPhaseElapsed = 0;
  recordingImpactPauseRemaining = 0;
  recordingBetweenBouncePhase = 'idle';
  recordingBetweenBouncePhaseElapsed = 0;
  recordingCameraFocusPoint = null;
  recordingScheduledCameraFocusPoint = null;
  recordingPendingCameraFocusPoint = null;
  recordingFocusImpact = 0;
  recordingEffects?.reset();
  recordingCamera?.reset();
  try {
    await topicDemoApi.startSpinReversalDemo(recordingSpinMode);
    // The demo spawns the real physics balls synchronously.  Hold that
    // measured launch pose for a short, explicit preparation beat so capture
    // starts with "ready -> serve", not with a ball already in mid-air.
    recordingPreLaunchRemaining = recordingPreLaunchHoldSeconds;
  } finally {
    recordingLaunchPending = false;
  }
}

function recordingReplayBallForClock(): RapierBall | null {
  const focusColor = recordingFocusColor();
  const focusBall = getBalls().find(ball => ball.recordingColor === focusColor && ball.recordingReplayResult);
  return focusBall
    ?? getBalls().find(ball => ball.recordingReplayResult)
    ?? null;
}

function recordingReplayResultForClock(): SpinReversalResult | null {
  return recordingReplayBallForClock()?.recordingReplayResult ?? null;
}

function recordingReplayImpactTimesSeconds(result: SpinReversalResult | null): number[] {
  // The third bounce keeps the extended source physically honest, but the
  // first-part edit only stages the first two contact explanations.
  return result?.impacts.slice(0, 2).map(impact => impact.timeMs / 1000) ?? [];
}

function recordingReplayRateAt(physicalTimeSeconds: number): number {
  const result = recordingReplayResultForClock();
  if (!result) return 0.04;
  if (recordingReplayUniformScale <= 0) {
    const physicalDurationSeconds = recordingEditorialEndMs(result) / 1000;
    const contactHoldSeconds = recordingReplayImpactTimesSeconds(result).length * recordingImpactPauseSeconds;
    const movingDurationSeconds = Math.max(
      0.1,
      recordingReplayTargetDurationSeconds - recordingPreLaunchHoldSeconds - contactHoldSeconds,
    );
    recordingReplayUniformScale = Math.max(0.001, physicalDurationSeconds / movingDurationSeconds);
  }
  return recordingReplayUniformScale;
}

function updateRecordingReplayPhaseLabels(): void {
  const result = recordingReplayResultForClock();
  const impacts = recordingReplayImpactTimesSeconds(result);
  recordingContactSlowPhase = 'idle';
  recordingBetweenBouncePhase = 'idle';
  recordingContactSlowPhaseElapsed = 0;
  recordingBetweenBouncePhaseElapsed = 0;
  if (recordingPreLaunchRemaining > 0 || impacts.length === 0) return;

  for (const impact of impacts) {
    const distance = recordingReplayPhysicalTimeSeconds - impact;
    if (Math.abs(distance) <= recordingReplayContactWindowSeconds) {
      recordingContactSlowPhase = distance < 0 ? 'ramp-in' : 'ramp-out';
      recordingContactSlowPhaseElapsed = Math.abs(distance);
      return;
    }
  }
  if (
    impacts.length >= 2 &&
    recordingReplayPhysicalTimeSeconds > impacts[0] + recordingReplayContactWindowSeconds &&
    recordingReplayPhysicalTimeSeconds < impacts[1] - recordingReplayContactWindowSeconds
  ) {
    recordingBetweenBouncePhase = 'hold';
    recordingBetweenBouncePhaseElapsed = recordingReplayPhysicalTimeSeconds - impacts[0];
  }
}

function applyRecordingReplaySample(physicalTimeSeconds: number): void {
  const physicalTimeMs = physicalTimeSeconds * 1000;
  for (const ball of getBalls()) {
    const result = ball.recordingReplayResult;
    if (!result) continue;
    const sample = sampleSpinTrajectory(result, physicalTimeMs);
    ball.body.setTranslation({
      x: sample.xMm / 1000,
      y: sample.yMm / 1000,
      z: sample.zMm / 1000,
    }, true);
    ball.body.setRotation(sample.rotation, true);
    ball.body.setLinvel(sample.linearVelocity, true);
    ball.body.setAngvel(sample.angularVelocity, true);
    ball.supportedByTable = false;

    const impactCount = result.impacts.filter(impact => impact.timeMs <= physicalTimeMs + 1e-7).length;
    if (impactCount !== ball.tableImpacts) {
      ball.tableImpacts = impactCount;
      ball.lastTableImpact = impactCount > 0
        ? {
          x: result.impacts[impactCount - 1].xMm / 1000,
          z: result.impacts[impactCount - 1].zMm / 1000,
        }
        : null;
    }
  }
}

function updateRecordingReplay(elapsedSeconds: number): void {
  // Keep the exact launch pose through the preparation beat. Once motion
  // starts, advance only a presentation-to-physical time mapping and sample
  // the recorded state. Angular velocity and orientation therefore slow by
  // exactly the same factor as position; they are never manually integrated
  // against wall-clock time.
  if (recordingPreLaunchRemaining <= 0 && recordingImpactPauseRemaining <= 0) {
    const result = recordingReplayResultForClock();
    const endTime = result ? recordingEditorialEndMs(result) : 0;
    const rate = recordingReplayRateAt(recordingReplayPhysicalTimeSeconds);
    recordingReplayPhysicalTimeSeconds = Math.min(
      endTime / 1000,
      recordingReplayPhysicalTimeSeconds + Math.max(0, elapsedSeconds) * rate,
    );
  }
  applyRecordingReplaySample(recordingReplayPhysicalTimeSeconds);
  updateRecordingReplayPhaseLabels();
}

function smoothstep01(progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * (3 - 2 * t);
}

function setRecordingBallOpacity(ball: RapierBall, opacity: number): void {
  const material = Array.isArray(ball.mesh.material) ? ball.mesh.material[0] : ball.mesh.material;
  if (!(material instanceof THREE.MeshBasicMaterial)) return;
  const nextOpacity = Math.max(0, Math.min(1, opacity));
  // Opacity is a uniform on MeshBasicMaterial. Marking the material dirty on
  // every capture frame forces a shader/material re-check and can hitch an
  // otherwise deterministic 60 fps take.
  if (Math.abs(material.opacity - nextOpacity) > 1e-4) material.opacity = nextOpacity;
}

function updateRecordingFocusVisuals(): void {
  if (recordingMode !== 'spin-reversal') return;
  const focusColor = recordingFocusColor();
  for (const ball of getBalls()) {
    if (ball.recordingColor === undefined) continue;
    // Keep the selected path fully readable and deliberately recede the
    // comparison path. A held post-bounce pose remains visible while the
    // subtitle/data beat finishes; it must not fade into an empty stage.
    // In a contact take the comparison path is deliberately a ghost. It stays
    // available for spatial context, but it cannot compete with the selected
    // ball at the exact first-landing result beat.
    const focusOpacity = ball.recordingColor === focusColor
      ? 1
      : recordingCameraShot === 'contact'
        ? 0.08
        : 0.24;
    setRecordingBallOpacity(ball, focusOpacity);
  }
}

function updateRecordingImpactCues(): void {
  if (recordingMode !== 'spin-reversal') return;
  const pending: Array<{
    ball: RapierBall;
    impact: number;
    event: RapierBall['tableImpactHistory'][number];
  }> = [];
  for (const ball of getBalls()) {
    const previous = recordingImpactCounts.get(ball) ?? 0;
    if (ball.tableImpacts > previous && ball.lastTableImpact) {
      const maxImpact = ball.recordingMaxImpacts ?? Number.POSITIVE_INFINITY;
      for (let impact = previous + 1; impact <= Math.min(ball.tableImpacts, maxImpact); impact += 1) {
        const event = ball.tableImpactHistory[impact - 1];
        if (!event) continue;
        pending.push({ ball, impact, event });
      }
    }
    recordingImpactCounts.set(ball, ball.tableImpacts);
  }
  // If both paths touch the table on the same simulation tick, put the path
  // named by the current chapter on top so the event card agrees with the
  // narration instead of being overwritten by iteration order.
  const focusColor = recordingFocusColor();
  pending.sort((left, right) => Number(left.ball.recordingColor === focusColor) - Number(right.ball.recordingColor === focusColor));
  for (const item of pending) {
    const ball = item.ball;
    if (!ball.lastTableImpact) continue;
    const ballLabel = recordingBallLabel(ball.recordingColor);
    // The force take explains both table contacts. The focus cue manager keeps
    // one contact window active at a time, so the first and second jump never
    // produce overlapping arrow sets.
    if (recordingEffects) {
      recordingEffects.addImpactCue(
        ball.lastTableImpact.x * 1000,
        ball.lastTableImpact.z * 1000,
        ball.recordingColor ?? 0xffffff,
        item.impact,
        item.event,
        ballLabel,
      );
    }
    if (ball.recordingColor === focusColor) {
      const nextFocusPoint = new THREE.Vector3(
        ball.lastTableImpact.x * 1000,
        TABLE_TOP_Y + 8,
        ball.lastTableImpact.z * 1000,
      );
      if (item.impact === 1 || recordingCameraFocusPoint === null) {
        // The detail camera starts on the measured first landing. The second
        // landing is promoted only after its pause so the contact explanation
        // remains locked to one point instead of panning on the impact frame.
        recordingCameraFocusPoint = nextFocusPoint.clone();
        if (item.impact === 1) {
          // Camera pre-focus uses the same recorded impact data as the ball;
          // it must not predict a second landing from a presentation-scaled
          // Rapier state.
          const nextImpact = ball.recordingReplayResult?.impacts[1];
          if (nextImpact) {
            recordingScheduledCameraFocusPoint = new THREE.Vector3(
              nextImpact.xMm,
              TABLE_TOP_Y + 8,
              nextImpact.zMm,
            );
          }
        }
      } else {
        recordingPendingCameraFocusPoint = nextFocusPoint.clone();
      }
      recordingFocusImpact = Math.max(recordingFocusImpact, item.impact);
      // Snap the presentation clock back to the exact recorded contact. The
      // next frames hold this physical sample while the RPM gauge highlights
      // it; the trajectory is never allowed to drift past the impact during
      // the editorial pause.
      const recordedImpact = ball.recordingReplayResult?.impacts[item.impact - 1];
      if (recordedImpact) recordingReplayPhysicalTimeSeconds = recordedImpact.timeMs / 1000;
      recordingImpactPauseRemaining = Math.max(recordingImpactPauseRemaining, recordingImpactPauseSeconds);
    }
  }
}

function updateRecordingChapter(): void {
  if (!recordingCamera) return;
  const chapter = document.getElementById('spin-recording-chapter');
  if (!chapter) return;
  const titleHoldSeconds = recordingCameraShot === 'overview' ? 5.0 : 3.6;
  // Title visibility is part of the shot, not part of the subtitle layer.
  // Keep it deterministic even when the capture asks the canvas to omit
  // captions and lets the editor burn in the returned SRT instead.
  document.getElementById('spin-recording-overlay')?.classList.toggle('title-faded', recordingCycleElapsed > titleHoldSeconds);
  if (!recordingCaptionsEnabled) {
    // The external capture can leave all editorial text to ChatCut. Hiding
    // the small chapter badge as well prevents a second, mismatched subtitle
    // layer under the editor's captions.
    if (chapter.style.display !== 'none') {
      chapter.textContent = '';
      chapter.style.display = 'none';
    }
    return;
  }
  if (chapter.style.display === 'none') chapter.style.display = '';
  if (recordingImpactPauseRemaining > 0) {
    chapter.textContent = recordingCameraShot === 'force'
      ? '接触停帧 · 先看接触点，再看一个力'
      : '接触停帧 · 先看落点和转速变化';
  } else if (recordingContactSlowPhase !== 'idle') {
    const phaseLabel = recordingContactSlowPhase === 'ramp-in'
      ? '慢慢降速'
      : recordingContactSlowPhase === 'ramp-out'
        ? '慢慢恢复'
        : '看清碰台瞬间';
    chapter.textContent = `接触慢放 · ${phaseLabel}`;
  } else if (recordingBetweenBouncePhase !== 'idle') {
    const phaseLabel = recordingBetweenBouncePhase === 'ramp-in'
      ? '慢慢减速'
      : recordingBetweenBouncePhase === 'ramp-out'
        ? '慢慢恢复'
        : '看清两跳之间的弧线';
    chapter.textContent = `第一跳→第二跳 · ${phaseLabel}`;
  } else {
    chapter.textContent = recordingReversalMode && recordingCamera.phase() === 'establish'
      ? '第三段 · 再看绿球'
      : recordingPhaseLabels[recordingCamera.phase()];
  }
}

function updateRecordingCameraFocus(): void {
  if (recordingMode !== 'spin-reversal') return;
  if (
    recordingCameraShot === 'contact' &&
    recordingFocusImpact === 1 &&
    recordingImpactPauseRemaining <= 0 &&
    recordingBetweenBouncePhase !== 'idle'
  ) {
    const focusColor = recordingFocusColor();
    const focusBall = getBalls().find(ball => ball.recordingColor === focusColor);
    if (focusBall) {
      const position = focusBall.body.translation();
      // Follow the outgoing ball in the same shot instead of cutting to the
      // predicted second landing. Keeping the target just below the ball
      // leaves the table and the first contact ring in the lower frame while
      // the coloured seam remains readable through the rise.
      recordingCameraFocusPoint = new THREE.Vector3(
        position.x * 1000,
        position.y * 1000 - 80,
        position.z * 1000,
      );
    }
  }
  // Keep the first-contact camera locked during the real contact pause. Once
  // that explanation window ends, ease toward the predicted second landing so
  // the next contact is already in frame before it happens.
  if (
    recordingScheduledCameraFocusPoint &&
    recordingFocusImpact === 1 &&
    recordingImpactPauseRemaining <= 0 &&
    (recordingCameraShot !== 'contact' || recordingCycleElapsed >= recordingFirstBounceFocusHoldSeconds)
  ) {
    recordingCameraFocusPoint = recordingScheduledCameraFocusPoint;
    recordingScheduledCameraFocusPoint = null;
  }
  // The actual second-contact measurement supersedes the prediction only after
  // its pause. This is a tiny correction, not a collision-frame camera cut.
  if (recordingPendingCameraFocusPoint && recordingFocusImpact >= 2 && recordingImpactPauseRemaining <= 0) {
    recordingCameraFocusPoint = recordingPendingCameraFocusPoint;
    recordingPendingCameraFocusPoint = null;
  }
}

function updateRecordingSpeedometer(): void {
  if (recordingMode !== 'spin-reversal') return;
  const frictionSticker = document.getElementById('spin-recording-friction-sticker');
  if (!frictionSticker) return;

  const ball = recordingReplayBallForClock();
  const result = ball?.recordingReplayResult ?? null;
  const sample = result
    ? sampleSpinTrajectory(result, recordingReplayPhysicalTimeSeconds * 1000)
    : null;
  const speedMps = recordingPreLaunchRemaining > 0 || !sample
    ? 0
    : Math.hypot(sample.linearVelocity.x, sample.linearVelocity.y, sample.linearVelocity.z);

  let directDistanceM = 0;
  let directSpeedMps = 0;
  if (result && ball?.recordingTargetMm) {
    const origin = result.points[0];
    const target = ball.recordingTargetMm;
    directDistanceM = Math.hypot(
      (target.x - origin.xMm) / 1000,
      (target.y - origin.yMm) / 1000,
      (target.z - origin.zMm) / 1000,
    );
    const targetPoint = result.points.reduce((closest, point) => {
      const closestDistance = Math.hypot(
        closest.xMm - target.x,
        closest.yMm - target.y,
        closest.zMm - target.z,
      );
      const pointDistance = Math.hypot(
        point.xMm - target.x,
        point.yMm - target.y,
        point.zMm - target.z,
      );
      return pointDistance < closestDistance ? point : closest;
    }, result.points[0]);
    const targetTimeSeconds = targetPoint.timeMs / 1000;
    directSpeedMps = targetTimeSeconds > 1e-6 ? directDistanceM / targetTimeSeconds : 0;
  }
  if (recordingPreLaunchRemaining > 0) directSpeedMps = 0;

  // During a contact pause the exact post-impact value is the source of truth.
  // Do not let an interpolated sample hide the discrete change made by the
  // table resolver at the collision instant.
  const activeImpact = recordingImpactPauseRemaining > 0 && result
    ? result.impacts[recordingFocusImpact - 1] ?? null
    : null;
  const topSpinRpm = activeImpact
    ? activeImpact.afterTopSpinRpm
    : sample && recordingPreLaunchRemaining <= 0
    ? topSpinRpmFromAngularZ(sample.angularVelocity.z)
    : 0;
  const adjustmentCountdownStartSeconds = 1.80;
  const adjustmentCountdownEndSeconds = 9.60;
  const focusProgress = recordingAdjustmentMode
    ? (recordingCycleElapsed - adjustmentCountdownStartSeconds) / (adjustmentCountdownEndSeconds - adjustmentCountdownStartSeconds)
    : -1;
  const comparisonInitialRpm = result?.impacts[0]?.beforeTopSpinRpm ?? -1425.6;
  recordingSpeedometer.update({
    directSpeedMps,
    directDistanceM,
    flightSpeedMps: speedMps,
    rpm: topSpinRpm,
    impact: activeImpact
      ? {
        bounceIndex: recordingFocusImpact,
        beforeRpm: activeImpact.beforeTopSpinRpm,
        afterRpm: activeImpact.afterTopSpinRpm,
        contactSpeedMps: Math.hypot(activeImpact.contactVx, activeImpact.contactVz),
      }
      : null,
    focus: focusProgress >= 0 && focusProgress <= 1
      ? {
        fromRpm: -2448,
        toRpm: comparisonInitialRpm,
        progress: smoothstep01(focusProgress),
        remainingSeconds: Math.max(0, adjustmentCountdownEndSeconds - recordingCycleElapsed),
      }
      : null,
  });
  if (activeImpact) {
    frictionSticker.innerHTML =
      `<span class="sticker-kicker">接触瞬间 · 第${recordingFocusImpact}次落台</span>` +
      '<strong>摩擦力</strong>' +
      '<span>台面对球的切向力</span>' +
      `<small>方向与接触点的相对滑动相反 · 接触滑动 ${Math.hypot(activeImpact.contactVx, activeImpact.contactVz).toFixed(2)} m/s<br>自转 ${Math.round(activeImpact.beforeTopSpinRpm)} → ${Math.round(activeImpact.afterTopSpinRpm)} RPM</small>`;
    frictionSticker.classList.add('visible');
  } else {
    frictionSticker.classList.remove('visible');
    frictionSticker.innerHTML = '';
  }
}

function updateRecordingCaption(): void {
  if (recordingMode !== 'spin-reversal') return;
  const caption = document.getElementById('spin-recording-caption');
  const textEl = document.getElementById('spin-recording-caption-text');
  if (!caption || !textEl) return;
  if (!recordingCaptionsEnabled) {
    caption.classList.remove('visible');
    return;
  }
  const cueTimes = recordingVoiceoverCueTimesSeconds as readonly number[];
  const [secondCue, thirdCue, fourthCue, fifthCue, sixthCue, seventhCue, eighthCue, ninthCue, tenthCue, eleventhCue, twelfthCue] = cueTimes;
  const text = recordingReversalMode
    ? recordingCycleElapsed < secondCue
      ? '再看绿球。'
      : recordingCycleElapsed < thirdCue
        ? '它发出去时仍然是下旋，球速和弧线尽量跟前面保持一致。'
          : recordingCycleElapsed < fourthCue
            ? '第一次落台以后，转速已经接近不转，但还没有明显向前滚转。'
          : recordingCycleElapsed < fifthCue
            ? '在这之后，球继续向前飞行。'
            : recordingCycleElapsed < sixthCue
              ? '此时它还没有变成上旋，球面的转动方向仍然保持着。'
              : recordingCycleElapsed < (seventhCue ?? Number.POSITIVE_INFINITY)
                ? '到了接球方的第二次落台，球和台面继续发生切向摩擦。'
                : recordingCycleElapsed < (eighthCue ?? Number.POSITIVE_INFINITY)
                  ? '球弹起来以后，已经变成了上旋。'
                  : recordingCycleElapsed < (ninthCue ?? Number.POSITIVE_INFINITY)
                    ? '所以，同一个球，发出时是下旋，到了接球方时，可能已经变成上旋。'
                    : recordingCycleElapsed < (tenthCue ?? Number.POSITIVE_INFINITY)
                      ? '但这不是所有下旋球都会这样。'
                      : recordingCycleElapsed < (eleventhCue ?? Number.POSITIVE_INFINITY)
                        ? '结果取决于入射速度、初始旋转、切向摩擦，以及球和台面的有效接触状态。'
                        : '空气阻力主要让旋转衰减，重力不会直接把下旋变成上旋。'
    : recordingAdjustmentMode
    ? recordingCycleElapsed < secondCue
      ? '做一点调整。'
      : recordingCycleElapsed < thirdCue
        ? '下面这个黄球，弧线和速度尽量跟刚才的红球保持一致，我们主要把下旋调小。'
        : recordingCycleElapsed < fourthCue
          ? '经过第一次落台、第二次落台时的摩擦，球自身的转速会逐渐接近零。'
          : recordingCycleElapsed < fifthCue
            ? '学过初中物理的球友应该都知道，每次落台时，球的切向运动和接触点的相对滑动都会被台面摩擦重新分配；'
            : recordingCycleElapsed < sixthCue
              ? '空气阻力还会让旋转继续衰减。'
              : '球的重量几乎不变，所以摩擦效果差多少，更多取决于球和台面的新旧、清洁程度以及有效接触状态。'
    : recordingCycleElapsed < secondCue
      ? '先看这个球。'
      : recordingCycleElapsed < thirdCue
        ? '发球时，球拍摩擦球的中下部，给它带来下旋。'
        : recordingCycleElapsed < fourthCue
          ? '第一次落台以后，球还是下旋。'
          : recordingCycleElapsed < fifthCue
            ? '接着看第二跳，也就是球落到对方台面上以后弹起的这一跳。'
            : recordingCycleElapsed < sixthCue
              ? '第二跳弹起以后，球仍是下旋，只不过下旋的转速比之前低一些。'
              : '相信看到这里，有些聪明的球友已经猜到这个视频标题的含义了。';
  textEl.textContent = text;
  caption.style.borderBottomColor = '#ffffff';
  caption.classList.add('visible');
}

function updateRecordingTransition(): void {
  const transition = document.getElementById('spin-recording-transition');
  if (!transition) return;
  const visible = (recordingAdjustmentMode || recordingReversalMode) && recordingCycleElapsed < 1.35;
  const kicker = transition.querySelector<HTMLElement>('.recording-transition-card span');
  const title = transition.querySelector<HTMLElement>('.recording-transition-card strong');
  const detail = transition.querySelector<HTMLElement>('.recording-transition-card small');
  if (recordingReversalMode) {
    if (kicker) kicker.textContent = '第三段 · 反转条件';
    if (title) title.textContent = '再看绿球';
    if (detail) detail.textContent = '同一套三维物理回放，只改变初始下旋';
  } else {
    if (kicker) kicker.textContent = '第二段 · 参数调整';
    if (title) title.textContent = '做一点调整';
    if (detail) detail.textContent = '弧线和速度尽量一致，只把初始下旋调小';
  }
  transition.classList.toggle('visible', visible);
}

setResetMachineOnClear(() => {
  // Only exit when a topic is already running — not during topic startup clearBalls.
  if (topicDemoApi.isDemoActive()) topicDemoApi.exitTopicDemo();
  else trackingDemoApi.stopTrackingDemo(false);
  machineUiApi.resetMachineVisualsForClear();
});

// Preset activation touches tracking/demo APIs — run only after they exist.
machineUiApi.renderPresetButtons();
machineUiApi.setActivePreset(machineUiApi.activePreset);

let frames = 0, ft = 0, fps = 0;
let pageHiddenAt: number | null = document.hidden ? lastT : null;
//#endregion

//#region 公开 API
//#endregion
//#region 业务逻辑
function resumeSimulationClock(now: number): void {
  if (pageHiddenAt === null) {
    lastT = now;
    return;
  }
  const pausedMs = Math.max(0, now - pageHiddenAt);
  pageHiddenAt = null;
  lastT = now;

  // All absolute deadlines must move forward by the hidden duration. Physics
  // and replay clocks are delta-based and therefore need no catch-up step.
  if (machineUiApi.machineRunning) machineUiApi.nextMachineShotAt += pausedMs;
  trackingDemoApi.advanceClocksBy(pausedMs);
}

document.addEventListener('visibilitychange', () => {
  const now = performance.now();
  if (document.hidden) {
    pageHiddenAt = now;
    lastT = now;
  } else {
    resumeSimulationClock(now);
  }
});

function animate(): void {
  requestAnimationFrame(animate);
  const now = performance.now();
  if (document.hidden) {
    // Browsers throttle requestAnimationFrame in background tabs. Advancing a
    // capped 100 ms on each throttled callback creates an unintended slow-
    // motion simulation, so hidden frames intentionally advance nothing.
    if (pageHiddenAt === null) pageHiddenAt = now;
    lastT = now;
    return;
  }
  const rawElapsedSeconds = Math.max(0, (now - lastT) / 1000);
  // A long browser/OS hitch must not be repaid by simulating 100 ms in one
  // paint. In a recording take a duplicate frame is less damaging than a
  // visible teleport across the table.
  const elapsedSeconds = recordingMode === 'spin-reversal'
    ? Math.min(rawElapsedSeconds, 1 / recordingCaptureFps)
    : Math.min(rawElapsedSeconds, 0.1);
  const elapsedMs = elapsedSeconds * 1000;
  lastT = now;

  if (machineUiApi.machineRunning && now >= machineUiApi.nextMachineShotAt) {
    machineUiApi.feedMachine();
    machineUiApi.nextMachineShotAt = now + 1000 / machineUiApi.readMachineSettings().cadence;
  }

  trackingDemoApi.feedContinuousTrackingBall(now);

  // Tracking slow motion never changes this physical time step. The ball
  // follows the same trajectory; only camera phase timing/interpolation uses
  // trackingSpeed.
  if (recordingMode === 'spin-reversal') recordingCycleElapsed += elapsedSeconds;
  const preLaunchActive = recordingPreLaunchRemaining > 0;
  if (recordingMode === 'spin-reversal') {
    // Recording mode replays the pre-integrated physical samples. It never
    // advances Rapier with a presentation-scaled dt and never rotates a held
    // body against wall-clock time.
    if (preLaunchActive) {
      recordingPreLaunchRemaining = Math.max(0, recordingPreLaunchRemaining - elapsedSeconds);
    }
    updateRecordingReplay(elapsedSeconds);
    recordingImpactPauseRemaining = Math.max(0, recordingImpactPauseRemaining - elapsedSeconds);
  } else {
    physicsStep(elapsedSeconds);
  }
  updateRecordingFocusVisuals();
  syncMeshes(recordingMode === 'spin-reversal' ? { interpolate: false } : undefined);
  updateRecordingImpactCues();
  recordingEffects?.update(elapsedSeconds);
  trackingDemoApi.updateTrackingDemo(now, elapsedSeconds);
  trackingReplayApi.updateReplay(elapsedSeconds);
  updateRecordingCameraFocus();
  recordingCamera?.update(elapsedSeconds);
  updateRecordingTransition();
  updateRecordingChapter();
  updateRecordingSpeedometer();
  updateRecordingCaption();

  for (const ball of getBalls()) {
    const meta = machineBallMeta.get(ball.body);
    if (meta?.isOpeningServe && ball.tableImpacts > meta.shownImpactCount && ball.lastTableImpact) {
      meta.shownImpactCount = ball.tableImpacts;
      if (ball.tableImpacts === 1) {
        machineUiApi.firstBounceMarker.position.set(ball.lastTableImpact.x * 1000, TABLE_TOP_Y + 3, ball.lastTableImpact.z * 1000);
      } else if (ball.tableImpacts === 2) {
        machineUiApi.targetMarker.position.set(ball.lastTableImpact.x * 1000, TABLE_TOP_Y + 2, ball.lastTableImpact.z * 1000);
      }
    }
    if (
      meta && !meta.countedLanding &&
      ball.lastTableImpact && ball.lastTableImpact.x > 1.37
    ) {
      meta.countedLanding = true;
      machineUiApi.incrementLandingCount();
    }
  }

  if (import.meta.env.DEV) {
    const firstBall = getBalls()[0];
    const counter = document.getElementById('bc')!;
    if (firstBall) {
      counter.dataset.telemetry = JSON.stringify({
        position: firstBall.body.translation(),
        linearVelocity: firstBall.body.linvel(),
        angularVelocity: firstBall.body.angvel(),
        tableImpacts: firstBall.tableImpacts,
        lastTableImpact: firstBall.lastTableImpact,
      });
      counter.dataset.allTelemetry = JSON.stringify(getBalls().map(ball => ({
        position: ball.body.translation(),
        linearVelocity: ball.body.linvel(),
        angularVelocity: ball.body.angvel(),
        tableImpacts: ball.tableImpacts,
        lastTableImpact: ball.lastTableImpact,
      })));
    } else {
      delete counter.dataset.telemetry;
      delete counter.dataset.allTelemetry;
    }
  }

  ft += elapsedMs;
  frames++;
  if (ft >= 500) {
    fps = Math.round(frames / (ft / 1000));
    frames = 0; ft = 0;
    document.getElementById('fps')!.textContent = String(fps);
  }
  trackingReplayApi.syncSpinBillboardPosition();
  if (!recordingCamera) controls.update();
  renderer.render(scene, camera);

  if (
    recordingMode === 'spin-reversal' &&
    recordingCycleElapsed >= recordingDemoRestartSeconds &&
    !recordingLaunchPending
  ) {
    void startRecordingSpinCycle();
  }
}

setInterval(() => {
  const all = getBalls();
  for (let i = all.length - 1; i >= 0; i--) {
    const position = all[i].body.translation();
    const outsideVenue =
      position.x < -5.7 || position.x > 8.45 ||
      position.z < -4.35 || position.z > 2.82 ||
      position.y < -0.25;
    if (outsideVenue) {
      scene.remove(all[i].mesh);
      machineBallMeta.delete(all[i].body);
      removeBall(all[i]);
    }
  }
  document.getElementById('bc')!.textContent = String(getBallCount());
}, 5000);

const sceneAssetsReady = loadSceneStls(scene);

Promise.all([initPhysics(), sceneAssetsReady]).then(() => {
  // The recording URL must wait for Rapier. Starting the topic one frame
  // earlier draws the planned paths but drops both physical balls because the
  // world is not ready yet.
  if (recordingMode === 'spin-reversal') {
    requestAnimationFrame(() => {
      void startRecordingSpinCycle();
    });
  }
  animate();
}).catch((error: unknown) => {
  console.error('[scene] startup failed', error);
});
//#endregion

//#region 方法/工具
window.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    dropBall();
  }
  if (e.key.toLowerCase() === 'f') machineUiApi.feedMachine();
  if (e.key.toLowerCase() === 'p') machineUiApi.setMachineRunning(!machineUiApi.machineRunning);
  const shortcutPreset = SHOT_PRESETS.find(preset => preset.shortcut === e.key);
  if (shortcutPreset) {
    machineUiApi.setActivePreset(shortcutPreset);
    machineUiApi.feedMachine(shortcutPreset);
  }
  if (e.key === 'r') {
    receiveStance.viewHeightMm = 1600;
    receiveStance.viewStance = 'mid';
    receiveStance.applyViewPreset();
  }
  if (e.key === 'x') clearBalls();
});

window.addEventListener('resize', () => {
  camera.aspect = c.clientWidth / c.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(c.clientWidth, c.clientHeight);
});

//#endregion
