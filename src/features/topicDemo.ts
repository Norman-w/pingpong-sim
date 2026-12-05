//#region 导入/依赖
import * as THREE from 'three';
import type { RapierBall } from '../physics';
import { clampWindowPosition, closeAllUiPopups } from '../ui/windowManager';
import {
  getPreset,
  sampleTrajectory,
  TABLE_IMPACT_PROFILES,
  type LaunchSolution,
  type PlayerLevel,
  type SpinReversalResult,
  type TableImpactProfile,
  type TargetLane,
} from '../serveMachine';
import { aerodynamicForces } from '../domain/aerodynamics';
import { BALL_MASS } from '../domain/tableImpact';
import type { ContactTechnique } from '../domain/contactRules';
import type { ReceiveStanceApi, ViewStance } from './receiveStance';
import type { MachineUiApi } from './machineUi';
import type { TrackingDemoApi } from './trackingDemo';
import type { TrackingReplayApi } from './trackingReplay';
import {
  buildSpinTrajectoryLines,
  createSpinReversalRun,
  spinMetricsHtml,
  spinRecordingMetricsHtml,
  spinOriginFromSolution,
  spinOverlayStatus,
  type SpinReversalMode,
  type SpinReversalRun,
} from './spinReversalDemo';
import {
  RECORDING_BALL_COLORS,
  recordingBallColorFromQuery,
} from './recordingPalette';
export type { SpinReversalMode } from './spinReversalDemo';

//#endregion

//#region 常量/配置
//#endregion
//#region 模型/类型
export type DemoId = 'topspin' | 'spin-reversal' | 'child-lob' | 'child-triangle' | 'low-stance';
export type DemoVariant = 'child-lob-adult' | 'child-triangle-adult' | 'stance-high';

interface DemoScenario {
  presetId: string;
  eyeHeightMm: number;
  stance: ViewStance;
  lane: TargetLane;
  technique: ContactTechnique;
  strength: number;
  playerLevel: PlayerLevel;
  receiverLevel: PlayerLevel;
}

export interface TopicDemoDeps {
  scene: THREE.Scene;
  TABLE_TOP_Y: number;
  BALL_RADIUS: number;
  spawnPhysicsBall: (
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color?: number,
    tableImpactProfile?: TableImpactProfile,
  ) => RapierBall | undefined;
  clearBalls: () => Promise<void>;
  machineUiApi: MachineUiApi;
  receiveStance: ReceiveStanceApi;
  trackingDemo: TrackingDemoApi;
  trackingReplay: TrackingReplayApi;
  syncWindowIndicators: () => void;
}

export interface TopicDemoApi {
  fireDemo: () => Promise<void>;
  updateDemo: () => void;
  clearDemoLines: () => void;
  startPresetTopicDemo: (id: Exclude<DemoId, 'topspin' | 'spin-reversal'>, variant?: DemoVariant) => Promise<void>;
  startSpinReversalDemo: (mode?: SpinReversalMode) => Promise<void>;
  setActiveDemoItem: (id: DemoId | null) => void;
  isDemoActive: () => boolean;
  setDemoActive: (value: boolean) => void;
  /** Leave topic mode: stop follow playlist and restore default replay-view checks. */
  exitTopicDemo: () => void;
}

export interface TopicDemoExitActions {
  stopTracking: (resetStatus: boolean) => void;
  clearPlaybackPlan: () => void;
  unlockTargetDepth: () => void;
  showMachine: () => void;
  syncIndicators: () => void;
}
//#endregion

//#region 私有成员
const DEMO_SCENARIOS: Record<Exclude<DemoId, 'topspin' | 'spin-reversal'>, DemoScenario> = {
  'child-lob': {
    presetId: 'lob', eyeHeightMm: 950, stance: 'far', lane: 'random',
    technique: 'smash', strength: 100, playerLevel: 'club', receiverLevel: 'beginner',
  },
  'child-triangle': {
    presetId: 'float-short', eyeHeightMm: 950, stance: 'near', lane: 'forehand',
    technique: 'drop-shot', strength: 100, playerLevel: 'club', receiverLevel: 'club',
  },
  'low-stance': {
    presetId: 'loop-fast', eyeHeightMm: 1350, stance: 'near', lane: 'middle',
    technique: 'block', strength: 92, playerLevel: 'advanced', receiverLevel: 'club',
  },
};

let deps!: TopicDemoDeps;

let strengthEl!: HTMLInputElement;
let laneEl!: HTMLInputElement;
let levelEl!: HTMLInputElement;
let randomizeEl!: HTMLInputElement;
let demoPowerEl!: HTMLInputElement;
let demoSpinEl!: HTMLInputElement;
let demoSideEl!: HTMLInputElement;
let spinReversalMode: SpinReversalMode = 'reversal';
let currentSpinRun: SpinReversalRun | null = null;
const demoLines: THREE.Line[] = [];
const demoTrailMeshes: THREE.Mesh[] = [];
let demoActive = false;

function setActiveDemoItem(id: DemoId | null): void {
  document.querySelectorAll<HTMLElement>('[data-demo-item]').forEach(item => {
    item.classList.toggle('active', item.dataset.demoItem === id);
  });
}

function expandDemoItem(item: HTMLElement, expanded: boolean): void {
  item.classList.toggle('collapsed', !expanded);
  const button = item.querySelector<HTMLButtonElement>('.demo-expand');
  button?.setAttribute('aria-expanded', String(expanded));
  if (button) button.setAttribute('aria-label', `${expanded ? '折叠' : '展开'}${item.querySelector('.demo-item-title')?.firstChild?.textContent?.trim() ?? '专题'}`);
  const windowEl = item.closest<HTMLElement>('.ui-window');
  if (windowEl) requestAnimationFrame(() => {
    const rect = windowEl.getBoundingClientRect();
    clampWindowPosition(windowEl, rect.left, rect.top);
  });
}

function demoSolutions(): [LaunchSolution, LaunchSolution] {
  const speed = Number(demoPowerEl.value) / 10;
  const spin = Number(demoSpinEl.value);
  const side = Number(demoSideEl.value);
  const elevation = THREE.MathUtils.degToRad(8);
  const vx = speed * Math.cos(elevation);
  const vy = speed * Math.sin(elevation);
  const rpmToRad = 2 * Math.PI / 60;
  const spun: LaunchSolution = {
    originMm: { x: -180, y: 1280, z: -762.5 },
    velocityMm: { x: vx * 1000, y: vy * 1000, z: 0 },
    angularVelocity: { x: side * .25 * rpmToRad, y: side * rpmToRad, z: -spin * rpmToRad },
    targetMm: { x: 2380, y: deps.TABLE_TOP_Y + deps.BALL_RADIUS, z: -762.5 },
    speedMps: speed,
    spinRpm: Math.hypot(spin, side, side * .25),
    netClearanceMm: 0,
  };
  const flat: LaunchSolution = { ...spun, angularVelocity: { x: 0, y: 0, z: 0 }, spinRpm: 0 };
  return [flat, spun];
}

function setSpinRecordingOverlay(visible: boolean, run: SpinReversalRun | null = currentSpinRun, cleanStage = false): void {
  const overlay = document.getElementById('spin-recording-overlay');
  const status = document.getElementById('spin-recording-status');
  overlay?.classList.toggle('visible', visible);
  document.body.classList.toggle('recording-mode', cleanStage);
  if (!status || !run) return;
  status.textContent = spinOverlayStatus(run);
}

function renderSpinReversal(mode: SpinReversalMode): void {
  spinReversalMode = mode;
  const params = new URLSearchParams(window.location.search);
  const recordingOpening = params.get('recording') === 'spin-reversal'
    && params.get('recordingBallMode') === 'single'
    && params.get('recordingChapter') === 'first';
  const run = createSpinReversalRun(mode, recordingOpening
    ? { standardTopSpinRpm: -3400 }
    : undefined);
  currentSpinRun = run;
  const metrics = document.getElementById('spin-reversal-metrics');
  const metricsHtml = spinMetricsHtml(run);
  if (metrics) metrics.innerHTML = metricsHtml;
  const recordingMetrics = document.getElementById('spin-recording-metric-card');
  if (recordingMetrics) {
    recordingMetrics.innerHTML = new URLSearchParams(window.location.search).get('recording') === 'spin-reversal'
      ? spinRecordingMetricsHtml(run)
      : metricsHtml;
  }
  setSpinRecordingOverlay(true, run);
  document.querySelectorAll<HTMLButtonElement>('[data-spin-profile]').forEach(button => {
    button.classList.toggle('active', button.dataset.spinProfile === mode);
    button.setAttribute('aria-pressed', String(button.dataset.spinProfile === mode));
  });
  clearDemoLines();
  if (!demoActive) return;
  const recording = params.get('recording') === 'spin-reversal';
  const recordingSingleBall = recording && params.get('recordingBallMode') === 'single';
  const recordingAdjustment = recordingSingleBall && (
    params.get('recordingChapter') === 'adjustment' || params.get('recordingChapter') === 'reversal'
  );
  const recordingBallColor = RECORDING_BALL_COLORS[recordingBallColorFromQuery(params)];
  // Keep the measured blue/red paths in the recording as a quiet spatial
  // guide. They are the same sampled trajectories used by the simulation;
  // the live coloured balls remain the focus, while the lines make the
  // first landing and the post-bounce arc impossible to lose at a cut.
  const trajectoryLines = buildSpinTrajectoryLines(
    run,
    recording,
    recordingSingleBall
      ? { track: recordingAdjustment ? 'comparison' : 'standard', color: recordingBallColor }
      : undefined,
  );
  if (recordingSingleBall) {
    // The opening section follows one physical ball. Do not leave the later
    // comparison trail on screen, otherwise a single-ball explanation still
    // looks like two experiments before the comparison chapter begins.
    trajectoryLines.splice(1, 1);
  }
  for (const line of trajectoryLines) {
    const material = line.material as THREE.LineBasicMaterial;
    if (recordingSingleBall) material.color.setHex(recordingBallColor);
    // Keep the measured path bright and above the table so the incoming arc,
    // net crossing and opponent-side rebound remain visible in the take.
    const focusColor = recordingSingleBall
      ? recordingBallColor
      : spinReversalMode === 'standard' ? 0x54d6ff : 0xff5d73;
    material.opacity = recording
      ? (material.color.getHex() === focusColor ? 0.90 : 0.42)
      : 0.92;
    material.depthTest = false;
    material.depthWrite = false;
    material.needsUpdate = true;
    line.renderOrder = 3;
    deps.scene.add(line);
    demoLines.push(line);

    if (recording) {
      // LineBasicMaterial is one device pixel wide on WebGL, so it fades at
      // phone-sized playback even when its opacity is high. A narrow tube
      // follows the same sampled analytical points and gives the path a
      // stable 3-D stroke without changing the simulated ball or trajectory.
      const points = (line.geometry as THREE.BufferGeometry).getAttribute('position');
      const curvePoints = Array.from({ length: points.count }, (_, index) =>
        new THREE.Vector3().fromBufferAttribute(points, index),
      );
      const trail = new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(curvePoints),
          Math.max(8, curvePoints.length - 1),
          5,
          6,
          false,
        ),
        new THREE.MeshBasicMaterial({
          color: material.color,
          transparent: true,
          opacity: material.color.getHex() === focusColor ? 0.46 : 0.18,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      trail.renderOrder = 2;
      deps.scene.add(trail);
      demoTrailMeshes.push(trail);
    }
  }
}
//#endregion

//#region 公开 API
export function initTopicDemo(topicDemoDeps: TopicDemoDeps): TopicDemoApi {
  deps = topicDemoDeps;

  strengthEl = document.getElementById('machine-strength') as HTMLInputElement;
  laneEl = document.getElementById('machine-lane') as HTMLInputElement;
  levelEl = document.getElementById('machine-level') as HTMLInputElement;
  randomizeEl = document.getElementById('machine-randomize') as HTMLInputElement;
  demoPowerEl = document.getElementById('demo-power') as HTMLInputElement;
  demoSpinEl = document.getElementById('demo-spin') as HTMLInputElement;
  demoSideEl = document.getElementById('demo-side') as HTMLInputElement;

  document.querySelectorAll<HTMLButtonElement>('.demo-expand').forEach(button => {
    button.addEventListener('click', () => {
      const item = button.closest<HTMLElement>('.demo-item');
      if (item) expandDemoItem(item, item.classList.contains('collapsed'));
    });
  });

  demoPowerEl.addEventListener('input', updateDemo);
  demoSpinEl.addEventListener('input', updateDemo);
  demoSideEl.addEventListener('input', updateDemo);
  document.getElementById('demo-preview')!.addEventListener('click', () => {
    demoActive = true;
    deps.machineUiApi.setMachineVisible(false);
    updateDemo();
    deps.syncWindowIndicators();
  });
  document.getElementById('demo-fire')!.addEventListener('click', () => void fireDemo());
  document.querySelectorAll<HTMLButtonElement>('[data-demo-start]').forEach(button => {
    button.addEventListener('click', () => {
      const id = button.dataset.demoStart as DemoId;
      if (id === 'topspin') void fireDemo();
      else if (id === 'spin-reversal') void startSpinReversalDemo();
      else void startPresetTopicDemo(id);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-spin-profile]').forEach(button => {
    button.addEventListener('click', () => {
      const mode = button.dataset.spinProfile as SpinReversalMode;
      renderSpinReversal(mode);
    });
  });
  document.getElementById('spin-reversal-preview')?.addEventListener('click', () => {
    demoActive = true;
    deps.machineUiApi.setMachineVisible(false);
    renderSpinReversal(spinReversalMode);
    deps.syncWindowIndicators();
  });
  document.getElementById('spin-reversal-fire')?.addEventListener('click', () => {
    void startSpinReversalDemo(spinReversalMode);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-demo-variant]').forEach(button => {
    button.addEventListener('click', () => {
      const variant = button.dataset.demoVariant as DemoVariant;
      const item = button.closest<HTMLElement>('[data-demo-item]');
      const id = item?.dataset.demoItem as Exclude<DemoId, 'topspin' | 'spin-reversal'> | undefined;
      if (id) void startPresetTopicDemo(id, variant);
    });
  });
  updateDemo();
  deps.syncWindowIndicators();

  // Opening machine / tracking panels leaves the topic playlist.
  for (const windowId of ['machine-window', 'tracking-window'] as const) {
    document.querySelector(`[data-window-toggle="${windowId}"]`)?.addEventListener('click', () => {
      if (demoActive) exitTopicDemo();
    });
  }
  // Using controls inside those panels also exits (capture before the control acts).
  for (const windowId of ['machine-window', 'tracking-window'] as const) {
    document.getElementById(windowId)?.addEventListener('click', event => {
      if (!demoActive) return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest('button, input, select, label, .preset-button')) return;
      // tracking-start owns exit so it does not immediately re-start follow.
      if (target.closest('#tracking-start')) return;
      exitTopicDemo();
    }, true);
  }

  return {
    fireDemo,
    updateDemo,
    clearDemoLines,
    startPresetTopicDemo,
    startSpinReversalDemo,
    setActiveDemoItem,
    isDemoActive: () => demoActive,
    setDemoActive: (value: boolean) => { demoActive = value; },
    exitTopicDemo,
  };
}

function exitTopicDemo(): void {
  // Must not run while starting a topic: clearBalls fires before demoActive=true
  // and would wipe the follow-only playlist that was just configured.
  if (!demoActive) return;
  demoActive = false;
  setActiveDemoItem(null);
  clearDemoLines();
  currentSpinRun = null;
  setSpinRecordingOverlay(false, null);
  performTopicDemoExit({
    stopTracking: deps.trackingDemo.stopTrackingDemo,
    clearPlaybackPlan: deps.trackingReplay.clearDemoPlaybackPlan,
    unlockTargetDepth: () => deps.machineUiApi.lockTargetDepthMm(null),
    showMachine: () => deps.machineUiApi.setMachineVisible(true),
    syncIndicators: deps.syncWindowIndicators,
  });
}

/** Testable boundary for every state restoration required when leaving a topic. */
export function performTopicDemoExit(actions: TopicDemoExitActions): void {
  actions.stopTracking(true);
  actions.clearPlaybackPlan();
  actions.unlockTargetDepth();
  actions.showMachine();
  actions.syncIndicators();
}

function clearDemoLines(): void {
  for (const line of demoLines) { deps.scene.remove(line); line.geometry.dispose(); }
  demoLines.length = 0;
  for (const trail of demoTrailMeshes) {
    deps.scene.remove(trail);
    trail.geometry.dispose();
    const materials = Array.isArray(trail.material) ? trail.material : [trail.material];
    for (const material of materials) material.dispose();
  }
  demoTrailMeshes.length = 0;
}

function updateDemo(): void {
  document.getElementById('demo-power-value')!.textContent = `${(Number(demoPowerEl.value) / 10).toFixed(1)} m/s`;
  document.getElementById('demo-spin-value')!.textContent = `${demoSpinEl.value} rpm`;
  document.getElementById('demo-side-value')!.textContent = `${Number(demoSideEl.value) > 0 ? '+' : ''}${demoSideEl.value} rpm`;
  const speed = Number(demoPowerEl.value) / 10;
  const omega = Number(demoSpinEl.value) * 2 * Math.PI / 60;
  const sideOmega = Number(demoSideEl.value) * 2 * Math.PI / 60;
  const aero = aerodynamicForces(
    { x: speed, y: 0, z: 0 },
    { x: sideOmega * 0.25, y: sideOmega, z: -omega },
  );
  const magnusAcceleration = aero.force.y / BALL_MASS;
  const dragAcceleration = aero.force.x / BALL_MASS;
  const coefficients = aero.coefficients;
  document.getElementById('demo-metrics')!.innerHTML =
    `来源 CFD：C<sub>D</sub>=${coefficients.dragCoefficient.toFixed(3)} · C<sub>M</sub>=${coefficients.magnusCoefficient.toFixed(3)} · c<sub>m</sub>=${coefficients.fluidTorqueCoefficient.toExponential(2)}<br>` +
    `Re=${coefficients.reynoldsNumber.toFixed(0)} · 马格努斯加速度 ${magnusAcceleration.toFixed(2)}m/s² · 阻力加速度 ${dragAcceleration.toFixed(2)}m/s²` +
    (coefficients.clampedToSourceDomain ? '<br>当前速度/旋转超出 CFD 表范围，已夹到来源边界' : '');
  clearDemoLines();
  if (!demoActive) return;
  const colors = [0xb8c0cc, 0xff5d73];
  demoSolutions().forEach((solution, i) => {
    const points = sampleTrajectory(solution).map(p => new THREE.Vector3(p.x, p.y, p.z + (i === 0 ? -45 : 45)));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: colors[i], transparent: true, opacity: .9 }));
    deps.scene.add(line); demoLines.push(line);
  });
}

async function startPresetTopicDemo(id: Exclude<DemoId, 'topspin' | 'spin-reversal'>, variant?: DemoVariant): Promise<void> {
  setSpinRecordingOverlay(false, null);
  const base = DEMO_SCENARIOS[id];
  const scenario: DemoScenario = { ...base };
  if (variant === 'child-lob-adult' || variant === 'child-triangle-adult') scenario.eyeHeightMm = 1600;
  if (variant === 'stance-high') scenario.eyeHeightMm = 1800;

  // Drop any previous topic first so clearBalls inside startTrackingDemo
  // cannot treat this launch as an "exit" and wipe the new playlist.
  if (demoActive) exitTopicDemo();
  closeAllUiPopups();
  deps.trackingDemo.stopTrackingDemo(false);
  deps.machineUiApi.setMachineRunning(false);
  strengthEl.value = String(scenario.strength);
  levelEl.value = scenario.playerLevel;
  deps.receiveStance.receiverLevel = scenario.receiverLevel;
  laneEl.value = scenario.lane;
  randomizeEl.checked = id === 'child-lob';
  deps.trackingDemo.setContinuousChecked(false);
  if (id === 'child-lob') {
    // Follow view only: 2× normal (1 live + 1× full-speed replay) + 2× slow.
    deps.machineUiApi.rollAndLockLobDemoTarget();
    deps.machineUiApi.setBallStyle('white-yellow-eight');
    deps.trackingReplay.configureFollowOnlyDemoPlayback({
      livePasses: 2,
      slowPasses: 2,
      slowSpeed: 0.2,
      continuous: true,
    });
  } else {
    deps.machineUiApi.lockTargetDepthMm(null);
    deps.trackingReplay.enableAutoReplayForDemo();
  }
  deps.machineUiApi.setActivePreset(getPreset(scenario.presetId), false);
  deps.receiveStance.contactTechnique = deps.receiveStance.preferTechniqueForPreset(deps.machineUiApi.activePreset);
  deps.receiveStance.updateTechniqueOptions();
  deps.machineUiApi.syncAllFlatChoices();
  deps.receiveStance.updateReceiverLevelDisplay();
  deps.machineUiApi.updateMachineDetails();
  deps.receiveStance.applyDemoObserverSetup(scenario);
  deps.receiveStance.updateContactGuide(false);

  await deps.trackingDemo.startTrackingDemo();
  // startTrackingDemo / attach paths may reopen panels — keep the stage clear.
  closeAllUiPopups();
  demoActive = true;
  setActiveDemoItem(id);
  deps.syncWindowIndicators();
}

async function startSpinReversalDemo(mode = spinReversalMode): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const recordingSpinDemo = params.get('recording') === 'spin-reversal';
  const recordingSingleBall = recordingSpinDemo && params.get('recordingBallMode') === 'single';
  const recordingAdjustment = recordingSingleBall && (
    params.get('recordingChapter') === 'adjustment' || params.get('recordingChapter') === 'reversal'
  );
  const recordingBallColor = RECORDING_BALL_COLORS[recordingBallColorFromQuery(params)];
  if (demoActive) exitTopicDemo();
  closeAllUiPopups();
  deps.trackingDemo.stopTrackingDemo(false);
  await deps.clearBalls();
  deps.machineUiApi.setMachineRunning(false);
  deps.machineUiApi.setActivePreset(getPreset('serve-back-short'), false);
  deps.receiveStance.contactTechnique = deps.receiveStance.preferTechniqueForPreset(deps.machineUiApi.activePreset);
  deps.receiveStance.updateTechniqueOptions();
  deps.receiveStance.applyDemoObserverSetup({ eyeHeightMm: 1600, stance: 'mid' });
  // Keep the actual STL table and the physical ball(s) visible in Chromium.
  // The top-down god view hides the single-sided imported table surface; the
  // referee view remains a real 3D shot and changes no physics.
  if (recordingSpinDemo) {
    deps.receiveStance.applyQuickView('endline');
    // The contact-guide marker belongs to interactive receive training. It is
    // an unrelated glowing object in a clean recording take, so hide all guide
    // geometry while leaving the measured table-impact cues enabled.
    deps.receiveStance.updateContactGuide(false);
  }
  deps.machineUiApi.setMachineVisible(false);
  demoActive = true;
  setActiveDemoItem('spin-reversal');
  renderSpinReversal(mode);

  const run = currentSpinRun;
  if (!run) return;
  const launches: Array<{ result: SpinReversalResult; profile: TableImpactProfile; zOffsetMm: number; color: number }> = recordingSingleBall
    ? [recordingAdjustment
      ? { result: recordingSpinDemo ? run.recordingComparison : run.comparison, profile: run.comparisonProfile, zOffsetMm: 180, color: recordingBallColor }
      : { result: recordingSpinDemo ? run.recordingStandard : run.standard, profile: TABLE_IMPACT_PROFILES.standard, zOffsetMm: -180, color: recordingBallColor }]
    : [
      { result: recordingSpinDemo ? run.recordingStandard : run.standard, profile: TABLE_IMPACT_PROFILES.standard, zOffsetMm: -180, color: 0x54d6ff },
      { result: recordingSpinDemo ? run.recordingComparison : run.comparison, profile: run.comparisonProfile, zOffsetMm: 180, color: 0xff5d73 },
    ];
  let trackedBall: RapierBall | undefined;
  for (const [index, launch] of launches.entries()) {
    const solution = recordingSingleBall && recordingAdjustment
      ? run.comparisonSolution
      : index === 0 ? run.standardSolution : run.comparisonSolution;
    const origin = spinOriginFromSolution(solution, launch.zOffsetMm);
    const ball = deps.spawnPhysicsBall(
      origin.x * 1000,
      origin.y * 1000,
      origin.z * 1000,
      origin.vx * 1000,
      origin.vy * 1000,
      origin.vz * 1000,
      launch.color,
      launch.profile,
    );
    if (!ball) continue;
    ball.body.setAngvel(solution.angularVelocity, true);
    if (recordingSpinDemo) {
      // The recording shot is about the first two table contacts. Keep the
      // pre-integrated physical trajectory on the ball so the renderer can
      // replay one measured source clock at any presentation speed. Rapier
      // remains the interactive physics engine; recording never re-runs it at
      // a slowed dt and then tries to compensate the visible spin.
      ball.recordingReplayResult = launch.result;
      ball.tableImpactHistory = launch.result.impacts;
      ball.recordingMaxImpacts = 2;
      const intendedTarget = solution.quality?.intendedTargetMm;
      ball.recordingTargetMm = intendedTarget
        ? {
          x: intendedTarget.x,
          y: solution.targetMm.y,
          z: intendedTarget.z + launch.zOffsetMm,
        }
        : {
          ...solution.targetMm,
          z: solution.targetMm.z + launch.zOffsetMm,
        };
      ball.recordingHoldAt = undefined;
      ball.recordingSettling = false;
      ball.recordingSettleEndAt = undefined;
      ball.recordingHeld = false;
      ball.recordingHoldAngularVelocity = undefined;
      ball.recordingColor = launch.color;
    }
    if (index === 1) trackedBall = ball;
  }
  // The external recording uses the live physical balls and the two planned
  // paths directly. Tracking would add a second replay mesh and wireframe
  // contact markers on top of the clean comparison shot.
  if (trackedBall && !recordingSpinDemo) deps.trackingDemo.attachBallToTracking(trackedBall);
  setSpinRecordingOverlay(true, run, true);
  closeAllUiPopups();
  deps.syncWindowIndicators();
}

async function fireDemo(): Promise<void> {
  // Use the current sliders as-is. Unmodified controls already hold the topic defaults.
  setSpinRecordingOverlay(false, null);
  closeAllUiPopups();
  await deps.clearBalls();
  deps.machineUiApi.setMachineRunning(false);
  deps.machineUiApi.setActivePreset(getPreset('loop-spin'), false);
  deps.receiveStance.contactTechnique = deps.receiveStance.preferTechniqueForPreset(deps.machineUiApi.activePreset);
  deps.receiveStance.updateTechniqueOptions();
  deps.receiveStance.applyDemoObserverSetup({
    eyeHeightMm: 1600,
    stance: 'mid',
  });
  demoActive = true;
  deps.machineUiApi.setMachineVisible(false);
  updateDemo();
  let trackedBall: RapierBall | null | undefined;
  demoSolutions().forEach((solution, i) => {
    const zOffset = i === 0 ? -45 : 45;
    const ball = deps.spawnPhysicsBall(solution.originMm.x, solution.originMm.y, solution.originMm.z + zOffset, solution.velocityMm.x, solution.velocityMm.y, solution.velocityMm.z, i === 0 ? 0xb8c0cc : 0xff5d73);
    ball?.body.setAngvel(solution.angularVelocity, true);
    // Follow the spun ball — the more realistic incoming path for the topic.
    if (i === 1) trackedBall = ball;
  });
  if (trackedBall) deps.trackingDemo.attachBallToTracking(trackedBall);
  closeAllUiPopups();
  setActiveDemoItem('topspin');
  deps.syncWindowIndicators();
}
//#endregion

//#region 业务逻辑
//#endregion

//#region 方法/工具
//#endregion
