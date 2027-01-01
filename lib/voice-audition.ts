import './tts-providers/builtins';
import { dispatchTTSGenerate, selectProviders } from './tts-providers/registry';
// Only the source line selected on the server may be sent for an audition.
import { getDbDriver } from './db-driver';
import { createHash, randomUUID } from 'node:crypto';
import { getProjectLanguage } from './repos/project-repo';
import { lineLanguage, parseStoredLanguage } from './project-language';
import { ttsLangCode } from './language-detect';
import { loadDialogueShots } from './voice-retake';
import { projectReader } from './repos/pronunciation';
import { EMOTION_LABELS, estimateSpeechSec, deriveProsody } from './tts-prosody';
import { VOICE_CATALOG } from './character-studio';
import { listAssetsByType, createAsset, getAsset, type AssetRow } from './repos/asset-repo';
import { recordCostLog, estimateTtsCostCny } from './repos/cost-log-repo';
import { persistAsset } from './asset-storage';

const kind = 'voice-audition';
const digest = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export class AuditionError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export async function auditionLine(projectId: string, shot: number, emotion: string) {
  if (!Number.isSafeInteger(shot) || shot < 1 || !EMOTION_LABELS.some((e) => e === emotion))
    throw new AuditionError('请选择镜号和情绪。');
  const lines = (await loadDialogueShots(projectId)).filter((s) => s.shotNumber === shot);
  if (lines.length !== 1) throw new AuditionError('找不到唯一的对白，请重新读取。', 409);
  const { speaker, text, emotionTemperature } = lines[0];
  const spoken = (await projectReader(projectId))(text);
  if (!spoken.trim() || spoken.length > 200 || text.length > 200)
    throw new AuditionError('此句过长或为空，请选择 200 字以内的完整短句。', 422);
  const language = ttsLangCode(lineLanguage(parseStoredLanguage(await getProjectLanguage(projectId)), text));
  const prosody = deriveProsody({ emotion, emotionTemperature });
  const demo = process.env.MOCK_ENGINES === '1';
  const estimatedCny = demo
    ? 0
    : Math.max(0.01, estimateTtsCostCny(estimateSpeechSec(spoken)), estimateTtsCostCny(0, spoken.length));
  const revision = digest([projectId, shot, speaker, text, spoken, language, emotion, prosody, demo]);
  return { shot, speaker, text, spoken, language, emotion, prosody, estimatedCny, revision, demo };
}

type Line = Awaited<ReturnType<typeof auditionLine>>;
const sampleId = (line: Line, voice: string) => 'audition-' + digest([line.revision, voice]);
export function isCatalogVoice(voice: unknown): voice is string {
  return typeof voice === 'string' && VOICE_CATALOG.some((v) => v.id === voice);
}

function parse(raw: string | null) {
  try {
    return JSON.parse(raw || 'null');
  } catch {
    return null;
  }
}
function historyRow(row: AssetRow, line: Line) {
  const saved = parse(row.data);
  if (!saved || !isCatalogVoice(saved.voice)) return null;
  if (typeof saved.revision !== 'string' || row.id !== 'audition-' + digest([saved.revision, saved.voice]))
    return null;
  const reason =
    saved.demo !== line.demo
      ? '模式变化'
      : saved.speaker !== line.speaker
        ? '角色变化'
        : saved.text !== line.text
          ? '台词变化'
          : saved.spoken !== line.spoken
            ? '读法变化'
            : saved.language !== line.language
              ? '语言变化'
              : saved.emotion !== line.emotion
                ? '情绪变化'
                : saved.revision !== line.revision
                  ? '语速或音调变化'
                  : '';
  const media = parse(row.media_urls);
  const raw = Array.isArray(media) && typeof media[0] === 'string' ? media[0] : '';
  // Keep signed provider URLs out of the cache and out of project history.
  const local = /^\/api\/serve-file\?key=[a-f0-9]{32,64}$/.test(raw);
  const demo = saved.demo && /^\/api\/mock-assets\/voice\/[A-Za-z0-9_-]+\.wav\?d=[0-9.]+$/.test(raw);
  const ready = saved.state === 'ready' && (local || demo);
  const state = ready ? 'ready' : saved.state === 'pending' ? 'pending' : 'failed';
  return {
    id: row.id,
    voice: saved.voice,
    provider: typeof saved.provider === 'string' ? saved.provider : '',
    state,
    recordedAt: row.updated_at,
    language: typeof saved.language === 'string' ? saved.language : '未知语种',
    emotion: typeof saved.emotion === 'string' ? saved.emotion : '未知情绪',
    reason,
    estimatedCny: typeof saved.estimatedCny === 'number' ? saved.estimatedCny : undefined,
    costLogged: saved.costLogged,
    audioUrl: ready ? raw : null,
  };
}
export async function auditionBoard(projectId: string, line: Line) {
  const rows = (await listAssetsByType(projectId, kind)).filter((r) => r.shot_number === line.shot);
  const all = rows
    .map((r) => historyRow(r, line))
    .filter((r) => r !== null)
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  return { line, current: all.filter((r) => !r.reason), history: all.filter((r) => r.reason).slice(0, 12) };
}

export async function existingSample(projectId: string, line: Line, voice: string) {
  const prev = await getAsset(sampleId(line, voice));
  if (!prev) return null;
  if (prev.project_id !== projectId || prev.type !== kind || prev.shot_number !== line.shot)
    throw new AuditionError('试音记录不匹配。', 409);
  const sample = historyRow(prev, line);
  if (!sample || sample.reason) throw new AuditionError('试音记录损坏，请核对。', 409);
  return sample;
}

export async function makeSample(
  projectId: string,
  userId: string,
  line: Line,
  voice: string,
  retryAt?: string,
) {
  const id = sampleId(line, voice);
  const data = { ...line, voice };
  const selection = { textLen: line.spoken.length, language: line.language, requiresEmotion: true };
  if (!line.demo && !selectProviders(selection).length)
    throw new AuditionError('没有支持此语言和情绪的语音引擎。', 422);

  // The primary key serializes identical requests across workers, not only one browser tab.
  const item = { ...data, state: 'pending', attempt: randomUUID() };
  let claimed: string;
  if (retryAt) {
    const previous = await getAsset(id);
    if (
      !previous ||
      previous.project_id !== projectId ||
      previous.type !== kind ||
      previous.updated_at !== retryAt
    )
      throw new AuditionError('试音状态已变化，请重新读取。', 409);
    const state = historyRow(previous, line)?.state;
    if (state !== 'failed' && !(state === 'pending' && Date.now() - Date.parse(retryAt) > 15 * 60 * 1000))
      throw new AuditionError('请勿重复生成。', 409);
    claimed = JSON.stringify(item);
    const change = await getDbDriver().run(
      'UPDATE project_assets SET data=?, updated_at=? WHERE id=? AND project_id=? AND updated_at=? AND data=?',
      [JSON.stringify(item), new Date().toISOString(), id, projectId, retryAt, previous.data],
    );
    if (!change.changes) throw new AuditionError('其他窗口正在试音，请刷新。', 409);
  } else {
    try {
      claimed = (
        await createAsset({
          projectId,
          type: kind,
          id,
          shotNumber: line.shot,
          name: '试音 · 镜 ' + line.shot,
          data: item,
        })
      ).data;
    } catch {
      if (await getAsset(id)) throw new AuditionError('已有试音记录，请刷新，未重复提交。', 409);
      throw new AuditionError('试音记录创建失败，未发起合成。', 503);
    }
  }

  async function finish(record: object, urls: string[]) {
    const r = await getDbDriver().run(
      'UPDATE project_assets SET data=?,media_urls=?,updated_at=? WHERE id=? AND project_id=? AND type=? AND data=?',
      [JSON.stringify(record), JSON.stringify(urls), new Date().toISOString(), id, projectId, kind, claimed],
    );
    return r.changes > 0;
  }
  let provider = '',
    costLogged = false;
  try {
    const { result } = await dispatchTTSGenerate(
      {
        text: line.spoken,
        language: line.language,
        voiceId: voice,
        emotion: line.emotion,
        speed: line.prosody.speed,
        pitch: line.prosody.pitch,
        volume: line.prosody.vol,
      },
      selection,
    );
    if (!result) throw new Error('provider');
    provider = result.provider;
    const costCny = line.demo ? 0 : estimateTtsCostCny(result.duration, line.spoken.length);
    if (!line.demo)
      costLogged = await recordCostLog({
        userId,
        projectId,
        engine: 'tts-' + provider,
        durationSec: result.duration,
        costCny,
        metadata: { kind, shotNumber: line.shot, voiceId: voice, language: line.language },
      });
    let url: string | undefined;
    if (line.demo) {
      const parsed = new URL(result.audioUrl, 'http://localhost');
      if (
        provider === 'mock-tts' &&
        /^\/api\/mock-assets\/voice\/[A-Za-z0-9_-]+\.wav$/.test(parsed.pathname) &&
        /^\?d=[0-9.]+$/.test(parsed.search)
      )
        url = parsed.pathname + parsed.search;
    } else {
      const persisted = await persistAsset(result.audioUrl, { ext: '.mp3', contentType: 'audio/mpeg' });
      if (persisted) url = '/api/serve-file?key=' + persisted.key;
    }
    if (!url) throw new Error('storage');
    if (!(await finish({ ...data, state: 'ready', provider, estimatedCny: costCny, costLogged }, [url])))
      throw new Error('history');
  } catch {
    await finish({ ...data, state: 'failed', provider, costLogged }, []);
    throw new AuditionError('未取得可重听的试音。请核对用量后再决定是否重试。', 502);
  }
}
