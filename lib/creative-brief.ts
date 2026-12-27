// Fields are shared between the editor and the server's allowlist. Keep the raw story separate.
export const briefKinds = {
  drama: {
    label: '短剧',
    fields: [
      ['hook', '开场冲突', '快递员在收件人栏看到了自己的名字'],
      ['continuity', '前情与集尾悬念', '保留上集的旧钥匙，结尾只露出门牌'],
    ],
  },
  comic: {
    label: '漫剧',
    fields: [
      ['identity', '角色识别点', '两侧发夹颜色不同，左边是蓝色'],
      ['art', '画风与分格', '平涂线稿，转场保留漫画分格'],
    ],
  },
  film: {
    label: '电影',
    fields: [
      ['arc', '情绪变化', '从焦急等待到释然'],
      ['camera', '镜头与调度', '固定机位，人物从右向左穿过站台'],
    ],
  },
  ad: {
    label: '广告 / 营销',
    fields: [
      ['product', '商品必露要素', '瓶身正标、手握位置和开盖动作'],
      ['restricted', '禁止改动', '保留包装文字和颜色，不添加功效承诺'],
    ],
  },
  travel: {
    label: '文旅宣传',
    fields: [
      ['location', '地点与年代', '古城南门，秋季实景'],
      ['reconstruction', '实景与复原范围', '只复原旧城墙，复原段标注示意'],
    ],
  },
} as const;

export type BriefKind = keyof typeof briefKinds;
export const briefCommon = [
  ['audience', '目标受众', '第一次到访的年轻旅客'],
  ['channel', '投放渠道', '竖屏信息流、展厅大屏等'],
  ['seconds', '成片目标时长（秒）', '例如 60'],
  ['keep', '必须保留', '台词、地点、镜头或片尾信息'],
] as const;

export type BriefCommonKey = (typeof briefCommon)[number][0];
export type BriefFields = Partial<
  Record<BriefCommonKey | (typeof briefKinds)[BriefKind]['fields'][number][0], string>
>;
export interface CreativeBrief {
  kind: BriefKind;
  fields: BriefFields;
}
export const briefFieldMax = (key: string) =>
  key === 'seconds' ? 5 : key === 'audience' || key === 'channel' ? 80 : 200;
export function validBriefTime(value: string) {
  return value === '' || /^[1-9]\d{0,4}$/.test(value);
}
export function briefFields(kind: BriefKind) {
  return [...briefCommon, ...briefKinds[kind].fields];
}

export function briefText(brief?: CreativeBrief, visualOnly = false): string {
  if (!brief) return '';
  const rows = ['【创作简报 · ' + briefKinds[brief.kind].label + '】'];
  for (const [key, label] of briefFields(brief.kind)) {
    const value = brief.fields[key]?.trim();
    if (!value || (visualOnly && (key === 'seconds' || key === 'audience' || key === 'channel'))) continue;
    rows.push(key === 'seconds' ? '成片目标约 ' + value + ' 秒' : label + ' · ' + value);
  }
  return rows.join('\n');
}

export function withBrief(text: string, brief?: CreativeBrief) {
  return brief ? briefText(brief) + '\n\n' + text : text;
}

// A single test frame does not need campaign targeting or the full-film duration.
export function visualBrief(brief?: CreativeBrief): CreativeBrief | undefined {
  if (!brief) return;
  const fields: BriefFields = {};
  for (const key of ['keep', ...briefKinds[brief.kind].fields.map(([k]) => k)] as const) {
    if (brief.fields[key]) fields[key] = brief.fields[key];
  }
  return { kind: brief.kind, fields };
}
