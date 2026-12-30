import { horizontalFovDeg, LENS_MM, sensorDims, verticalFovDeg } from './stage-lens';
import { keyCamera, motionMarks, parseCameraPath } from './stage-motion';

/** The export is a local camera brief. Do not pass scene data through to the file. */
export function motionHandoff(shotNumber: number, input: unknown, aspect?: string) {
  if (!Number.isSafeInteger(shotNumber) || shotNumber < 1) return null;
  const path = parseCameraPath(input);
  if (!path) return null;
  const { durationMs, pauseMs, easing } = path;
  const { sW, sH } = sensorDims(aspect);
  const leg = (durationMs - pauseMs) / 2;
  const marks = motionMarks.map((mark, index) => {
    const camera = keyCamera(path[mark]);
    const yaw = camera.yawDeg * Math.PI / 180;
    const pitch = camera.pitchDeg * Math.PI / 180;
    const atMs = index === 0 ? 0 : index === 1 ? leg : durationMs;
    return {
      mark, atMs, untilMs: mark === 'hold' ? leg + pauseMs : atMs,
      ...camera, focalLengthMm: LENS_MM[camera.lens],
      horizontalFovDeg: horizontalFovDeg(camera.lens, aspect),
      verticalFovDeg: verticalFovDeg(camera.lens, aspect),
      forward: {
        x: Math.sin(yaw) * Math.cos(pitch),
        y: Math.sin(pitch),
        z: Math.cos(yaw) * Math.cos(pitch),
      },
    };
  });
  const moves = [0, 1].map(i => {
    const a = marks[i], b = marks[i+1];
    const dx = b.x - a.x, dy = b.heightM - a.heightM, dz = b.z - a.z;
    const yawDeltaDeg = ((b.yawDeg - a.yawDeg + 540) % 360) - 180;
    const delta = [dx, dy, dz, yawDeltaDeg, b.pitchDeg - a.pitchDeg];
    const direction = delta.map((n,k) => n === 0 ? '' :
      (n > 0 ? ['向右','升高','向前','右摇','上仰'] : ['向左','降低','向后','左摇','下俯'])[k]).filter(Boolean);
    if (b.lens !== a.lens) direction.push('到位切至' + (b.lens === 'anamorphic' ? '变形宽银幕' : b.focalLengthMm + ' mm'));
    return {fromMs:a.untilMs, toMs:b.atMs, dx, dy, dz, yawDeltaDeg, pitchDeltaDeg:delta[4],
      description: direction.join('、') || '固定机位'};
  });
  return {
    format: 'wind-comic-camera', version: 1, shotNumber,
    framing: { sensorWidthMm: sW, sensorHeightMm: sH },
    coordinates: '舞台坐标，单位米。+x 向右、+y 向上、+z 向前。偏航从 +z 向 +x 为正，俯仰向上为正，单位度。',
    timing: '绝对时间，单位毫秒。转向走短弧，焦段在到达关键帧时切换。smooth 使用 3t²−2t³。',
    durationMs, pauseMs, easing, marks, moves,
    delivery: {
      mode: 'reference-only',
      unmapped: ['三维轨迹', '关键帧时间', '偏航和俯仰', '焦段切换', '停顿', '缓动'],
      note: '此路径未直接发送给视频引擎。目标不支持相机控制时，可按下方说明手动分段构图，成片轨迹需人工核对。',
      brief: moves[0].description + '（' + leg + ' ms）' + (pauseMs ? '，停顿 ' + pauseMs + ' ms' : '') +
        '，' + moves[1].description + '（' + leg + ' ms），' + (easing === 'linear' ? '匀速' : '缓入缓出') + '。',
    },
  };
}
