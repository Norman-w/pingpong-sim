//#region 导入/依赖
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
//#endregion

//#region 常量/配置
// One deliberate move: establish the whole table, make a constant-speed push
// toward the contact area, then hold. The camera never orbits or reverses while
// the balls are in flight.
// The second contact is deliberately given a long, calm travel section in
// the recording take.  The camera therefore holds the useful 3D view instead
// of resetting while the source animation is still crossing the table.
// Long enough for the 42 s adjustment voice track to finish without a
// camera-cycle reset in the tail that is reserved for later visuals.
export const RECORDING_CAMERA_CYCLE_SECONDS = 48;
export type RecordingCameraShot = 'overview' | 'contact' | 'force';
export type RecordingCameraPhase = 'establish' | 'approach' | 'contact' | 'hold';
interface RecordingCameraKeyframe {
  time: number;
  position: readonly [number, number, number];
  target: readonly [number, number, number];
  fov: number;
}

const OVERVIEW_CAMERA_KEYFRAMES: readonly RecordingCameraKeyframe[] = [
  { time: 0, position: [4000, 1800, 1400], target: [1340, 650, -762.5], fov: 46 },
  { time: 0.45, position: [4000, 1800, 1400], target: [1340, 650, -762.5], fov: 46 },
  // Finish the one constant-speed push before the first contact slow window.
  // The camera then holds this readable 3D contact view while the ball is
  // slowed at the table instead of drifting through the collision.
  { time: 1.35, position: [2850, 1450, 800], target: [1700, 700, -762.5], fov: 46 },
  { time: 48, position: [2850, 1450, 800], target: [1700, 700, -762.5], fov: 46 },
];

// The opening contact take establishes the whole table first, then makes one
// slow, eased push toward the opponent-side second bounce. The base z values
// are shifted to the selected lane by anchorOffset below.
const CONTACT_CAMERA_KEYFRAMES: readonly RecordingCameraKeyframe[] = [
  // Wide establishing pose: the first landing, net crossing and both arcs
  // are visible before the camera commits to the second landing.
  { time: 0, position: [3200, 1800, 1450], target: [1340, 700, -581], fov: 46 },
  { time: 1.10, position: [3200, 1800, 1450], target: [1340, 700, -581], fov: 46 },
  // At the measured second contact (about 4.0 s into the source take), the
  // ball and blue contact ring are large while the net still identifies the
  // opponent's half. Standard lane resolves to roughly [1650,1200,700] →
  // [1700,820,-943] in world coordinates.
  { time: 3.60, position: [1650, 1200, 1062], target: [1700, 820, -581], fov: 34 },
  { time: 48, position: [1650, 1200, 1062], target: [1700, 820, -581], fov: 34 },
];

const FORCE_CAMERA_KEYFRAMES: readonly RecordingCameraKeyframe[] = [
  // The force explanation is a dedicated contact insert. It does not need
  // the full flight path; it needs the ball, ring and one arrow large enough
  // to read while the physical state is held at the measured impact.
  { time: 0, position: [1200, 900, 50], target: [742, 760, -775], fov: 30 },
  { time: 1.6, position: [1200, 900, 50], target: [742, 760, -775], fov: 30 },
  { time: 48, position: [1200, 900, 50], target: [742, 760, -775], fov: 30 },
];

function keyframesForShot(shot: RecordingCameraShot): readonly RecordingCameraKeyframe[] {
  if (shot === 'contact') return CONTACT_CAMERA_KEYFRAMES;
  if (shot === 'force') return FORCE_CAMERA_KEYFRAMES;
  return OVERVIEW_CAMERA_KEYFRAMES;
}

function focusAnchorForShot(shot: RecordingCameraShot): THREE.Vector3 | null {
  if (shot === 'contact') return new THREE.Vector3(725, 760, -775);
  if (shot === 'force') return new THREE.Vector3(725, 760, -775);
  return null;
}
//#endregion

//#region 模型/类型
export interface RecordingCameraApi {
  reset: () => void;
  update: (deltaSeconds: number) => void;
  phase: () => RecordingCameraPhase;
}

interface RecordingCameraDeps {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  shot?: RecordingCameraShot;
  /** Keep a long voiceover take from wrapping the camera back to frame one. */
  cycleSeconds?: number;
  focusAnchor?: THREE.Vector3;
  getFocusPoint?: () => THREE.Vector3 | null;
}
//#endregion

//#region 私有成员
const fromPositionScratch = new THREE.Vector3();
const toPositionScratch = new THREE.Vector3();
const fromTargetScratch = new THREE.Vector3();
const toTargetScratch = new THREE.Vector3();

function phaseForTime(time: number): RecordingCameraPhase {
  if (time < 0.45) return 'establish';
  if (time < 1.35) return 'approach';
  if (time < 15.5) return 'contact';
  return 'hold';
}
//#endregion

//#region 公开 API
/**
 * A deterministic, real Three.js camera move for external recording.
 * It cycles with the recording demo restart period so every take contains
 * an establishing shot, one readable push-in on the net/landing area, and a
 * steady hold. There is no orbit, zoom, or direction change during contact.
 */
export function initRecordingCamera(deps: RecordingCameraDeps): RecordingCameraApi {
  const shot = deps.shot ?? 'overview';
  const cycleSeconds = Math.max(RECORDING_CAMERA_CYCLE_SECONDS, deps.cycleSeconds ?? RECORDING_CAMERA_CYCLE_SECONDS);
  const keyframes = keyframesForShot(shot);
  const focusAnchor = deps.focusAnchor?.clone() ?? focusAnchorForShot(shot);
  // The base pose is written for the red/critical lane. Shift the entire
  // pose to the blue standard lane before playback so the first real impact
  // is already centered rather than causing a visible camera snap.
  const baseTarget = new THREE.Vector3(1350, 760, -775);
  // Keep the x framing centered on both landing points. Only the two launch
  // lanes differ in z, so the standard take gets a z-only offset.
  const anchorOffset = focusAnchor
    ? new THREE.Vector3(0, 0, focusAnchor.z - baseTarget.z)
    : new THREE.Vector3();
  let elapsedSeconds = 0;
  let appliedFov = Number.NaN;
  const smoothFocus = new THREE.Vector3();
  let hasSmoothFocus = false;

  const applyPose = (position: readonly number[], target: readonly number[], fov: number): void => {
    deps.camera.position.set(position[0], position[1], position[2]).add(anchorOffset);
    deps.controls.target.set(target[0], target[1], target[2]).add(anchorOffset);
    deps.camera.lookAt(deps.controls.target);
    deps.camera.fov = fov;
    deps.camera.updateProjectionMatrix();
    appliedFov = fov;
  };

  const reset = (): void => {
    elapsedSeconds = 0;
    hasSmoothFocus = false;
    const first = keyframes[0];
    applyPose(first.position, first.target, first.fov);
  };

  const update = (deltaSeconds: number): void => {
    elapsedSeconds = (elapsedSeconds + Math.max(0, deltaSeconds)) % cycleSeconds;
    const time = elapsedSeconds;
    let from = keyframes[0];
    let to = keyframes[1];
    for (let index = 1; index < keyframes.length; index += 1) {
      if (time <= keyframes[index].time) {
        from = keyframes[index - 1];
        to = keyframes[index];
        break;
      }
    }
    const span = Math.max(0.001, to.time - from.time);
    const progress = THREE.MathUtils.clamp((time - from.time) / span, 0, 1);
    const poseProgress = shot === 'contact'
      ? THREE.MathUtils.smoothstep(progress, 0, 1)
      : progress;
    fromPositionScratch.fromArray(from.position);
    toPositionScratch.fromArray(to.position);
    fromTargetScratch.fromArray(from.target);
    toTargetScratch.fromArray(to.target);
    deps.camera.position.lerpVectors(fromPositionScratch, toPositionScratch, poseProgress).add(anchorOffset);
    deps.controls.target.lerpVectors(fromTargetScratch, toTargetScratch, poseProgress).add(anchorOffset);
    deps.camera.lookAt(deps.controls.target);
    const fov = THREE.MathUtils.lerp(from.fov, to.fov, poseProgress);
    if (fov !== appliedFov) {
      deps.camera.fov = fov;
      deps.camera.updateProjectionMatrix();
      appliedFov = fov;
    }

    // Force/detail shots can translate the complete camera pose toward a
    // measured contact without an orbit, zoom or collision cut. The opening
    // contact shot intentionally skips this correction so the table halves
    // remain a stable reference while the ball crosses the net.
    const rawFocus = deps.getFocusPoint?.() ?? focusAnchor;
    // The opening contact shot is deliberately a stable proof shot. A live
    // focus translation makes the net/half-table identity drift exactly when
    // the viewer needs to see the second bounce; force/detail inserts may
    // still use the measured focus point.
    if (shot !== 'contact' && rawFocus && focusAnchor) {
      if (!hasSmoothFocus) {
        // The base pose already sits on the first measured landing. Do not
        // introduce a correction on the first event; later focus changes are
        // scheduled by the measured flight and eased by the same path.
        smoothFocus.copy(focusAnchor);
        hasSmoothFocus = true;
      }
      // The second contact changes the measured focus by about a metre. A
      // camera correction at 7× per second was visible as a cut on the
      // collision frame. Ease it over roughly a second so the pause frame
      // stays readable and the viewer can follow the outgoing arc.
      const focusFollowRate = 0.45;
      smoothFocus.lerp(rawFocus, THREE.MathUtils.clamp(deltaSeconds * focusFollowRate, 0, 1));
      const focusDelta = smoothFocus.clone().sub(focusAnchor);
      deps.camera.position.add(focusDelta);
      deps.controls.target.add(focusDelta);
      deps.camera.lookAt(deps.controls.target);
    }
  };

  deps.controls.enabled = false;
  reset();
  return { reset, update, phase: () => phaseForTime(elapsedSeconds) };
}
//#endregion
