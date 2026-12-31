import { nanoid } from 'nanoid';
import { ideaReady, IDEA_MIN_CHARS } from './idea-gate';
import { isProjectAspect, type VideoAspect } from './video-aspect';
import { defaultShotDuration, isShotDuration, type ShotDuration } from './shot-video-capabilities';

export interface TemplateInputs {
  idea: string;
  aspect?: VideoAspect;
  duration: ShotDuration;
  style?: string;
}
export function resolveTemplateInputs(value: unknown, preset?: string):
  { ok: true; fields: TemplateInputs } | { ok: false; error: string } {
  const source = value as Partial<TemplateInputs> | undefined;
  if (typeof source?.idea !== 'string' || !ideaReady(source.idea)) {
    return { ok: false, error: `创意或剧本必填，请输入至少 ${IDEA_MIN_CHARS} 个字符。` };
  }
  const { idea, aspect, duration = defaultShotDuration } = source;
  if (aspect !== undefined && !isProjectAspect(aspect)) return { ok: false, error: '请选择列表中的画幅。' };
  if (!isShotDuration(duration)) return { ok: false, error: '请选择支持的单镜时长。' };
  const style = typeof preset === 'string' && preset.length <= 100 ? preset : undefined;
  return { ok: true, fields: { idea, aspect, duration, style } };
}

// Only the opaque ID enters the URL. Keep the source text in this tab's JS
// context, across client navigation only. A refresh never revives an old draft.
let ready: { id: string; owner: string; fields: TemplateInputs; expires: number } | undefined;
export function stageTemplate(owner: string, fields: TemplateInputs) {
  if (!owner) throw new Error('请登录后再使用模板。');
  const checked = resolveTemplateInputs(fields, fields.style);
  if (!checked.ok) throw new Error(checked.error);
  const id = nanoid();
  ready = { id, owner, fields: checked.fields, expires: Date.now() + 60000 };
  setTimeout(() => { if (ready?.id === id) ready = undefined; }, 60000);
  return id;
}

export function receiveTemplate(id: string, owner: string) {
  if (!ready || id !== ready.id) return;
  const value = ready;
  ready = undefined;
  if (value.owner === owner && owner && Date.now() < value.expires) {
    const checked = resolveTemplateInputs(value.fields, value.fields.style);
    if (checked.ok) return checked.fields;
  }
}
