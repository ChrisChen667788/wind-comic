'use client';

import { useState } from 'react';
import { isVideoProfile, profileType, type VideoCandidate } from '@/lib/video-profile';

function details(c: VideoCandidate) {
  const duration = c.range
    ? c.range.join('–') + ' 秒'
    : c.durations?.length
      ? c.durations.join(' / ') + ' 秒'
      : null;
  const specs = c.resolutions
    ? (c.selected || '当前设置不匹配') + ' · 可选 ' + c.resolutions.join(' / ')
    : c.selected || '待核实';
  const rates = !c.price
    ? '未知'
    : c.price.basis === 'listPerMillion'
      ? '内置价目 ¥' + c.price.cny + ' / 百万输出 token（无视频输入）'
      : '标准档预算估算 ¥' + c.price.cny + ' / 秒';
  return [
    ['时长', (duration || '待核实') + (c.limit ? ' · 插件上限 ' + c.limit + ' 秒' : '')],
    [
      '画幅',
      c.followFrame
        ? '跟随首帧'
        : c.ratios?.map((r) => (r === 'adaptive' ? '跟随首帧' : r)).join(' / ') || '待核实',
    ],
    ['分辨率', specs],
    ['费用依据', rates],
  ];
}

export function VideoProfilePanel({ assets }: { assets: readonly { type: string; data?: unknown }[] }) {
  const [run, select] = useState('');
  const history = assets
    .filter((a) => a.type === profileType)
    .map((a) => a.data)
    .filter(isVideoProfile)
    .sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt));
  const profile = history.find((p) => p.run === run) || history[0];
  if (!profile) return <p className="text-sm text-muted-foreground">本项目没有可用的开机视频参数记录。</p>;
  return (
    <section aria-label="开机视频参数" className="space-y-3 rounded-xl border p-4 text-sm">
      <h3 className="font-semibold">开机视频参数</h3>
      <label className="block space-y-1">
        开机记录
        <select
          className="block w-full max-w-sm rounded-md border bg-background p-2"
          value={profile.run}
          onChange={(e) => select(e.target.value)}
        >
          {history.map((p, i) => (
            <option key={p.run} value={p.run}>
              第 {history.length - i} 次 · {new Date(p.checkedAt).toLocaleString('zh-CN')}
            </option>
          ))}
        </select>
      </label>
      <p>
        每镜目标 {profile.seconds} 秒 · {profile.aspect || '自动画幅'} ·{' '}
        {profile.subject ? '含角色参考' : '仅首帧'}
      </p>
      <p className="text-xs text-muted-foreground">
        以下为开机时的候选顺序。逐镜可能改用其他型号，实际费用请核对用量与账单。
      </p>
      {!profile.candidates.length && <p>当时没有匹配的首选插件。</p>}
      <ol className="grid gap-3 xl:grid-cols-2">
        {profile.candidates.map((c, i) => (
          <li key={i} className="min-w-0 rounded-lg bg-muted/40 p-3 [overflow-wrap:anywhere]">
            <h4 className="mb-2 font-medium">
              {i + 1}. {c.provider} · {c.model || '型号待核实'}
            </h4>
            <dl className="grid grid-cols-[4em_minmax(0,1fr)] gap-1 text-xs leading-5">
              {details(c).map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ol>
    </section>
  );
}
