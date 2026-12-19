/**
 * 由 public/stage-models/*.glb 生成自带白模清单 lib/stage-model-catalog.json 与缩略图(v13.35)。
 * 尺寸、面数、实心与否都从模型文件量出来,不手填;tests/stage-model-catalog.test.ts 会重算一遍核对。
 *
 *   npx tsx scripts/stage-models/build-catalog.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { readGlb } from '../../lib/glb';
import { solidFill, renderModelThumb, SOLID_MIN_FILL } from '../../lib/stage-model-render';

/** key → [中文名, 进提示词的英文, 分类, 匹配剧本描述用的词, 缺省离地高度] */
const META: Record<string, [string, string, 'prop' | 'scene', string[], number?]> = {
  table: ['方桌', 'rectangular table', 'prop', ['方桌', '餐桌', '书桌', '办公桌', '桌子', '桌前', '桌边', '桌上']],
  'round-table': ['圆桌', 'round table', 'prop', ['圆桌', '茶桌', '酒桌', '咖啡桌']],
  'tea-table': ['矮几', 'low tea table', 'prop', ['矮几', '茶几', '案几', '几案', '炕桌']],
  chair: ['椅子', 'chair', 'prop', ['椅子', '木椅', '座椅', '椅上']],
  sofa: ['沙发', 'sofa', 'prop', ['沙发']],
  bed: ['床', 'double bed', 'prop', ['床上', '床边', '床头', '床前', '病床', '大床', '卧床']],
  cabinet: ['柜子', 'tall cabinet', 'prop', ['柜子', '衣柜', '橱柜', '立柜', '药柜']],
  bookshelf: ['书架', 'bookshelf', 'prop', ['书架', '书柜']],
  'bar-counter': ['吧台', 'bar counter', 'prop', ['吧台', '柜台', '前台', '收银台']],
  door: ['门', 'open door in its frame', 'prop', ['房门', '木门', '推门', '开门', '门框', '门前', '门后', '门口']],
  window: ['窗', 'window frame', 'prop', ['窗户', '窗前', '窗边', '窗框', '窗外', '窗台'], 0.9],
  stairs: ['楼梯', 'flight of stairs', 'prop', ['楼梯', '台阶', '阶梯', '石阶']],
  pillar: ['柱子', 'stone pillar', 'prop', ['柱子', '石柱', '廊柱', '立柱', '柱后']],
  railing: ['栏杆', 'railing', 'prop', ['栏杆', '护栏', '扶手']],
  bench: ['长椅', 'park bench', 'prop', ['长椅', '长凳', '公园椅']],
  'street-lamp': ['路灯', 'street lamp', 'prop', ['路灯', '街灯', '灯柱', '灯杆']],
  tree: ['树', 'leafy tree', 'prop', ['大树', '树下', '树旁', '老槐', '梧桐', '柳树', '银杏', '树林', '树荫']],
  car: ['汽车', 'parked car', 'prop', ['汽车', '轿车', '出租车', '车旁', '车门', '车里', '停车', '跑车']],
  'folding-screen': ['屏风', 'folding screen', 'prop', ['屏风']],
  crate: ['木箱', 'wooden crate', 'prop', ['木箱', '箱子', '货箱']],
  room: ['房间', 'room with three walls', 'scene', ['房间', '客厅', '卧室', '书房', '办公室', '病房', '屋内', '室内']],
  corridor: ['走廊', 'long corridor', 'scene', ['走廊', '过道', '长廊', '楼道']],
  alley: ['街巷', 'narrow alley between buildings', 'scene', ['小巷', '巷子', '巷口', '街巷', '胡同', '街道', '街头', '街口']],
  rooftop: ['天台', 'rooftop with parapet', 'scene', ['天台', '屋顶', '楼顶', '露台']],
};

const DIR = path.resolve('public/stage-models');
const r3 = (n: number) => Number(n.toFixed(3));
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
const extra = files.filter((k) => !META[k]), missing = Object.keys(META).filter((k) => !files.includes(k));
if (extra.length || missing.length) throw new Error(`清单与文件对不上:多出 ${extra.join()},缺少 ${missing.join()}`);

const list = Object.entries(META).map(([key, [name, en, category, match, yM]]) => {
  const r = readGlb(fs.readFileSync(path.join(DIR, `${key}.glb`)));
  if (!r.ok) throw new Error(`${key}: ${r.error}`);
  const { mesh } = r;
  const fill = solidFill(mesh);
  fs.writeFileSync(path.join(DIR, `${key}.png`), renderModelThumb(mesh, category, 256));
  return {
    key, name, en, category, match, ...(yM ? { yM } : {}),
    size: { w: r3(mesh.max[0] - mesh.min[0]), h: r3(mesh.max[1] - mesh.min[1]), d: r3(mesh.max[2] - mesh.min[2]) },
    triangles: mesh.triangles, solid: fill >= SOLID_MIN_FILL,
  };
});
fs.writeFileSync('lib/stage-model-catalog.json', JSON.stringify(list, null, 2) + '\n');
for (const m of list) console.log(m.key.padEnd(15), JSON.stringify(m.size), m.triangles, m.solid ? 'solid' : '');
