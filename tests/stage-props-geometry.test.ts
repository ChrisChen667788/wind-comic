/**
 * v13.35 —— 道具 / 场景模型的空间关系。四处要说同一件事:3D 视口、提示词、体检、布局草图。
 *
 * 参照物一律是 three.js 真正的相机与真正的旋转,不拿被测公式自己比自己。
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { modelYawRad } from '@/components/project/stage3d-model';
import { cameraEuler } from '@/components/project/stage3d-viewport';
import { cameraFrame, sensorDims, verticalFovDeg } from '@/lib/stage-lens';
import {
  fitToSize, insidePoly, placementOf, projectProps, propFootprint, propSizeM, standInPlacement, validateStageProps, type StageProp,
} from '@/lib/stage-props';
import { auditStaging, describeStaging, projectScene, stageDirectiveForShot, validateStagePayload, POSE_PRESETS, type StageScene } from '@/lib/stage-blocking';
import { boxMesh, RasterBuffer, rasterizeMesh, rasterizeStage } from '@/lib/stage-raster';

const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const between = (r: () => number, a: number, b: number) => a + (b - a) * r();

function threeCamera(scene: StageScene): THREE.PerspectiveCamera {
  const c = scene.camera, { sW, sH } = sensorDims(scene.aspect);
  const cam = new THREE.PerspectiveCamera(verticalFovDeg(c.lens, scene.aspect), sW / sH, 0.01, 1000);
  cam.position.set(c.x, c.heightM ?? 1.6, -c.z);
  cam.rotation.set(...cameraEuler(c));   // 3D 视口里那台相机用的就是它
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return cam;
}

const prop = (over: Partial<StageProp> = {}): StageProp => ({
  id: 'm0', modelId: 'builtin:table', url: '/stage-models/table.glb', name: '方桌', en: 'table', category: 'prop',
  size: { w: 1.2, h: 0.75, d: 0.8 }, x: 0, z: 5, yawDeg: 180, ...over,
});
const scene = (over: Partial<StageScene> = {}): StageScene => ({ camera: { x: 0, z: 0, yawDeg: 0, lens: '35', heightM: 1.6 }, actors: [], aspect: '16:9', ...over });

/** 3D 视口里一件模型的世界变换(与 StageModelObject 的 group 同一组参数) */
function worldMatrix(p: StageProp): THREE.Matrix4 {
  const at = placementOf(p);
  return new THREE.Matrix4().compose(new THREE.Vector3(at.x, at.yM ?? 0, -at.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, modelYawRad(at), 0)), new THREE.Vector3(1, 1, 1));
}

describe('同一台相机', () => {
  it('cameraFrame 与 three.PerspectiveCamera 逐点一致(随机 400 个机位 × 点)', () => {
    const r = rng(7);
    let n = 0;
    while (n < 400) {
      const s = scene({
        aspect: ['16:9', '9:16', '1:1', '2.35:1', undefined][Math.floor(r() * 5)],
        camera: { x: between(r, -4, 4), z: between(r, -3, 3), yawDeg: between(r, -180, 180), heightM: between(r, 0.3, 4), pitchDeg: between(r, -70, 50), lens: (['18', '35', '85'] as const)[Math.floor(r() * 3)] },
      });
      const [x, y, z] = [between(r, -10, 10), between(r, 0, 5), between(r, -10, 10)];
      const f = cameraFrame(s.camera, s.aspect), p = f.toCam(x, y, z);
      if (p.f < 0.2) continue;
      n++;
      const v = new THREE.Vector3(x, y, -z).project(threeCamera(s));
      expect(p.r / (p.f * f.tanHalfH)).toBeCloseTo(v.x, 4);
      expect(p.u / (p.f * f.tanHalfV)).toBeCloseTo(v.y, 4);
    }
  });

  it('与人物用的 projectScene 一致:同一个点,两边算出同一个画面位置', () => {
    const r = rng(11);
    for (let i = 0; i < 100; i++) {
      const s = scene({ camera: { x: between(r, -1, 1), z: 0, yawDeg: between(r, -15, 15), heightM: between(r, 1, 2), pitchDeg: between(r, -10, 10), lens: '35' }, actors: [{ id: 'a', x: between(r, -1, 1), z: between(r, 3, 8) }] });
      const [p] = projectScene(s), a = s.actors[0], f = cameraFrame(s.camera, s.aspect);
      const mid = f.toCam(a.x, 0.85, a.z), top = f.toCam(a.x, 1.7, a.z);
      expect(mid.r / (mid.f * f.tanHalfH)).toBeCloseTo(p.screenX, 3);
      expect(top.u / (top.f * f.tanHalfV)).toBeCloseTo(p.screenTop, 3);
    }
  });
});

describe('模型的朝向与大小:3D 视口 = 俯视图 = 草图', () => {
  it('glTF 正面(+Z)转到舞台朝向:0° 朝远处、90° 朝右、180° 朝机位;正面修正叠加', () => {
    const front = (yawDeg: number, yawOffsetDeg?: number) => {
      const v = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, modelYawRad({ yawDeg, ref: { size: { w: 1, h: 1, d: 1 }, yawOffsetDeg } }), 0));
      return [Math.round(v.x * 1e6) / 1e6 + 0, Math.round(-v.z * 1e6) / 1e6 + 0];   // 舞台 (x, z)
    };
    expect(front(0)).toEqual([0, 1]);
    expect(front(90)).toEqual([1, 0]);
    expect(front(180)).toEqual([0, -1]);
    expect(front(0, 90)).toEqual([1, 0]);
  });

  it('俯视图占地的四个角 = 3D 里底面的四个角(含旋转、缩放、正面修正)', () => {
    const r = rng(3);
    for (let i = 0; i < 60; i++) {
      const p = prop({ x: between(r, -4, 4), z: between(r, 2, 9), yawDeg: between(r, 0, 360), scale: between(r, 0.3, 3), yawOffsetDeg: ([0, 90, 180, 270] as const)[i % 4] });
      const s = propSizeM(p), m = worldMatrix(p);
      const want = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => new THREE.Vector3((a * s.w) / 2, 0, (b * s.d) / 2).applyMatrix4(m)).map((v) => [v.x, -v.z]);
      for (const [x, z] of propFootprint(p)) {
        expect(Math.min(...want.map(([a, b]) => Math.hypot(a - x, b - z)))).toBeLessThan(1e-6);
      }
    }
  });

  it('fitToSize:任意原点、任意单位的模型,都落地、居中、最长边对齐', () => {
    for (const [min, max, size] of [
      [[-50, 10, -20], [70, 85, 60], { w: 1.2, h: 0.75, d: 0.8 }],
      [[0, 0, 0], [0.2, 1, 0.1], { w: 0.36, h: 1.8, d: 0.18 }],
      [[-1, -0.001, -2], [1, 0, 2], { w: 2, h: 0, d: 4 }],
    ] as const) {
      const f = fitToSize(min, max, size);
      const at = (p: readonly number[]) => p.map((v, i) => (v - f.origin[i]) * f.scale);
      const lo = at(min), hi = at(max);
      expect(lo[1]).toBeCloseTo(0, 6);
      expect(lo[0] + hi[0]).toBeCloseTo(0, 6);
      expect(lo[2] + hi[2]).toBeCloseTo(0, 6);
      expect(hi[0] - lo[0]).toBeCloseTo(size.w, 5);
      expect(hi[2] - lo[2]).toBeCloseTo(size.d, 5);
    }
  });

  it('草图里方块模型盖住的像素 = 包围盒投影的轮廓(道具描述与草图说同一个位置)', () => {
    const r = rng(19);
    const W = 240, H = 135;
    let checked = 0;
    for (let i = 0; i < 40; i++) {
      const s = scene({ camera: { x: 0, z: 0, yawDeg: between(r, -20, 20), heightM: between(r, 0.5, 3), pitchDeg: between(r, -20, 10), lens: '24' } });
      const p = prop({ x: between(r, -3, 3), z: between(r, 2, 8), yawDeg: between(r, 0, 360), scale: between(r, 0.8, 2.5) });
      const [q] = projectProps({ ...s, props: [p] });
      const buf = new RasterBuffer(W, H);
      rasterizeMesh(buf, boxMesh(p.size), placementOf(p), cameraFrame(s.camera, s.aspect), 1);
      let wrong = 0, inside = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const hit = insidePoly(q.poly, ((x + 0.5) / W) * 2 - 1, 1 - ((y + 0.5) / H) * 2);
        if (hit) inside++;
        if (hit !== (buf.object[y * W + x] === 1)) wrong++;
      }
      expect(wrong, `第 ${i} 个:轮廓内 ${inside} 像素,对不上 ${wrong}`).toBeLessThanOrEqual(Math.max(3, inside * 0.01));
      if (inside > 50) checked++;
    }
    expect(checked, '随机出来的样本大多要真的在画面里,否则这条等于没测').toBeGreaterThan(20);
  });

  it('机位站在房间里:身后的墙从近处切开,投影不翻面、占满画面', () => {
    const room = prop({ category: 'scene', size: { w: 7, h: 3, d: 9 }, z: 3.5 });
    const [q] = projectProps(scene({ props: [room] }));
    expect(q.cameraInside).toBe(true);
    expect(q.coverage).toBeCloseTo(1, 2);
    for (const [x, y] of q.poly) { expect(Math.abs(x)).toBeLessThanOrEqual(1.000001); expect(Math.abs(y)).toBeLessThanOrEqual(1.000001); }
  });

  it('在镜头背后的道具不在画内', () => {
    const [q] = projectProps(scene({ props: [prop({ z: -4 })] }));
    expect(q.inFrame).toBe(false);
    expect(q.poly).toEqual([]);
  });
});

describe('进提示词的道具句', () => {
  const actors = [{ id: 'a', name: '林晚', x: 0, z: 5 }];
  const line = (props: StageProp[], over: Partial<StageScene> = {}) => stageDirectiveForShot(scene({ actors, props, ...over }));

  it('左右、前景 / 背景 / 挨着谁', () => {
    expect(line([prop({ x: -1.6, z: 7.5, en: 'bookshelf' })])).toContain('Set pieces: bookshelf left of center in the background');
    expect(line([prop({ x: 1.6, z: 4, en: 'crate', size: { w: 0.6, h: 0.6, d: 0.6 } })])).toMatch(/crate at frame right in the foreground/);
    expect(line([prop({ x: 0.9, z: 5.2, en: 'chair', size: { w: 0.45, h: 0.9, d: 0.45 } })])).toMatch(/chair right of center next to 林晚/);
  });

  it('没填英文名的、场景类的、画外的都不进;一件都没有时,整句与没有道具时逐字相同', () => {
    const none = line([]);
    expect(none).toBe('. Staging: 林晚 at frame center in full shot');
    expect(line([prop({ en: undefined })])).toBe(none);
    expect(line([prop({ category: 'scene', en: 'room' })])).toBe(none);
    expect(line([prop({ z: -3 })])).toBe(none);
  });

  it('空镜(画内没有人)也能只说道具;仍带 Staging 标记,重复注入的判断靠它', () => {
    expect(line([prop({ z: 7, en: 'street lamp' })], { actors: [] })).toBe('. Staging: Set pieces: street lamp at frame center');
    expect(line([], { actors: [] })).toBe('');
  });

  it('中文说明跟着一起变', () => {
    expect(describeStaging(scene({ actors, props: [prop({ x: -1.6, z: 7.5, name: '书架' })] }))).toContain('道具:书架在中偏左,背景。');
    expect(describeStaging(scene({ actors }))).not.toContain('道具');
  });
});

describe('体检', () => {
  const actors = [{ id: 'a', name: '林晚', x: 0, z: 6 }];
  const cabinet = (over: Partial<StageProp> = {}) => prop({ name: '柜子', size: { w: 1, h: 1.9, d: 0.5 }, z: 3, solid: true, ...over });
  const kinds = (props: StageProp[]) => auditStaging(scene({ actors, props })).map((i) => i.kind);

  it('实心道具挡在脸前要报;镂空的、在人后面的、只挡到腿的不报', () => {
    expect(kinds([cabinet()])).toContain('prop-hides-face');
    expect(kinds([cabinet({ solid: undefined })])).not.toContain('prop-hides-face');
    expect(kinds([cabinet({ z: 8 })])).not.toContain('prop-hides-face');
    expect(kinds([cabinet({ size: { w: 1, h: 0.7, d: 0.5 } })])).not.toContain('prop-hides-face');
    expect(auditStaging(scene({ actors, props: [cabinet()] })).find((i) => i.kind === 'prop-hides-face')!.message).toMatch(/柜子挡住了林晚的脸/);
  });

  it('机位在实心道具里要报;在房间里不报', () => {
    expect(kinds([cabinet({ z: 0.1 })])).toContain('camera-inside-prop');
    expect(kinds([prop({ category: 'scene', solid: true, size: { w: 7, h: 3, d: 9 }, z: 3.5 })])).not.toContain('camera-inside-prop');
  });
});

describe('草图里的前后遮挡', () => {
  it('每个像素留最近的;人物比模型近就画得上,比模型远就被挡住', () => {
    const s = scene({ actors: [{ id: 'near', x: 0, z: 2 }, { id: 'far', x: 0, z: 8 }], props: [prop({ size: { w: 3, h: 3, d: 0.2 }, z: 5 }), prop({ id: 'm1', size: { w: 3, h: 3, d: 0.2 }, z: 7 })] });
    const r = rasterizeStage(s, 96, 54, new Map(), () => {})!;
    const center = r.z[27 * 96 + 48];
    expect(center).toBeCloseTo(4.9, 1);
    expect(r.depthOf('near')).toBeLessThan(center);
    expect(r.depthOf('far')).toBeGreaterThan(center);
  });

  it('没有任何模型时返回 null —— 草图走原来那条路', () => {
    expect(rasterizeStage(scene({ actors: [{ id: 'a', x: 0, z: 5 }] }), 10, 10, new Map(), () => { throw new Error('不该画'); })).toBeNull();
  });
});

describe('画不动的模型不拖垮保存', () => {
  it('几十万个铺满画面的大面:到工作量上限就停,不会跑上几分钟', () => {
    const N = 60_000, positions = new Float32Array(N * 9);
    for (let i = 0; i < N; i++) positions.set([-50, -50, -i / 1e4, 50, -50, -i / 1e4, 0, 80, -i / 1e4], i * 9);
    const mesh = { positions, min: [-50, -50, -6], max: [50, 80, 0] };
    const buf = new RasterBuffer(960, 540), t = performance.now();
    rasterizeMesh(buf, mesh, { x: 0, z: 5, yawDeg: 180, ref: { size: { w: 100, h: 130, d: 6 } } }, cameraFrame({ x: 0, z: 0, yawDeg: 0 }, '16:9'), 1);
    expect(buf.budget, '这个样本应当撞到上限,否则等于没测').toBeLessThanOrEqual(0);
    expect(performance.now() - t).toBeLessThan(8000);
  });
});

describe('人物替身', () => {
  const ref = { modelId: 'x', url: '/stage-models/table.glb', name: '女主', size: { w: 0.5, h: 2, d: 0.3 } };
  it('按人物身高等比缩放,朝向跟人走,没设朝向时正对机位', () => {
    const at = standInPlacement({ x: 1, z: 4, heightM: 1.6, facingDeg: 30, standIn: ref });
    expect(at.ref.size).toEqual({ w: 0.4, h: 1.6, d: 0.24 });
    expect(at.yawDeg).toBe(30);
    expect(standInPlacement({ x: 1, z: 4, standIn: ref }).yawDeg).toBe(180);
    expect(standInPlacement({ x: 1, z: 4, standIn: ref }).ref.size.h).toBeCloseTo(1.7, 9);
  });
  it('不进提示词;设了姿态就回到人形灰块', () => {
    const actor = { id: 'a', name: '林晚', x: 0, z: 5 };
    expect(stageDirectiveForShot(scene({ actors: [{ ...actor, standIn: ref }] }))).toBe(stageDirectiveForShot(scene({ actors: [actor] })));
    const draw = (posePreset?: 'sitting') => rasterizeStage(scene({ actors: [{ ...actor, standIn: ref, posePreset }] }), 32, 18, new Map(), () => {});
    expect([...draw()!.drawnActors]).toEqual(['a']);
    expect(draw('sitting')).toBeNull();
  });
});

describe('保存时的校验', () => {
  const isPose = (v: unknown) => typeof v === 'string' && v in POSE_PRESETS;
  const post = (props: unknown, actor: Record<string, unknown> = {}) => validateStagePayload({ camera: { yawDeg: 0 }, actors: [{ id: 'a', x: 0, z: 5, ...actor }], props }, isPose);

  it('正常的照收,只留认识的字段,缺省值不落库', () => {
    const r = post([{ ...prop({ scale: 1, yM: 0, yawOffsetDeg: 0, solid: false }), evil: 'x', url: '/stage-models/table.glb' }]);
    expect(r.ok && r.scene.props).toEqual([{ id: 'm0', modelId: 'builtin:table', url: '/stage-models/table.glb', name: '方桌', en: 'table', category: 'prop', size: { w: 1.2, h: 0.75, d: 0.8 }, x: 0, z: 5, yawDeg: 180 }]);
  });
  it('没摆道具时,存下来的舞台里没有 props 这个键(旧数据结构不变)', () => {
    for (const v of [undefined, null, []]) { const r = post(v); expect(r.ok && 'props' in r.scene).toBe(false); }
  });
  it.each([
    ['外链地址(别人的浏览器会去访问它)', { url: 'https://evil.example/a.glb' }, /站内/],
    ['借 serve-file 读任意路径', { url: '/api/serve-file?path=/etc/passwd' }, /站内/],
    ['目录穿越', { url: '/stage-models/../../secret.glb' }, /站内/],
    ['中文的英文名', { en: '方桌' }, /只能用英文/],
    ['位置不是数字', { x: 'left' }, /位置无效/],
    ['缩放为 0', { scale: 0 }, /缩放/],
    ['尺寸是负的', { size: { w: -1, h: 1, d: 1 } }, /尺寸无效/],
    ['分类写成角色', { category: 'character' }, /分类/],
    ['正面修正不是直角', { yawOffsetDeg: 45 }, /正面修正/],
  ])('拒收:%s', (_n, over, msg) => {
    const r = post([{ ...prop(), ...over }]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(msg);
  });
  it('id 重复、件数超限、不是数组都拒收', () => {
    expect(post([prop(), prop()]).ok).toBe(false);
    expect(post(Array.from({ length: 17 }, (_, i) => prop({ id: `m${i}` }))).ok).toBe(false);
    expect(post('x').ok).toBe(false);
    expect(validateStageProps(Array.from({ length: 16 }, (_, i) => prop({ id: `m${i}` }))).ok).toBe(true);
  });
  it('人物替身同样校验地址;null 视为摘掉', () => {
    const ref = { modelId: 'x', url: `/api/serve-file?key=${'a'.repeat(32)}`, name: '女主', size: { w: 1, h: 2, d: 1 } };
    const ok = post(undefined, { standIn: ref });
    expect(ok.ok && ok.scene.actors[0].standIn).toEqual(ref);
    expect(post(undefined, { standIn: { ...ref, url: 'http://x/a.glb' } }).ok).toBe(false);
    const off = post(undefined, { standIn: null });
    expect(off.ok && 'standIn' in off.scene.actors[0]).toBe(false);
  });
});
