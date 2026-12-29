import { createHash } from 'node:crypto';
import { readTrackEdits } from './timeline-tracks';
import { zipSync } from 'fflate';
import { pickScriptAsset } from './script-asset';
import { currentProjectAssets } from './storyboard-latest';
import type { AssetRow } from './repos/asset-repo';
import { copyHandoffMedia } from './handoff-media';
import {
  handoffFormat,
  handoffKinds,
  handoffLimits,
  handoffVersion,
  subtitleHandoffVersion,
  validSubtitleTiming,
  type HandoffIndex,
  type HandoffKind,
} from './handoff-format';

export class PackageLimit extends Error {}
export class InvalidShotList extends Error {}
export class InvalidCaptionEdit extends Error {}
const secretLike =
  /(?:[a-z][a-z\d+.-]{0,15}:\/\/|www\.|\b(?:api[_ -]?key|access[_ -]?key|secret|token|bearer|password|authorization|cookie)\b|(?:sk|ms|ghp|gho|github_pat)[_-][a-z\d_-]{5,}|(?:密钥|密码|令牌)|[a-z\d_-]{28,}|\b\d{1,3}(?:\.\d{1,3}){3}\b|[a-z\d.-]+\.[a-z]{2,}(?:\b|\/)|[\w.-]+@[\w.-]+|(?:^|\s)\/[\w.~-]+\/|[a-z]:\\|data:|\/api\/)/iu;
const parse = (raw: string | null | undefined) => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
export function projectTextFilter(onWithheld: () => void) {
  // Never serialize provider responses, prompts, config, user identifiers or arbitrary asset fields.
  const privateValues = Object.entries(process.env)
    .filter(
      ([key, val]) => val && val.length >= 8 && /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|BASE_URL/i.test(key),
    )
    .map(([, val]) => val!);
  const inspect = (value: string) => value.normalize('NFKC').replace(/\p{Cf}/gu, '');
  const credentials = privateValues.map(inspect).filter(Boolean);
  function text(value: unknown, max = 4096) {
    if (typeof value !== 'string') return '';
    const normalized = inspect(value);
    if (
      value.length > max ||
      secretLike.test(normalized) ||
      /\/(?:Users|home|private|tmp|var|Volumes|mnt|storage|opt|root|srv|data)\//i.test(normalized) ||
      credentials.some((v) => normalized.includes(v))
    ) {
      onWithheld();
      return '';
    }
    return value;
  }
  return text;
}
export async function buildHandoff(
  projectId: string,
  input: AssetRow[],
  includeMedia: boolean,
  signal?: AbortSignal,
  includeSubtitles = false,
  legacyScript?: string | null,
) {
  const rows = currentProjectAssets(input.filter((r) => r.project_id === projectId));
  const script = parse(
    pickScriptAsset(
      rows.filter((r) => r.type === 'script').sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    ).row?.data ?? legacyScript,
  );
  const index: HandoffIndex = {
    format: handoffFormat,
    ...(includeSubtitles
      ? { version: subtitleHandoffVersion, subtitleEdits: [] }
      : { version: handoffVersion }),
    title: '',
    synopsis: '',
    shots: [],
    media: [],
    withheld: 0,
  };
  const text = projectTextFilter(() => {
    index.withheld++;
  });
  index.title = text(script?.title, 200);
  index.synopsis = text(script?.synopsis, 12000);
  const numbers = new Set<number>();
  if (Array.isArray(script?.shots)) {
    if (script.shots.length > handoffLimits.shots) throw new PackageLimit();
    for (const s of script.shots) {
      if (!Number.isSafeInteger(s?.shotNumber) || s.shotNumber < 1 || numbers.has(s.shotNumber))
        throw new InvalidShotList();
      numbers.add(s.shotNumber);
      index.shots.push({
        number: s.shotNumber,
        description: text(s.sceneDescription),
        dialogue: text(s.dialogue),
        action: text(s.action),
        duration: typeof s.duration === 'number' && s.duration > 0 && s.duration <= 3600 ? s.duration : 5,
        characters: Array.isArray(s.characters)
          ? s.characters
              .slice(0, 64)
              .map((x: unknown) => text(x, 160))
              .filter(Boolean)
          : [],
      });
    }
  }
  if (index.version === subtitleHandoffVersion) {
    signal?.throwIfAborted();
    const edits = await readTrackEdits(projectId);
    for (const shot of index.shots) {
      // Only the current primary dialogue track can be matched without project-specific identifiers.
      const edit = edits.get('subtitle:subtitle-shot-' + shot.number);
      if (!edit) continue;
      if (!shot.dialogue.trim()) {
        index.withheld++;
        continue;
      }
      if (!validSubtitleTiming(edit.start_offset_sec, edit.duration_override_sec))
        throw new InvalidCaptionEdit();
      index.subtitleEdits.push({
        shot: shot.number,
        offset: edit.start_offset_sec,
        duration: edit.duration_override_sec,
        muted: edit.muted === 1,
        text: text(edit.custom_text) || null,
      });
    }
  }
  const files: Record<string, Uint8Array> = {};
  let remaining = handoffLimits.total;
  const packed = new Map<string, { file: string; bytes: number; sha256: string }>();
  for (const row of rows) {
    if (!handoffKinds.includes(row.type as HandoffKind)) continue;
    const kind = row.type as HandoffKind;
    const raw = parse(row.media_urls);
    const urls = Array.isArray(raw) ? [...raw] : [];
    if (row.persistent_url) urls[0] = row.persistent_url;
    if (!urls.length) urls.push(null);
    for (const url of urls) {
      signal?.throwIfAborted();
      if (index.media.length >= handoffLimits.files) throw new PackageLimit();
      const item = {
        kind,
        shot: Number.isSafeInteger(row.shot_number) && row.shot_number! > 0 ? row.shot_number : null,
        name: ['character', 'scene', 'prop'].includes(kind) ? text(row.name, 160) : '',
      };
      if (!includeMedia) {
        index.media.push({ ...item, state: 'excluded' });
        continue;
      }
      const ref = typeof url === 'string' ? url : '';
      const previous = packed.get(ref);
      if (previous) {
        index.media.push({ ...item, state: 'ready', ...previous });
        continue;
      }
      const content = await copyHandoffMedia(ref, signal);
      if (content.state !== 'ready') {
        index.media.push({ ...item, state: content.state });
        continue;
      }
      const digest = createHash('sha256').update(content.bytes).digest('hex');
      const file = 'media/' + digest + '.' + content.ext;
      // A full archive can still reference an existing file at no additional cost.
      if (!files[file]) {
        if (content.bytes.length > remaining) {
          index.media.push({ ...item, state: 'too-large' });
          continue;
        }
        files[file] = content.bytes;
        remaining -= content.bytes.length;
      }
      const record = { file, bytes: content.bytes.length, sha256: digest };
      packed.set(ref, record);
      index.media.push({ ...item, state: 'ready', ...record });
    }
  }
  const metadata = Buffer.from(JSON.stringify(index, null, 2));
  if (metadata.byteLength > handoffLimits.index) throw new PackageLimit();
  files['project.json'] = metadata;
  signal?.throwIfAborted();
  const zip = zipSync(files, { level: 0 });
  return { zip, index };
}
