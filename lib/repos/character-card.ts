import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { zipSync, strToU8 } from 'fflate';
import { cardViews, colorNames, type CardColors, type CardList } from '../character-card';
import { listAssetsByType } from './asset-repo';
import { projectRights, projectAttachment } from './asset-rights';
import { stateLabels } from '../asset-rights';
import { inventorySources } from '../project-inventory';
import { readLocalMedia } from '../handoff-media';

export class InvalidCard extends Error {}
export class StaleCard extends Error {}
async function current(project: string) {
  const rows = (await listAssetsByType(project, 'character')).sort((a, b) => a.id.localeCompare(b.id));
  const report = await projectRights(project, 'public');
  const byRef = new Map(report.rows.map((r) => [r.ref, r]));
  const roles = rows.map((a, index) => {
    const slots = inventorySources(a).map((url, i) => {
      if (!url) return { index: i, label: '没有图片', usable: false };
      const { ref, fingerprint } = projectAttachment(project, a.id, i, url, a.version);
      const r = byRef.get(ref);
      const state = !r ? 'missing' : r.fingerprint !== fingerprint ? 'changed' : r.state;
      const local = url.startsWith('/api/serve-file?');
      return {
        index: i,
        label: state !== 'ok' ? stateLabels[state] : local ? '可用于公开卡' : '请先保存到本机',
        usable: state === 'ok' && local,
      };
    });
    return { index, name: a.name, slots };
  });
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        rows.map((a) => [a.id, a.version, a.name, inventorySources(a)]),
        roles,
        report.rows.map((r) => [r.ref, r.revision, r.state]),
      ]),
    )
    .digest('hex');
  const list: CardList = { revision, roles };
  return { list, rows };
}
export async function cardOptions(project: string) {
  return (await current(project)).list;
}
function dict(obj: unknown): obj is Record<string, unknown> {
  return !!obj && typeof obj === 'object' && !Array.isArray(obj);
}
async function raster(url: string, signal?: AbortSignal) {
  const raw = await readLocalMedia(url, signal);
  if (raw.state !== 'ready') return;
  const data = raw.bytes;
  const jpeg = data.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  const png = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const webp = data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
  if (!jpeg && !png && !webp) return;
  try {
    const img = sharp(data, { limitInputPixels: 24000000, animated: false });
    if (((await img.metadata()).pages ?? 1) !== 1) return;
    const bytes = await img
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 92 })
      .toBuffer();
    if (bytes.length <= 6 * 1024 * 1024) return bytes;
  } catch {
    signal?.throwIfAborted();
  }
}
export async function publicCharacterCard(project: string, b: unknown, signal?: AbortSignal) {
  if (
    !dict(b) ||
    !Number.isSafeInteger(b.index) ||
    typeof b.revision !== 'string' ||
    !dict(b.views) ||
    !dict(b.colors) ||
    typeof b.label !== 'string' ||
    !/^([\p{Script=Han}]{1,16}|[A-Za-z]{1,16})(?: [0-9]{1,3})?$/u.test(b.label)
  )
    throw new InvalidCard();
  const { rows, list } = await current(project);
  if (b.revision !== list.revision) throw new StaleCard();
  const i = b.index as number,
    role = list.roles[i];
  if (!role || Object.keys(b.views).some((k) => !Object.hasOwn(cardViews, k))) throw new InvalidCard();
  const colors: CardColors = {};
  for (const [key, value] of Object.entries(b.colors)) {
    if (!Object.hasOwn(colorNames, key) || typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value))
      throw new InvalidCard();
    colors[key as keyof CardColors] = value.toUpperCase();
  }
  const sources = inventorySources(rows[i]);
  const files: Record<string, Uint8Array> = {};
  const poses: { view: string; label: string; file?: string; reason?: string }[] = [];
  const used = new Set<number>();
  const delivered = new Map<string, string>();
  for (const [key, label] of Object.entries(cardViews)) {
    const n = b.views[key];
    if (n === undefined) {
      poses.push({ view: key, label, reason: '尚未指定' });
      continue;
    }
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || !role.slots[n] || used.has(n))
      throw new InvalidCard();
    used.add(n);
    const slot = role.slots[n];
    if (!slot.usable) {
      poses.push({ view: key, label, reason: slot.label });
      continue;
    }
    const bytes = await raster(sources[n]!, signal);
    if (!bytes) {
      poses.push({ view: key, label, reason: '图片缺失、过大或格式不支持' });
      continue;
    }
    // Two attachment slots can reference the same still. Count unique delivered images, not slots.
    const digest = createHash('sha256').update(bytes).digest('hex');
    const earlier = delivered.get(digest);
    if (earlier) {
      poses.push({ view: key, label, reason: '与' + earlier + '图片重复，请补充该视角' });
      continue;
    }
    delivered.set(digest, label);
    const file = 'poses/' + key + '.webp';
    files[file] = bytes;
    poses.push({ view: key, label, file });
  }
  const swatches = Object.entries(colorNames).map(([key, label]) => ({
    label,
    value: colors[key as keyof CardColors] ?? '',
  }));
  const missing = [
    ...poses.filter((p) => !p.file).map((p) => p.label + '（' + p.reason + '）'),
    ...swatches.filter((c) => !c.value).map((c) => c.label),
  ];
  const card = { version: 1, character: b.label, purpose: '非商业公开', poses, colors: swatches, missing };
  files['card.json'] = strToU8(JSON.stringify(card, null, 2));
  files['card.md'] = strToU8(
    [
      '# ' + b.label + ' · 角色交付卡',
      '仅供非商业公开。图片授权以项目登记为依据，请在发布前复核。',
      '## 姿态索引',
      ...poses.map((p) => (p.file ? '![' + p.label + '](' + p.file + ')' : p.label + ' · ' + p.reason)),
      '## 颜色说明（sRGB）',
      ...swatches.map((c) => c.label + ' · ' + (c.value || '未填写')),
      '## 缺件清单',
      ...(missing.length ? missing.map((m) => '- ' + m) : ['无']),
    ].join('\n\n'),
  );
  if ((await cardOptions(project)).revision !== list.revision) throw new StaleCard();
  return {
    bytes: zipSync(files, { level: 0 }),
    missing: missing.length,
    images: poses.filter((p) => p.file).length,
  };
}
