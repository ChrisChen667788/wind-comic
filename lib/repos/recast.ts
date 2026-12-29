import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { pickScriptAsset } from '../script-asset';
import { listAssetsByType, setAssetsStaleByShots } from './asset-repo';
import { identityOf } from './timeline-identity';
import { estimateImageCostCny, estimateVideoCostCny } from './cost-log-repo';
import { identifier } from '../series-looks';
import type { ScriptShot } from '@/types/agents';
import type { LookPicker } from './series-look-repo';

type Binding = { name: string; asset: string; version: number; media: string };
export type Casting = {
  revision: string;
  sources: { id: string; name: string; version: number; picture: number }[];
  shots: {
    id: string;
    number: number;
    names: string[];
    scene?: number;
    seconds: number;
    cents: number;
    occupied: { name: string; picture: number }[];
    assigned: { name: string; label: string }[];
  }[];
};
type Draft = ScriptShot & { roleOverrides?: Binding[] };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function sources(project: string, tx?: DbExecutor) {
  const assets = await listAssetsByType(project, 'character', tx);
  return assets
    .flatMap((row) => {
      let url = row.persistent_url;
      if (!url) {
        try {
          url = JSON.parse(row.media_urls || '[]')[0];
        } catch {
          return [];
        }
      }
      if (!identifier(row.name) || typeof url !== 'string' || !/^(https:\/\/|\/api\/serve-file\?)/i.test(url))
        return [];
      return [
        { id: row.id, name: row.name, url, version: row.version, media: digest([row.id, row.version, url]) },
      ];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
async function primary(project: string, tx?: DbExecutor) {
  return pickScriptAsset(await listAssetsByType(project, 'script', tx)).row;
}
async function snapshot(project: string, tx?: DbExecutor) {
  const row = await primary(project, tx);
  if (!row) return;
  const script = JSON.parse(row.data);
  if (!Array.isArray(script?.shots)) return;
  // Group identical sources locally. The browser receives only opaque, snapshot-local numbers.
  const pictures = new Map<string, number>();
  const cast = (await sources(project, tx)).map((c) => {
    if (!pictures.has(c.url)) pictures.set(c.url, pictures.size);
    return { ...c, picture: pictures.get(c.url)! };
  });
  const shots: Casting['shots'] = script.shots.map((s: Draft) => {
    const seconds = typeof s.duration === 'number' && s.duration > 0 && s.duration <= 60 ? s.duration : 5;
    const names = Array.isArray(s.characters) ? [...new Set(s.characters.filter(identifier))] : [];
    const occupied = names.flatMap((name) => {
      const binding = s.roleOverrides?.find((r) => r.name === name);
      const live =
        binding &&
        cast.find(
          (c) => c.id === binding.asset && c.media === binding.media && c.version === binding.version,
        );
      const assigned = live ? [live] : cast.filter((c) => c.name === name);
      return assigned.map((c) => ({ name, picture: c.picture }));
    });
    return {
      occupied,
      id: identityOf(row, s),
      number: s.shotNumber,
      names,
      seconds,
      scene: Number.isSafeInteger(s.scriptSource?.scene) ? s.scriptSource?.scene : undefined,
      cents: Math.round(100 * (estimateImageCostCny() + estimateVideoCostCny(seconds))),
      assigned: (s.roleOverrides ?? []).map((r) => ({
        name: r.name,
        label: cast.find((a) => a.id === r.asset && a.media === r.media)?.name ?? '参考已变化，沿用原设定',
      })),
    };
  });
  if (
    shots.some((s) => !identifier(s.id) || !Number.isSafeInteger(s.number) || s.number < 1) ||
    new Set(shots.map((s) => s.id)).size !== shots.length ||
    new Set(shots.map((s) => s.number)).size !== shots.length
  )
    return;
  const view: Casting = {
    revision: digest([row.id, row.data, cast.map((c) => [c.name, c.media])]),
    sources: cast.map(({ id, name, version, picture }) => ({ id, name, version, picture })),
    shots,
  };
  return { view, cast, row, script };
}
export async function recastPreview(project: string) {
  return (await snapshot(project))?.view;
}
export async function recast(project: string, input: unknown) {
  const b = input as { revision: string; name: string; asset: string | null; ids: string[] };
  if (
    !b ||
    !identifier(b.name) ||
    !identifier(b.revision) ||
    !(b.asset === null || identifier(b.asset)) ||
    !Array.isArray(b.ids) ||
    !b.ids.length ||
    b.ids.length > 512 ||
    !b.ids.every(identifier) ||
    new Set(b.ids).size !== b.ids.length
  )
    return 400;
  return getDbDriver().transaction(async (tx) => {
    const snap = await snapshot(project, tx);
    if (!snap || snap.view.revision !== b.revision) return 409;
    const { view, row, cast, script } = snap;
    const target = cast.find((a) => a.id === b.asset);
    if (b.asset !== null && !target) return 400;
    const selected = view.shots.filter((s) => b.ids.includes(s.id));
    if (selected.length !== b.ids.length || selected.some((s) => !s.names.includes(b.name))) return 400;
    for (const slot of selected) {
      const shot: Draft = script.shots[view.shots.indexOf(slot)];
      const list = shot.roleOverrides ?? [];
      if (!target && !list.some((x) => x.name === b.name)) return 400;
      if (
        target &&
        ((target.name !== b.name && slot.names.includes(target.name)) ||
          slot.occupied.some((x) => x.name !== b.name && x.picture === target.picture))
      )
        return 400;
      const next = list.filter((x) => x.name !== b.name);
      if (target) next.push({ name: b.name, asset: target.id, version: target.version, media: target.media });
      if (next.length) shot.roleOverrides = next;
      else delete shot.roleOverrides;
      shot.shotId = slot.id;
    }
    const res = await tx.run(
      'UPDATE project_assets SET data=?,updated_at=? WHERE id=? AND project_id=? AND data=?',
      [JSON.stringify(script), new Date().toISOString(), row.id, project, row.data],
    );
    if (!res.changes) return 409;
    await setAssetsStaleByShots(
      project,
      ['storyboard', 'video'],
      selected.map((s) => s.number),
      true,
      tx,
    );
    return 200;
  });
}

// Keep dialogue ownership and character keys intact. Only the visual reference of a selected shot changes.
export async function applyRecast(project: string, base: LookPicker): Promise<LookPicker> {
  try {
    const row = await primary(project);
    if (!row?.data?.includes('"roleOverrides"')) return base;
    const shots: Draft[] = JSON.parse(row.data).shots;
    const cast = new Map((await sources(project)).map((s) => [s.id, s]));
    const byId = new Map(shots.map((s) => [identityOf(row, s), s]));
    const byNumber = new Map(shots.map((s) => [s.shotNumber, s]));
    return (number, names, id) => {
      const looks = base(number, names, id);
      const shot = id ? byId.get(id) : byNumber.get(number);
      if (!Array.isArray(shot?.roleOverrides) || !names?.length) return looks;
      const result = new Map(looks);
      for (const binding of shot.roleOverrides) {
        const image = cast.get(binding?.asset);
        if (
          !image ||
          image.media !== binding.media ||
          image.version !== binding.version ||
          !names.includes(binding.name)
        )
          continue;
        result.set(binding.name, { imageUrl: image.url, note: '换角 · ' + image.name });
      }
      return result.size ? result : undefined;
    };
  } catch {
    console.warn('[cast] 换角记录无法读取，使用原设定。');
    return base;
  }
}
