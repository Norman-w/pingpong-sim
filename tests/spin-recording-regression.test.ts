import { impactArrowDirections } from '../src/features/recordingEffects';
import type { TableImpactEvent } from '../src/domain/tableImpact';
import { createSpinReversalRun, recordingEditorialEndMs } from '../src/features/spinReversalDemo';
import { sampleSpinTrajectory } from '../src/domain/spinReversal';
import { TABLE_CONTACT_Y } from '../src/domain/tableImpact';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * Keep the visual force callout tied to the same sign convention as the
 * table-impact resolver. This pure check needs no renderer or recording
 * window, so it can run in the normal regression command.
 */
export async function runSpinRecordingRegressionSuite(): Promise<void> {
  const event: TableImpactEvent = {
    impactSpeed: 2,
    restitution: 0.94,
    normalImpulse: 0.01,
    tangentialImpulse: 0.005,
    contactVx: 2,
    contactVz: -1,
    frictionLimited: true,
    beforeTopSpinRpm: -1000,
    afterTopSpinRpm: -500,
    beforeSense: 'backspin',
    afterSense: 'backspin',
    spinReversed: false,
  };

  const directions = impactArrowDirections(event);
  assert(directions.slip.x > 0 && directions.slip.z < 0,
    '绿箭头必须沿接触点相对台面的滑动方向');
  assert(directions.friction.x < 0 && directions.friction.z > 0,
    '橙箭头必须与滑动方向相反，表示台面对球的摩擦');
  assert(directions.normal.x === 0 && directions.normal.y === 1 && directions.normal.z === 0,
    '黄箭头必须沿台面法向向上');
  assert(directions.resultant.x < 0 && directions.resultant.y > 0 && directions.resultant.z > 0,
    '紫箭头必须是橙色切向摩擦与黄色法向冲量的合成方向');

  console.log('✓ 录屏受力箭头方向与碰撞符号一致');

  const replay = createSpinReversalRun('reversal').comparison;
  const secondImpact = replay.impacts[1];
  assert(secondImpact, '过零演示必须包含第二次落台');
  assert(replay.points.every(point => point.rotation && point.angularVelocity && point.linearVelocity),
    '物理轨迹每个采样点都必须同时保存姿态、角速度和线速度');
  const exactPoint = replay.points.find(point => point.timeMs === secondImpact.timeMs);
  const exactSample = sampleSpinTrajectory(replay, secondImpact.timeMs);
  assert(exactPoint, '第二跳必须对应一条物理采样记录');
  assert(Math.abs(exactSample.angularVelocity.z - exactPoint.angularVelocity.z) < 1e-9,
    '回放采样不得改写物理角速度');
  assert(Math.abs(exactSample.rotation.w - exactPoint.rotation.w) < 1e-9,
    '回放采样不得改写物理姿态');
  assert(exactSample.angularVelocity.z < 0,
    '过零条件第二跳后的真实角速度方向必须对应上旋');

  const quaternionAngle = (a: typeof exactSample.rotation, b: typeof exactSample.rotation): number => {
    const dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
    return 2 * Math.acos(Math.min(1, dot));
  };
  const slowStepAngle = quaternionAngle(
    sampleSpinTrajectory(replay, replay.points[10].timeMs).rotation,
    sampleSpinTrajectory(replay, replay.points[11].timeMs).rotation,
  );
  const largerStepAngle = quaternionAngle(
    sampleSpinTrajectory(replay, replay.points[10].timeMs).rotation,
    sampleSpinTrajectory(replay, replay.points[20].timeMs).rotation,
  );
  assert(slowStepAngle < largerStepAngle,
    '慢放只能按更小的物理时间间隔取样，不能让球按墙钟时间额外加速旋转');
  console.log('✓ 录屏回放使用唯一物理轨迹，慢放不会加速旋转');

  // The ball surface is the physical orientation marker in the recording.
  // At one fixed replay cadence, a higher-RPM source must therefore turn by
  // a proportionally larger quaternion angle than a lower-RPM source. This
  // guards against the old failure mode where the gauge changed but the
  // coloured ball was visually rotated at one unrelated wall-clock rate.
  const standardSource = createSpinReversalRun('standard').recordingStandard;
  const lowerSpinSource = createSpinReversalRun('reversal').recordingComparison;
  // The recording moves through the physical source at a deliberately slow
  // uniform scale. Use that same physical step here; comparing a full 60 Hz
  // physical step would cross more than half a turn for the high-RPM source
  // and the shortest-quaternion metric would alias the result.
  const replayStepMs = (1000 / 60) * 0.03;
  const sampleAtMs = 120;
  const standardStart = sampleSpinTrajectory(standardSource, sampleAtMs);
  const standardEnd = sampleSpinTrajectory(standardSource, sampleAtMs + replayStepMs);
  const lowerSpinStart = sampleSpinTrajectory(lowerSpinSource, sampleAtMs);
  const lowerSpinEnd = sampleSpinTrajectory(lowerSpinSource, sampleAtMs + replayStepMs);
  const angularSpeed = (sample: typeof standardStart): number => Math.hypot(
    sample.angularVelocity.x,
    sample.angularVelocity.y,
    sample.angularVelocity.z,
  );
  const standardOmega = angularSpeed(standardStart);
  const lowerSpinOmega = angularSpeed(lowerSpinStart);
  const standardVisibleAngle = quaternionAngle(standardStart.rotation, standardEnd.rotation);
  const lowerSpinVisibleAngle = quaternionAngle(lowerSpinStart.rotation, lowerSpinEnd.rotation);
  assert(standardOmega > lowerSpinOmega * 1.25,
    '对照源必须确实拥有更高的物理角速度');
  assert(standardVisibleAngle > lowerSpinVisibleAngle * 1.25,
    '同一回放倍率下，高转速球面的可见转角必须更大');
  const visibleToPhysicalRatio = (standardVisibleAngle / lowerSpinVisibleAngle) /
    (standardOmega / lowerSpinOmega);
  assert(visibleToPhysicalRatio > 0.92 && visibleToPhysicalRatio < 1.08,
    '球面可见转角必须与物理角速度保持比例，不能由墙钟动画另行补偿');
  console.log('✓ 球面可见转角与物理角速度按比例回放');

  const extended = createSpinReversalRun('standard').recordingStandard;
  assert(extended.impacts.length >= 3, '录屏延长段必须继续完成第三次真实落台');
  const editorialEndMs = recordingEditorialEndMs(extended);
  assert(editorialEndMs < extended.impacts[2].timeMs,
    '第一部分的录屏轨迹必须在第三次落台前结束');
  const editorialEndPoint = sampleSpinTrajectory(extended, editorialEndMs);
  assert(editorialEndPoint.yMm > TABLE_CONTACT_Y * 1000,
    '第一部分结束点必须仍在第三次落台上方');
  assert(extended.points.every(point => {
    const onTable = point.xMm >= 20 && point.xMm <= 2720 && point.zMm >= -1505 && point.zMm <= -20;
    return !onTable || point.yMm >= TABLE_CONTACT_Y * 1000 - 1e-6;
  }), '延长弧线不得穿过台面');
  console.log('✓ 录屏延长弧线在第三跳处继续遵守台面碰撞');
}
