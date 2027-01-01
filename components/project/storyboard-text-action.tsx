'use client';

import { useState } from 'react';
import { textAction, type FrameChoice, type TextPurpose } from '@/lib/storyboard-text-purpose';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function drawWordmark(text: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 240px sans-serif';
  const width = ctx.measureText(text).width;
  if (width > 1920) ctx.font = 'bold ' + Math.floor(240 * 1920 / width) + 'px sans-serif';
  ctx.fillText(text, 1024, 192, 1920);
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
}

export function StoryboardTextAction({ purpose, value, select, edit, choice, disabled, shot }: {
  purpose: TextPurpose; value: string; select: (purpose: TextPurpose) => void; edit: (text: string) => void;
  choice?: FrameChoice; disabled: boolean; shot: number;
}) {
  const [error, setError] = useState('');
  const reason = textAction(purpose, value, choice).reason;
  const local = purpose === 'subtitle' || purpose === 'logo';
  const tooLong = purpose === 'logo' && [...value.trim()].length > 32;
  return <fieldset disabled={disabled} className="cinema-card p-3 space-y-2 text-xs min-w-0">
    <label className="block">文字用途
      <select className="cinema-input block mt-1 w-full" value={purpose}
        onChange={e => { select(e.target.value as TextPurpose); setError(''); }}>
        <option value="none">不添加文字</option>
        <option value="frame">画面内文字 · 招牌或字卡</option>
        <option value="subtitle">字幕 · 后期对时</option>
        <option value="logo">品牌字标 · 透明叠图</option>
      </select>
    </label>
    {purpose !== 'none' && <>
      <label className="block">确切文字 · 最长 160 字符
        <input className="cinema-input block mt-1 w-full" maxLength={160} value={value}
          placeholder="例如 风雨茶馆" onChange={e => { edit(e.target.value); setError(''); }}/>
      </label>
      <p role="status" className="leading-relaxed">{reason}</p>
      {purpose === 'frame' && choice?.engine && <p>只请求上述引擎一次。请在镜头描述里说明文字位置，出图后逐字核对。</p>}
      {tooLong && <p role="alert">字标最多 32 个字，请缩短。</p>}
      {local && <button type="button" className="cinema-btn disabled:opacity-50" disabled={!value.trim() || tooLong}
        onClick={async () => {
          if (purpose === 'subtitle') return download(new Blob([value], { type: 'text/plain;charset=utf-8' }), 'shot-' + shot + '.txt');
          const image = await drawWordmark(value.trim());
          if (image) download(image, 'wordmark-' + shot + '.png');
          else setError('无法导出字标，请检查浏览器是否支持画布。');
        }}>{purpose === 'subtitle' ? '导出字幕文字' : '导出透明字标'}</button>}
      {error && <p role="alert">{error}</p>}
    </>}
  </fieldset>;
}
