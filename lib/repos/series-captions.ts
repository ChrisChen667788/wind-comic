import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { dialogueSpeaker } from '../address-terms';
import { pickScriptAsset } from '../script-asset';
import { listAssetsByType } from './asset-repo';
import { identityOf } from './timeline-identity';
import { savedDialogueTrack } from '../timeline-tracks';
import {
  defaultCaptionTheme,
  parseColors,
  parseCaptionTheme,
  validColor,
  type CaptionView,
  type DialogueCue,
} from '../series-captions';
import { identifier } from '../series-looks';
import type { Script } from '@/types/agents';

export class CaptionError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const damaged = () => new CaptionError('剧本或配色记录异常，已保留原数据。', 422);
const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const parse = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    throw damaged();
  }
};
const conflict = () => new CaptionError('剧本、时间线或样式已变化，请核对后重新读取。', 409);

async function dialogue(tx: DbExecutor, project: string) {
  const row = pickScriptAsset(await listAssetsByType(project, 'script', tx)).row;
  if (!row) return [];
  const script: Script = parse(row.data);
  if (!Array.isArray(script?.shots)) throw damaged();
  if (!script.shots.length) return [];
  const list = script.shots;
  const seen = new Set<string>();
  const identity = new Map<string, { key: string; shot: number; speaker: string }>();
  for (const s of list) {
    if (
      !s ||
      (s.dialogue != null && typeof s.dialogue !== 'string') ||
      identity.has('subtitle-shot-' + s.shotNumber)
    )
      throw damaged();
    const id = identityOf(row, s);
    if (!identifier(id) || seen.has(id) || !Number.isSafeInteger(s.shotNumber) || s.shotNumber < 1)
      throw damaged();
    seen.add(id);
    identity.set('subtitle-shot-' + s.shotNumber, {
      key: digest(project, id),
      shot: s.shotNumber,
      speaker: dialogueSpeaker(s),
    });
  }
  const lines: DialogueCue[] = [];
  for (const seg of await savedDialogueTrack(project, list, tx)) {
    if (seg.muted || !seg.label.trim()) continue;
    const ref = identity.get(seg.id),
      end = seg.startSec + seg.durationSec;
    if (!ref || !Number.isFinite(end) || seg.startSec < 0 || seg.durationSec <= 0 || end >= 36000)
      throw damaged();
    lines.push({
      ...ref,
      label: seg.label,
      start: seg.startSec,
      end,
      fingerprint: digest(seg.label, ref.speaker),
    });
  }
  return lines.sort((a, b) => a.start - b.start || a.shot - b.shot);
}

type Stored = { project_id: string; revision: number; data: string };
async function read(tx: DbExecutor, user: string, series: string, pick: string | undefined, lock: boolean) {
  const suffix = lock ? ' FOR UPDATE' : '';
  const episodes = await tx.query<{ id: string; episode_number: number; aspect: string }>(
    'SELECT id,episode_number,aspect FROM projects WHERE user_id=? AND series_id=? ORDER BY episode_number,id' +
      suffix,
    [user, series],
  );
  const selected = pick === undefined ? episodes[0] : episodes.find((p) => p.id === pick);
  if (!selected) throw new CaptionError('找不到此系列或剧集。', 404);
  const project = selected.id;
  if (lock) {
    await tx.query(
      "SELECT id FROM project_assets WHERE project_id=? AND type='script' ORDER BY id FOR UPDATE",
      [project],
    );
    await tx.query(
      "SELECT id FROM project_track_edits WHERE project_id=? AND track_type='subtitle' ORDER BY id FOR UPDATE",
      [project],
    );
  }
  const saved = await tx.query<Stored>(
    "SELECT project_id,revision,data FROM series_caption_styles WHERE user_id=? AND series_id=? AND project_id IN ('',?) ORDER BY project_id" +
      suffix,
    [user, series, project],
  );
  const master = saved.find((x) => x.project_id === ''),
    local = saved.find((x) => x.project_id === project);
  const theme = master ? parseCaptionTheme(parse(master.data)) : defaultCaptionTheme;
  const colors = local ? parseColors(parse(local.data)) : [];
  if (!theme || !colors || saved.some((s) => !Number.isSafeInteger(s.revision) || s.revision < 1))
    throw damaged();
  const lines = await dialogue(tx, project);
  const revision = digest(user, series, project, selected.aspect, lines, saved);
  const view: CaptionView = {
    project,
    aspect: selected.aspect,
    episodes: episodes.map((e) => ({ id: e.id, number: e.episode_number })),
    theme,
    colors,
    lines,
    revision,
  };
  return { view, master, local };
}

export async function readCaptions(user: string, series: string, pick?: string) {
  return (await read(getDbDriver(), user, series, pick, false)).view;
}

export async function editCaptions(user: string, series: string, body: Record<string, unknown>) {
  const db = getDbDriver();
  const project = body.project;
  if (!identifier(project)) throw new CaptionError('请选择剧集。');
  return db.transaction(async (tx) => {
    const { view, master, local } = await read(tx, user, series, project, db.dialect === 'postgres');
    if (body.revision !== view.revision) throw conflict();
    let payload: unknown;
    const lineAction = body.action === 'confirm' || body.action === 'release';
    if (body.action === 'theme') {
      const theme = parseCaptionTheme({ ...view.theme, font: body.font, color: body.color });
      if (!theme) throw new CaptionError('请选择可用字体和颜色。');
      payload = theme;
    } else if (body.action === 'speaker') {
      const existing = view.theme.cast.some((c) => c.speaker === body.speaker);
      if (!existing && !view.lines.some((c) => c.speaker && c.speaker === body.speaker))
        throw new CaptionError('请从本集选择说话人。');
      const cast: unknown[] = view.theme.cast.filter((c) => c.speaker !== body.speaker);
      if (body.font !== null || body.color !== null)
        cast.push({ speaker: body.speaker, font: body.font, color: body.color });
      const next = parseCaptionTheme({ ...view.theme, cast });
      if (!next) throw new CaptionError('请检查角色字体和颜色。');
      payload = next;
    } else if (lineAction) {
      const line = view.lines.find((c) => c.key === body.key);
      if (!line) throw new CaptionError('请核对字幕位置。');
      const colors = view.colors.filter((c) => c.key !== line.key);
      if (body.action === 'confirm') {
        if (!validColor(body.color)) throw new CaptionError('请检查字幕颜色。');
        colors.push({ key: line.key, fingerprint: line.fingerprint, color: body.color });
      }
      payload = parseColors(colors);
      if (!payload) throw new CaptionError('确认颜色数量已达上限。');
    } else throw new CaptionError('请选择样式操作。');
    const prior = lineAction ? local : master;
    const scope = lineAction ? project : '';
    const args = [user, series, scope];
    const data = JSON.stringify(payload);
    const r = prior
      ? await tx.run(
          'UPDATE series_caption_styles SET data=?,revision=revision+1 WHERE user_id=? AND series_id=? AND project_id=? AND revision=?',
          [data, ...args, prior.revision],
        )
      : await tx.run(
          'INSERT INTO series_caption_styles(user_id,series_id,project_id,revision,data) VALUES(?,?,?,1,?) ON CONFLICT (user_id,series_id,project_id) DO NOTHING',
          [...args, data],
        );
    if (r.changes !== 1) throw conflict();
    return (await read(tx, user, series, project, false)).view;
  });
}
