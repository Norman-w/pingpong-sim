export type RecordingBallColorId = 'red' | 'yellow' | 'blue';

export const RECORDING_BALL_COLORS: Record<RecordingBallColorId, number> = {
  red: 0xff5d73,
  yellow: 0xffdf32,
  blue: 0x54d6ff,
};

export function recordingBallColorFromQuery(
  params: URLSearchParams,
  fallback: RecordingBallColorId = 'yellow',
): RecordingBallColorId {
  const value = params.get('recordingBallColor');
  return value === 'red' || value === 'yellow' || value === 'blue' ? value : fallback;
}

export function recordingBallLabel(color: RecordingBallColorId): string {
  if (color === 'red') return '红球';
  if (color === 'blue') return '蓝球';
  return '黄球';
}
