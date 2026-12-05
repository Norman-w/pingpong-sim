import './recordingSpeedometer.css';

export interface RecordingSpeedometerImpact {
  bounceIndex: number;
  beforeRpm: number;
  afterRpm: number;
  contactSpeedMps: number;
}

export interface RecordingSpeedometerSnapshot {
  directSpeedMps: number;
  directDistanceM: number;
  flightSpeedMps: number;
  rpm: number;
  impact?: RecordingSpeedometerImpact | null;
  focus?: RecordingSpeedometerFocus | null;
}

export interface RecordingSpeedometerFocus {
  fromRpm: number;
  toRpm: number;
  progress: number;
  remainingSeconds?: number;
}

export interface RecordingSpeedometerOptions {
  maxSpeedMps: number;
  maxRpm: number;
}

export interface RecordingSpeedometerApi {
  element: HTMLElement;
  update(snapshot: RecordingSpeedometerSnapshot): void;
  reset(): void;
}

const SPEEDOMETER_MARKUP = `
  <div class="recording-speedometer-head"><span>三项运动读数</span><span class="recording-speedometer-live">PHYSICS</span></div>
  <div data-speedometer-focus class="recording-speedometer-focus">
    <span class="recording-speedometer-focus-kicker">初始下旋调整</span>
    <strong data-speedometer-focus-value>−2448</strong>
    <small data-speedometer-focus-sub>目标：第二跳接近不转</small>
  </div>
  <div class="recording-speedometer-grid">
    <div class="recording-speed-cell direct">
      <div class="recording-speed-cell-label">起点 → 目标<small>直线平均</small></div>
      <div class="recording-speed-gauge">
        <svg viewBox="0 0 160 92" role="img" aria-label="起点到理论目标点的直线平均速度">
          <path class="recording-speedometer-track" pathLength="100" d="M20 82 A60 60 0 0 1 140 82"></path>
          <path data-speedometer-direct-fill class="recording-speedometer-fill" pathLength="100" d="M20 82 A60 60 0 0 1 140 82"></path>
          <line data-speedometer-direct-needle class="recording-speedometer-needle" x1="80" y1="82" x2="80" y2="28"></line>
          <circle class="recording-speedometer-hub" cx="80" cy="82" r="4"></circle>
          <text class="recording-speedometer-scale" x="15" y="91">0</text><text class="recording-speedometer-scale" x="75" y="21">5</text><text class="recording-speedometer-scale" x="136" y="91">10</text>
        </svg>
      </div>
      <div class="recording-speed-reading"><strong data-speedometer-direct-value>0.0</strong><span>m/s</span></div>
      <div data-speedometer-direct-sub class="recording-speed-sub">0.00 m · 平均</div>
    </div>
    <div class="recording-speed-cell flight">
      <div class="recording-speed-cell-label">轨迹飞行<small>当前瞬时</small></div>
      <div class="recording-speed-gauge">
        <svg viewBox="0 0 160 92" role="img" aria-label="球在当前飞行轨迹上的瞬时速度">
          <path class="recording-speedometer-track" pathLength="100" d="M20 82 A60 60 0 0 1 140 82"></path>
          <path data-speedometer-flight-fill class="recording-speedometer-fill" pathLength="100" d="M20 82 A60 60 0 0 1 140 82"></path>
          <line data-speedometer-flight-needle class="recording-speedometer-needle" x1="80" y1="82" x2="80" y2="28"></line>
          <circle class="recording-speedometer-hub" cx="80" cy="82" r="4"></circle>
          <text class="recording-speedometer-scale" x="15" y="91">0</text><text class="recording-speedometer-scale" x="75" y="21">5</text><text class="recording-speedometer-scale" x="136" y="91">10</text>
        </svg>
      </div>
      <div class="recording-speed-reading"><strong data-speedometer-flight-value>0.0</strong><span>m/s</span></div>
      <div data-speedometer-flight-sub class="recording-speed-sub">0.0 km/h · 瞬时</div>
    </div>
    <div class="recording-speed-cell spin">
      <div class="recording-speed-cell-label">自转转速<small>符号对应方向</small></div>
      <div class="recording-spin-gauge">
        <div data-speedometer-spin-orbit class="recording-spin-orbit neutral"></div>
        <div class="recording-spin-rpm"><strong data-speedometer-rpm-value>0</strong><span>RPM</span></div>
      </div>
      <div data-speedometer-rpm-sense class="recording-speed-sub">接近不转 · 方向示意</div>
      <div data-speedometer-rpm-transition class="recording-rpm-transition">当前物理读数</div>
    </div>
  </div>
  <div class="recording-speedometer-note">直线项＝起点至理论目标点的平均值 · 飞行项＝当前物理瞬时值 · 转速项＝带符号仿真值</div>
`;

function formatSignedRpm(rpm: number): string {
  const rounded = Math.round(rpm);
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

function clampProgress(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function setGauge(fill: SVGPathElement, needle: SVGLineElement, value: number, max: number): void {
  const progress = clampProgress(max > 0 ? value / max : 0);
  fill.style.strokeDashoffset = String((1 - progress) * 100);
  needle.setAttribute('transform', `rotate(${progress * 180 - 90} 80 82)`);
}

export function initRecordingSpeedometer(
  parent: HTMLElement,
  options: RecordingSpeedometerOptions,
): RecordingSpeedometerApi {
  const element = document.createElement('section');
  element.id = 'spin-recording-speedometer';
  element.className = 'recording-speedometer';
  element.setAttribute('aria-live', 'polite');
  element.setAttribute('aria-label', '当前球速');
  element.innerHTML = SPEEDOMETER_MARKUP;
  parent.append(element);

  const directFill = element.querySelector<SVGPathElement>('[data-speedometer-direct-fill]');
  const directNeedle = element.querySelector<SVGLineElement>('[data-speedometer-direct-needle]');
  const directValue = element.querySelector<HTMLElement>('[data-speedometer-direct-value]');
  const directSub = element.querySelector<HTMLElement>('[data-speedometer-direct-sub]');
  const flightFill = element.querySelector<SVGPathElement>('[data-speedometer-flight-fill]');
  const flightNeedle = element.querySelector<SVGLineElement>('[data-speedometer-flight-needle]');
  const flightValue = element.querySelector<HTMLElement>('[data-speedometer-flight-value]');
  const flightSub = element.querySelector<HTMLElement>('[data-speedometer-flight-sub]');
  const rpmValue = element.querySelector<HTMLElement>('[data-speedometer-rpm-value]');
  const rpmSense = element.querySelector<HTMLElement>('[data-speedometer-rpm-sense]');
  const rpmTransition = element.querySelector<HTMLElement>('[data-speedometer-rpm-transition]');
  const spinOrbit = element.querySelector<HTMLElement>('[data-speedometer-spin-orbit]');
  const rpmCell = element.querySelector<HTMLElement>('.recording-speed-cell.spin');
  const focus = element.querySelector<HTMLElement>('[data-speedometer-focus]');
  const focusValue = element.querySelector<HTMLElement>('[data-speedometer-focus-value]');
  const focusSub = element.querySelector<HTMLElement>('[data-speedometer-focus-sub]');

  if (!directFill || !directNeedle || !directValue || !directSub || !flightFill || !flightNeedle ||
    !flightValue || !flightSub || !rpmValue || !rpmSense || !rpmTransition || !spinOrbit || !rpmCell ||
    !focus || !focusValue || !focusSub) {
    throw new Error('录屏速度表组件结构不完整');
  }

  const reset = (): void => {
    update({
      directSpeedMps: 0,
      directDistanceM: 0,
      flightSpeedMps: 0,
      rpm: 0,
      impact: null,
      focus: null,
    });
  };

  const update = (snapshot: RecordingSpeedometerSnapshot): void => {
    setGauge(directFill, directNeedle, snapshot.directSpeedMps, options.maxSpeedMps);
    directValue.textContent = snapshot.directSpeedMps.toFixed(1);
    directSub.textContent = `${snapshot.directDistanceM.toFixed(2)} m · 平均`;

    setGauge(flightFill, flightNeedle, snapshot.flightSpeedMps, options.maxSpeedMps);
    flightValue.textContent = snapshot.flightSpeedMps.toFixed(1);
    flightSub.textContent = `${(snapshot.flightSpeedMps * 3.6).toFixed(1)} km/h · 瞬时`;

    const impact = snapshot.impact ?? null;
    const focusSnapshot = snapshot.focus ?? null;
    element.classList.toggle('focus-zoom', Boolean(focusSnapshot));
    focus.classList.toggle('visible', Boolean(focusSnapshot));
    if (focusSnapshot) {
      const progress = clampProgress(focusSnapshot.progress);
      const focusRpm = focusSnapshot.fromRpm + (focusSnapshot.toRpm - focusSnapshot.fromRpm) * progress;
      focusValue.textContent = formatSignedRpm(focusRpm);
      const countdown = focusSnapshot.remainingSeconds === undefined
        ? ''
        : ` · ${focusSnapshot.remainingSeconds.toFixed(1)}s`;
      focusSub.textContent = `目标 ${formatSignedRpm(focusSnapshot.toRpm)} RPM · 第二跳接近不转${countdown}`;
    }
    const rpm = impact?.afterRpm ?? snapshot.rpm;
    const signedRpm = formatSignedRpm(rpm);
    const neutralSpin = Math.abs(rpm) <= 25;
    const spinProgress = clampProgress(Math.abs(rpm) / options.maxRpm);
    rpmValue.textContent = signedRpm;
    rpmSense.textContent = neutralSpin
      ? `接近不转${impact ? ' · 落台后' : ' · 方向示意'}`
      : `${rpm > 0 ? '上旋' : '下旋'}${impact ? ' · 落台后' : ' · 方向示意'}`;
    rpmCell.classList.toggle('impact-flash', Boolean(impact));
    rpmTransition.classList.toggle('impact', Boolean(impact));
    rpmTransition.textContent = impact
      ? `落台前 ${formatSignedRpm(impact.beforeRpm)}\n→ 落台后 ${formatSignedRpm(impact.afterRpm)} RPM`
      : '当前物理读数';
    spinOrbit.classList.toggle('reverse', rpm < -25);
    spinOrbit.classList.toggle('neutral', neutralSpin);
    spinOrbit.style.opacity = neutralSpin ? '0.38' : String(0.45 + spinProgress * 0.55);
    spinOrbit.style.animationDuration = `${Math.max(0.72, 2.4 - spinProgress * 1.45).toFixed(2)}s`;
  };

  return { element, update, reset };
}
