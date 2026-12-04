//#region 导入/依赖
import * as THREE from 'three';
import { createIcons, MousePointer2, ArrowDown, X, Wrench, Bot, Eye, FlaskConical, BarChart3, Minus, Play } from 'lucide';
import { createSceneBootstrap } from './scene/sceneBootstrap';
import { initBallVisuals } from './scene/ballVisuals';
import { loadSceneStls } from './scene/stlLoader';
import { initWindowManager } from './ui/windowManager';
import { init as initPhysics, getBalls, removeBall, step as physicsStep, syncMeshes, getBallCount, type RapierBall } from './physics';
import { SHOT_PRESETS } from './serveMachine';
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
import { TABLE_CONTACT_Y } from './domain/tableImpact';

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

const recordingMode = new URLSearchParams(window.location.search).get('recording');
const requestedSpinMode = new URLSearchParams(window.location.search).get('mode');
const requestedRecordingFps = Number(new URLSearchParams(window.location.search).get('recordingFps'));
const requestedRecordingShot = new URLSearchParams(window.location.search).get('recordingShot');
const recordingCaptionsEnabled = new URLSearchParams(window.location.search).get('recordingCaptions') !== '0';
// The external capture target is 60 fps by default. A capped elapsed step
// keeps one long browser hitch from teleporting the ball across a whole
// capture interval; the browser can hold the previous canvas frame instead.
const recordingCaptureFps = Number.isFinite(requestedRecordingFps) && requestedRecordingFps >= 24 && requestedRecordingFps <= 60
  ? requestedRecordingFps
  : 60;
const recordingCameraShot: RecordingCameraShot = requestedRecordingShot === 'contact' || requestedRecordingShot === 'force'
  ? requestedRecordingShot
  : 'overview';
if (recordingMode === 'spin-reversal') document.body.dataset.recordingShot = recordingCameraShot;
// Keep the measured collision and make the contact readable in the recording.
// The resolver still receives the same physical velocities and applies the
// same impulses; these scales only stretch presentation time for the take.
// Keep the contact visibly slow without starving the fixed-step renderer.
// At 0.02x Rapier advances only one fixed step every several captured
// frames, which makes the ball appear to tick even though the camera is
// recording at 60 fps.  0.06x is still a clear slow-motion view while the
// interpolation window remains short enough to look continuous.
const recordingContactSlowScale = 0.06;
// Begin the presentation ramp shortly before the measured table crossing so
// the ball reaches the very slow part at contact instead of jumping into it.
// The short-serve launch starts close to the first landing. Keep the approach
// itself in slow presentation time so the viewer gets a real falling arc
// before the contact hold; the old 0.60 s pre-roll could enter the hold after
// only a handful of captured frames and read as a floating ball.
const recordingApproachScale = 0.32;
const recordingContactPreRollSeconds = 0.12;
const recordingContactRampInSeconds = 0.60;
const recordingContactHoldSeconds = 3.0;
const recordingContactRampOutSeconds = 1.40;
// A real contact frame is held for the force callout. This is presentation
// timing only; the resolver and its measured impulses are unchanged.
// Keep the named ball on the measured contact point for the whole force take.
// The source clip is trimmed to 7.8 s after its first contact; releasing the
// ball at 6.8 s made the last second show an empty table while the resultant
// arrow was still being explained.
const recordingImpactPauseSeconds = recordingCameraShot === 'force'
  ? 7.80
  : recordingCameraShot === 'contact'
    // Keep a short, readable contact marker, then let the first bounce happen
    // under the result caption. A multi-second freeze made the key question
    // unanswerable: the ball was visible, but it never appeared to rebound.
    ? 0.65
    : 1.20;
// Between the first and second table contacts, keep a separate eased travel
// phase. The collision model is unchanged; this only makes the measured arc
// readable instead of letting the post-bounce flight flash past.
const recordingBetweenBounceScale = 0.16;
const recordingBetweenBounceStartScale = 0.11;
const recordingBetweenBounceRampInSeconds = 1.10;
const recordingBetweenBounceRampOutSeconds = 1.80;
// Hold the first measured landing long enough to prove the first bounce, then
// hand the camera to the predicted opponent-side landing. Waiting 3.2 s kept
// the second contact at the edge of the frame; 1.8 s leaves a calm, visible
// travel section before the actual second impact.
const recordingFirstBounceFocusHoldSeconds = 1.80;
type RecordingContactSlowPhase = 'idle' | 'ramp-in' | 'hold' | 'ramp-out';
type RecordingBetweenBouncePhase = 'idle' | 'ramp-in' | 'hold' | 'ramp-out';
const recordingSpinMode = requestedSpinMode === 'standard' || requestedSpinMode === 'critical' || requestedSpinMode === 'reversal'
  ? requestedSpinMode
  : 'reversal';
const recordingSingleBall = recordingMode === 'spin-reversal'
  && new URLSearchParams(window.location.search).get('recordingBallMode') === 'single';
const RECORDING_SINGLE_BALL_COLOR = 0xffdf32;

function recordingFocusColor(): number {
  if (recordingSingleBall) return RECORDING_SINGLE_BALL_COLOR;
  return recordingSpinMode === 'standard' ? 0x54d6ff : 0xff5d73;
}

function recordingBallLabel(color?: number): string {
  if (recordingSingleBall && color === RECORDING_SINGLE_BALL_COLOR) return '黄白球';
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
    focusAnchor: recordingFocusAnchor,
    getFocusPoint: () => recordingCameraFocusPoint?.clone() ?? null,
  })
  : null;
// Contact and force takes both need a measured ring/rubbing mark. Only the
// force take shows vectors and the small explanatory card; the contact take
// stays visually clean so it reads as a physical close-up, not a dashboard.
const recordingEffects: RecordingEffectsApi | null = recordingMode === 'spin-reversal' && (recordingCameraShot === 'contact' || recordingCameraShot === 'force')
  ? initRecordingEffects({
    scene,
    tableTopY: TABLE_TOP_Y,
    focusBallLabel: recordingBallLabel(recordingFocusColor()),
    showArrows: recordingCameraShot === 'force',
    showCard: recordingCameraShot === 'force',
  })
  : null;
const recordingDemoRestartSeconds = RECORDING_CAMERA_CYCLE_SECONDS;
// Keep the ball visible after the second contact. Once the short outgoing arc
// has been shown, freeze the measured post-bounce pose for the rest of the
// take. Removing the mesh while subtitles and force cues are still explaining
// the result created a several-second empty tail in the previous capture.
const recordingPostSecondBounceSeconds = 1.10;
const recordingPostSecondBounceSettleSeconds = 0.85;
// Give the opening frame a real preparation beat.  The source take must show
// the ball at its launch point before the flight begins; otherwise the first
// visible frame reads like a crop from the middle of a rally.
const recordingPreLaunchHoldSeconds = 1.40;
let recordingCycleElapsed = 0;
let recordingLaunchPending = false;
let recordingPreLaunchRemaining = 0;
const recordingImpactCounts = new WeakMap<RapierBall, number>();
let recordingContactSlowPhase: RecordingContactSlowPhase = 'idle';
let recordingContactSlowPhaseElapsed = 0;
let recordingContactSlowStartedFromBetween = false;
let recordingImpactPauseRemaining = 0;
let recordingContactSlowTriggerCounts = new WeakMap<RapierBall, number>();
let recordingBetweenBouncePhase: RecordingBetweenBouncePhase = 'idle';
let recordingBetweenBouncePhaseElapsed = 0;
let recordingBetweenBouncePending = false;
let recordingCameraFocusPoint: THREE.Vector3 | null = null;
let recordingScheduledCameraFocusPoint: THREE.Vector3 | null = null;
let recordingPendingCameraFocusPoint: THREE.Vector3 | null = null;
let recordingFocusImpact = 0;

const recordingPhaseLabels: Record<RecordingCameraPhase, string> = {
  establish: recordingSingleBall ? '开场 · 先看一个球的起始状态' : '开场 · 先看两球的起始状态',
  approach: '推进 · 跟到球网和落点区域',
  contact: '接触 · 看清落台和旋转变化',
  hold: '停留 · 给数据和结论留出时间',
};

async function startRecordingSpinCycle(): Promise<void> {
  if (recordingLaunchPending) return;
  recordingLaunchPending = true;
  recordingCycleElapsed = 0;
  recordingPreLaunchRemaining = 0;
  recordingContactSlowPhase = 'idle';
  recordingContactSlowPhaseElapsed = 0;
  recordingContactSlowStartedFromBetween = false;
  recordingImpactPauseRemaining = 0;
  recordingContactSlowTriggerCounts = new WeakMap<RapierBall, number>();
  recordingBetweenBouncePhase = 'idle';
  recordingBetweenBouncePhaseElapsed = 0;
  recordingBetweenBouncePending = false;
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

function secondsToNextTableContact(ball: RapierBall): number | null {
  if (ball.tableImpacts >= 2 || ball.supportedByTable) return null;
  const position = ball.body.translation();
  const velocity = ball.body.linvel();
  if (velocity.y >= -0.05 || position.y <= TABLE_CONTACT_Y) return null;
  const heightAboveContact = position.y - TABLE_CONTACT_Y;
  const discriminant = velocity.y ** 2 + 2 * 9.81 * heightAboveContact;
  if (discriminant <= 0) return null;
  const seconds = (velocity.y + Math.sqrt(discriminant)) / 9.81;
  return seconds >= 0 ? seconds : null;
}

function secondsToProjectedNextContactAfterBounce(ball: RapierBall): number | null {
  const position = ball.body.translation();
  const velocity = ball.body.linvel();
  const heightAboveContact = position.y - TABLE_CONTACT_Y;
  const discriminant = velocity.y ** 2 + 2 * 9.81 * heightAboveContact;
  if (discriminant <= 0) return null;
  const root = Math.sqrt(discriminant);
  // The positive root of y(t)=h+v*t−g*t²/2 is the next descending crossing,
  // whether the ball is currently rising or falling. This helper is only for
  // a camera pre-focus prediction.
  const seconds = (velocity.y + root) / 9.81;
  return seconds >= 0 ? seconds : null;
}

function startContactSlowMotionIfNeeded(): void {
  if (recordingMode !== 'spin-reversal' || recordingContactSlowPhase !== 'idle') return;
  const focusColor = recordingFocusColor();
  const allBalls = getBalls();
  const focusBalls = allBalls.filter(ball => ball.recordingColor === focusColor);
  for (const ball of (focusBalls.length > 0 ? focusBalls : allBalls)) {
    const impactIndex = ball.tableImpacts;
    if (impactIndex >= 2 || recordingContactSlowTriggerCounts.get(ball) === impactIndex) continue;
    const secondsToImpact = secondsToNextTableContact(ball);
    if (secondsToImpact === null) continue;
    // secondsToNextTableContact is measured on the physical clock. During
    // the first→second-bounce travel the presentation clock is deliberately
    // slowed, so compare the projected wall-clock time after that scale is
    // applied. Without this conversion the second-contact slow ramp started
    // several seconds early and looked like a sudden speed change.
    const presentationScale = recordingBetweenBouncePhase === 'idle'
      ? 1
      : Math.max(recordingBetweenBouncePhysicsScale(), 0.01);
    // The contact ramp itself changes the scale, so use its average scale
    // rather than the current between-bounce scale. This makes the requested
    // 0.60 s visual pre-roll end at the measured contact instead of starting
    // a full second early when the ramp slows the remaining physics time.
    const rampAverageScale = (presentationScale + recordingContactSlowScale) / 2;
    const presentationSecondsToImpact = secondsToImpact / Math.max(rampAverageScale, 0.01);
    if (presentationSecondsToImpact > recordingContactPreRollSeconds) continue;
    recordingContactSlowStartedFromBetween = recordingBetweenBouncePhase !== 'idle' && impactIndex >= 1;
    if (recordingContactSlowStartedFromBetween) {
      recordingBetweenBouncePhase = 'ramp-out';
      recordingBetweenBouncePhaseElapsed = 0;
    }
    recordingContactSlowTriggerCounts.set(ball, impactIndex);
    recordingContactSlowPhase = 'ramp-in';
    recordingContactSlowPhaseElapsed = 0;
    return;
  }
}

function smoothstep01(progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * (3 - 2 * t);
}

function recordingContactPhysicsScale(): number {
  if (recordingContactSlowPhase === 'idle') {
    if (recordingFocusImpact === 0) return recordingApproachScale;
    return recordingBetweenBouncePhysicsScale();
  }
  if (recordingContactSlowPhase === 'hold') return recordingContactSlowScale;
  if (recordingContactSlowPhase === 'ramp-in') {
    const eased = smoothstep01(recordingContactSlowPhaseElapsed / recordingContactRampInSeconds);
    const startScale = recordingContactSlowStartedFromBetween ? recordingBetweenBounceScale : recordingApproachScale;
    return startScale + (recordingContactSlowScale - startScale) * eased;
  }
  const eased = smoothstep01(recordingContactSlowPhaseElapsed / recordingContactRampOutSeconds);
  return recordingContactSlowScale + (1 - recordingContactSlowScale) * eased;
}

function recordingBetweenBouncePhysicsScale(): number {
  if (recordingBetweenBouncePhase === 'idle') return 1;
  if (recordingBetweenBouncePhase === 'hold') return recordingBetweenBounceScale;
  if (recordingBetweenBouncePhase === 'ramp-in') {
    const eased = smoothstep01(recordingBetweenBouncePhaseElapsed / recordingBetweenBounceRampInSeconds);
    // Release the held contact from a small presentation speed. Starting
    // this ramp at 1× made the first frame after the pause shoot across the
    // table; starting at 0 made the ball look stuck. The small, eased start
    // keeps the outgoing arc visible without a speed jump.
    return recordingBetweenBounceStartScale + (recordingBetweenBounceScale - recordingBetweenBounceStartScale) * eased;
  }
  const eased = smoothstep01(recordingBetweenBouncePhaseElapsed / recordingBetweenBounceRampOutSeconds);
  return recordingBetweenBounceScale + (1 - recordingBetweenBounceScale) * eased;
}

function advanceRecordingContactSlowPhase(deltaSeconds: number): void {
  let remaining = Math.max(0, deltaSeconds);
  while (remaining > 0 && recordingContactSlowPhase !== 'idle') {
    const duration = recordingContactSlowPhase === 'ramp-in'
      ? recordingContactRampInSeconds
      : recordingContactSlowPhase === 'hold'
        ? recordingContactHoldSeconds
        : recordingContactRampOutSeconds;
    const untilBoundary = Math.max(0, duration - recordingContactSlowPhaseElapsed);
    if (remaining < untilBoundary) {
      recordingContactSlowPhaseElapsed += remaining;
      return;
    }
    remaining = Math.max(0, remaining - untilBoundary);
    if (recordingContactSlowPhase === 'ramp-in') recordingContactSlowPhase = 'hold';
    else if (recordingContactSlowPhase === 'hold') recordingContactSlowPhase = 'ramp-out';
    else recordingContactSlowPhase = 'idle';
    recordingContactSlowPhaseElapsed = 0;
  }
}

function startRecordingBetweenBounceIfNeeded(): void {
  if (!recordingBetweenBouncePending || recordingBetweenBouncePhase !== 'idle') return;
  if (recordingContactSlowPhase !== 'idle' || recordingImpactPauseRemaining > 0) return;
  recordingBetweenBouncePending = false;
  recordingBetweenBouncePhase = 'ramp-in';
  recordingBetweenBouncePhaseElapsed = 0;
}

function advanceRecordingBetweenBouncePhase(deltaSeconds: number): void {
  let remaining = Math.max(0, deltaSeconds);
  while (remaining > 0 && recordingBetweenBouncePhase !== 'idle') {
    const duration = recordingBetweenBouncePhase === 'ramp-in'
      ? recordingBetweenBounceRampInSeconds
      : recordingBetweenBouncePhase === 'hold'
        ? Number.POSITIVE_INFINITY
        : recordingBetweenBounceRampOutSeconds;
    if (!Number.isFinite(duration)) {
      recordingBetweenBouncePhaseElapsed += remaining;
      return;
    }
    const untilBoundary = Math.max(0, duration - recordingBetweenBouncePhaseElapsed);
    if (remaining < untilBoundary) {
      recordingBetweenBouncePhaseElapsed += remaining;
      return;
    }
    remaining = Math.max(0, remaining - untilBoundary);
    if (recordingBetweenBouncePhase === 'ramp-in') recordingBetweenBouncePhase = 'hold';
    else if (recordingBetweenBouncePhase === 'hold') recordingBetweenBouncePhase = 'ramp-out';
    else recordingBetweenBouncePhase = 'idle';
    recordingBetweenBouncePhaseElapsed = 0;
  }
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

function disposeRecordingBallMaterial(ball: RapierBall): void {
  if (Array.isArray(ball.mesh.material) || ball.mesh.material === ballMaterial) return;
  ball.mesh.material.dispose();
}

function advanceRecordingRotationDuringPause(deltaSeconds: number): void {
  if (deltaSeconds <= 0) return;
  for (const ball of getBalls()) {
    if (ball.recordingColor === undefined || ball.tableImpacts <= 0) continue;
    const angularVelocity = ball.body.angvel();
    const speed = Math.hypot(angularVelocity.x, angularVelocity.y, angularVelocity.z);
    if (speed <= 1e-6) continue;
    const current = ball.body.rotation();
    const orientation = new THREE.Quaternion(current.x, current.y, current.z, current.w);
    const step = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(angularVelocity.x, angularVelocity.y, angularVelocity.z).normalize(),
      speed * deltaSeconds,
    );
    // Rapier exposes angular velocity in world coordinates.  Premultiplying
    // advances the visual seam even while the presentation clock pauses the
    // translational physics at a table contact.
    orientation.premultiply(step).normalize();
    ball.body.setRotation({ x: orientation.x, y: orientation.y, z: orientation.z, w: orientation.w }, true);
  }
}

function retireCompletedRecordingBalls(deltaSeconds: number): void {
  if (recordingMode !== 'spin-reversal') return;
  for (const ball of [...getBalls()]) {
    if (ball.recordingMaxImpacts === undefined) continue;
    if (ball.tableImpacts < ball.recordingMaxImpacts) continue;
    if (ball.recordingHoldAt === undefined) {
      // Let the outgoing post-bounce arc read for a moment, then hold the
      // measured pose. The contact pause is scheduled by the impact cue on
      // the same frame, so it must be included before the outgoing arc. If it
      // is omitted, settling starts while the collider is still on the table:
      // velocity decays but the rendered position cannot advance.
      ball.recordingHoldAt = recordingCycleElapsed
        + recordingImpactPauseSeconds
        + recordingPostSecondBounceSeconds;
    }
    if (!ball.recordingSettling && !ball.recordingHeld && recordingCycleElapsed >= ball.recordingHoldAt) {
      // Do not snap the outgoing ball to a frozen pose. Remove gravity at the
      // end of the explanatory arc, then let its measured velocity decay over
      // a short ease-out. This keeps the result beat present without a
      // non-collision frame where velocity suddenly becomes exactly zero.
      ball.recordingSettling = true;
      ball.recordingSettleEndAt = recordingCycleElapsed + recordingPostSecondBounceSettleSeconds;
      ball.body.setGravityScale(0, true);
    }
    if (ball.recordingSettling && !ball.recordingHeld) {
      const velocity = ball.body.linvel();
      const decay = Math.exp(-Math.max(0, deltaSeconds) / 0.38);
      ball.body.setLinvel({
        x: velocity.x * decay,
        y: velocity.y * decay,
        z: velocity.z * decay,
      }, true);
      if (ball.recordingSettleEndAt !== undefined && recordingCycleElapsed >= ball.recordingSettleEndAt) {
        ball.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        const angularVelocity = ball.body.angvel();
        ball.recordingHoldAngularVelocity = {
          x: angularVelocity.x,
          y: angularVelocity.y,
          z: angularVelocity.z,
        };
        ball.recordingSettling = false;
        ball.recordingHeld = true;
      }
    } else if (ball.recordingHeld) {
      // Reassert the final pose while subtitles and the conclusion beat finish.
      ball.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      // Keep the real post-bounce spin visible while the explanatory hold is
      // on screen. Zeroing angular velocity here made the coloured seam stop
      // immediately after the second bounce, which falsely read as “no spin”.
      if (ball.recordingHoldAngularVelocity) {
        ball.body.setAngvel(ball.recordingHoldAngularVelocity, true);
      }
    }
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
          // Predict the next contact from the just-resolved physical state.
          // This is only a camera cue: Rapier remains the source of truth for
          // the actual second landing. Starting this move after the first
          // pause keeps the second landing in frame without a collision cut.
          const secondsToNextImpact = secondsToProjectedNextContactAfterBounce(ball);
          if (secondsToNextImpact !== null) {
            const position = ball.body.translation();
            const velocity = ball.body.linvel();
            recordingScheduledCameraFocusPoint = new THREE.Vector3(
              (position.x + velocity.x * secondsToNextImpact) * 1000,
              TABLE_TOP_Y + 8,
              (position.z + velocity.z * secondsToNextImpact) * 1000,
            );
          }
        }
      } else {
        recordingPendingCameraFocusPoint = nextFocusPoint.clone();
      }
      if (item.impact === 1) {
        recordingBetweenBouncePending = true;
        // The contact cue remains on screen for its force explanation. The
        // physical clock leaves the first-contact window immediately after
        // the held contact frame so the first→second-bounce arc gets its own
        // deliberately slow, eased travel phase.
        if (recordingContactSlowPhase !== 'idle') {
          recordingContactSlowPhase = 'idle';
          recordingContactSlowPhaseElapsed = 0;
        }
      }
      if (item.impact >= 2) {
        recordingBetweenBouncePending = false;
        if (recordingBetweenBouncePhase !== 'idle') {
          recordingBetweenBouncePhase = 'ramp-out';
          recordingBetweenBouncePhaseElapsed = 0;
        }
      }
      recordingFocusImpact = Math.max(recordingFocusImpact, item.impact);
      recordingImpactPauseRemaining = Math.max(recordingImpactPauseRemaining, recordingImpactPauseSeconds);
    }
  }
}

function updateRecordingChapter(): void {
  if (!recordingCamera) return;
  const chapter = document.getElementById('spin-recording-chapter');
  if (!chapter) return;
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
  const titleHoldSeconds = recordingCameraShot === 'overview' ? 5.0 : 3.6;
  document.getElementById('spin-recording-overlay')?.classList.toggle('title-faded', recordingCycleElapsed > titleHoldSeconds);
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
    chapter.textContent = recordingPhaseLabels[recordingCamera.phase()];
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

function updateRecordingCaption(): void {
  if (recordingMode !== 'spin-reversal') return;
  const caption = document.getElementById('spin-recording-caption');
  const textEl = document.getElementById('spin-recording-caption-text');
  if (!caption || !textEl) return;
  if (!recordingCaptionsEnabled) {
    caption.classList.remove('visible');
    return;
  }
  let text = '同一张球台，只改变出手时的下旋大小。';
  let accent = '#54d6ff';
  if (recordingPreLaunchRemaining > 0) {
    text = '准备发球：先看球从这里出手，再看它落台后的旋转。';
    accent = '#ffffff';
  } else if (recordingImpactPauseRemaining > 0) {
    text = recordingCameraShot === 'force'
      ? '先停在蹭台这一瞬间：接下来一次只看一个力。'
      : recordingSingleBall
        ? recordingFocusImpact >= 2
          ? '第二跳以后，这个球还是下旋，只是转得更慢。'
          : '第一跳：先看台面摩擦怎样削弱下旋。'
      : recordingFocusImpact >= 2
        ? recordingSpinMode === 'standard'
          ? '第二跳之后，蓝球的下旋还在，只是明显减弱。'
          : recordingSpinMode === 'critical'
            ? '第二跳之后，红球先经过“接近不转”。'
            : '第二跳之后，红球的转速越过零，方向变了。'
        : '第一跳：台面对球的摩擦，先把下旋削弱。';
    accent = recordingFocusImpact >= 2 && recordingSpinMode === 'reversal' ? '#ff5d73' : '#ffd166';
  } else if (recordingContactSlowPhase !== 'idle') {
    text = '慢下来，只为了看清球蹭到台面的那一下。';
    accent = '#ffd166';
  } else if (recordingBetweenBouncePhase !== 'idle') {
    text = '两跳之间球路可以慢；转向只在蹭台那一刻发生。';
    accent = '#9ceaff';
  } else if (recordingCycleElapsed < 1.5) {
    text = recordingCameraShot === 'force'
      ? '停在蹭台这一刻：先看摩擦，再看台面托力。'
      : recordingSingleBall
        ? '黄白球：先看它发出去，再看两次落台后的旋转。'
      : recordingSpinMode === 'standard'
        ? '蓝球：正常摩擦，落台后下旋变小，但不会自己翻面。'
        : recordingSpinMode === 'critical'
          ? '红球：摩擦接近临界，第二跳后会贴近不转。'
          : '红球：只把台面摩擦调高，看看第二跳会不会翻面。';
  }
  textEl.textContent = text;
  caption.style.borderBottomColor = accent;
  caption.classList.add('visible');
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
  if (!preLaunchActive) startContactSlowMotionIfNeeded();
  const impactPauseActive = recordingImpactPauseRemaining > 0;
  // Start the eased first→second-bounce travel before stepping physics on the
  // first frame after the contact hold. This avoids one accidental full-speed
  // frame that would make the outgoing arc jump.
  if (!impactPauseActive && !preLaunchActive) startRecordingBetweenBounceIfNeeded();
  const recordingScale = impactPauseActive || preLaunchActive ? 0 : recordingContactPhysicsScale();
  if (impactPauseActive) advanceRecordingRotationDuringPause(elapsedSeconds);
  physicsStep(elapsedSeconds * recordingScale, {
    smoothRecording: recordingMode === 'spin-reversal',
  });
  if (preLaunchActive) recordingPreLaunchRemaining = Math.max(0, recordingPreLaunchRemaining - elapsedSeconds);
  else if (impactPauseActive) recordingImpactPauseRemaining = Math.max(0, recordingImpactPauseRemaining - elapsedSeconds);
  else {
    advanceRecordingContactSlowPhase(elapsedSeconds);
    advanceRecordingBetweenBouncePhase(elapsedSeconds);
  }
  retireCompletedRecordingBalls(elapsedSeconds);
  updateRecordingFocusVisuals();
  syncMeshes();
  updateRecordingImpactCues();
  recordingEffects?.update(elapsedSeconds);
  trackingDemoApi.updateTrackingDemo(now, elapsedSeconds);
  trackingReplayApi.updateReplay(elapsedSeconds);
  updateRecordingCameraFocus();
  recordingCamera?.update(elapsedSeconds);
  updateRecordingChapter();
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
    getBalls().length === 0 &&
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
