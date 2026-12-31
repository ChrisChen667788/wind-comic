'use client';

import { useRef, useState } from 'react';
import { OmniCast } from './omni-cast';
import { getToken } from '@/lib/auth';

const sample = 'A small yellow paper boat floats down a quiet canal in the early morning light.';
const endpoint = '/api/tools/video-compare';
const model = 'kling-4.0';

export function OmniCheck({ zh }: { zh: boolean }) {
  const [status, setStatus] = useState<'idle' | 'ready' | 'missing' | 'unknown' | 'error' | 'done'>('idle');
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clip, setClip] = useState('');
  const [aspect, setAspect] = useState('9:16');
  const active = useRef(false);
  const t = (cn: string, en: string) => zh ? cn : en;
  const notice = {
    idle: '',
    ready: t('专用配置已填写。账号权限、额度和画质尚未验证。', 'Configured. Access, credits and quality are unverified.'),
    missing: t('请检查演示模式或配置 KLING_OMNI_API_KEY。旧网关配置不用于本次试拍。', 'Check demo mode and KLING_OMNI_API_KEY. Legacy gateway credentials are separate.'),
    unknown: t('未能确认结果。请先查看上游任务及费用，避免重复提交。', 'Result unconfirmed. Check provider tasks and charges before retrying.'),
    error: t('无法读取本机配置，请确认管理员权限。', 'Could not read local configuration. Check admin access.'),
    done: t('已取回试片。费用请以各平台账单为准。', 'Sample received. Check each provider’s billing records for charges.'),
  };

  async function run(submit: boolean) {
    if (active.current || (submit && status !== 'ready')) return;
    if (submit && !window.confirm(t(
      '将用下方固定示例生成一张首帧和一条 5 秒可灵视频，两项均可能收费。确认提交？',
      'Generate one image and a 5-second Kling video with the fixed example? Both operations may incur charges.',
    ))) return;
    active.current = true;
    setBusy(true);
    setClip('');
    try {
      const token = getToken();
      const headers = new Headers();
      if (token) headers.set('Authorization', 'Bearer ' + token);
      if (submit) {
        headers.set('Content-Type', 'application/json');
        headers.set('X-Confirm-Paid-Probes', 'yes');
      }
      const response = await fetch(endpoint, {
        method: submit ? 'POST' : 'GET', cache: 'no-store', headers,
        ...(submit ? { body: JSON.stringify({ providers: [model], aspect, idea: sample }) } : {}),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!submit) {
        setStatus(data.model === model && data.configured === true && data.demo === false ? 'ready' : 'missing');
        return;
      }
      const result = data.results?.[0];
      if (result?.provider !== model || result.ok !== true || typeof result.videoUrl !== 'string' ||
          !/^(?:https:\/\/|\/(?!\/))/.test(result.videoUrl)) throw Error();
      setClip(result.videoUrl);
      setStatus('done');
    } catch {
      setStatus(submit ? 'unknown' : 'error');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return <section className="mt-5 rounded-2xl border border-white/10 p-4 text-sm" aria-label={t('可灵 4.0 试拍', 'Kling 4.0 test shot')}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-semibold">{t('可灵 4.0 单镜试拍', 'Kling 4.0 test shot')}</h3>
      {!custom && <button type="button" disabled={busy} className="cinema-btn" onClick={() => run(false)}>
        {t('检查本机配置（免费）', 'Check local setup (free)')}
      </button>}
    </div>
    {!custom && <p className="mt-2 text-xs leading-5 opacity-80">{t('检查只读取配置。可试拍固定示例，或自选首帧与角色。两种方式都不修改默认引擎。', 'Setup checks only read settings. Try the sample or choose a frame and characters. Your default engine is unchanged.')}</p>}
    <p role="status" className="mt-2 break-words">{busy ? t('处理中…', 'Working…') : notice[status]}</p>
    {custom && <OmniCast zh={zh} onClose={() => setCustom(false)} onPending={setBusy} />}
    {!custom && status === 'ready' && <div className="mt-3 space-y-3 rounded-xl bg-white/5 p-3">
      <p>{t('固定示例 · 晨光里，一只黄色纸船沿安静的运河漂流。', sample)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <label>{t('画幅', 'Aspect ratio')} <select className="cinema-input" value={aspect} disabled={busy} onChange={e => setAspect(e.target.value)}>
          {['9:16', '16:9', '1:1'].map(a => <option key={a}>{a}</option>)}
        </select></label>
        <span>720p · 5s</span>
        <button type="button" className="cinema-btn" disabled={busy} onClick={() => run(true)}>
          {t('生成首帧和视频（可能收费）', 'Generate image and video (may incur charges)')}
        </button>
      </div>
      <button type="button" className="cinema-btn" disabled={busy} onClick={() => setCustom(true)}>
        {t('自选首帧与角色主体', 'Choose a frame and character elements')}
      </button>
    </div>}
    {clip && <video className="mt-3 max-h-96 w-full" src={clip} controls playsInline preload="none" />}
  </section>;
}
