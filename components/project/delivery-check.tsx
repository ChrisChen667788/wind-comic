'use client';
import { useState } from 'react';
import { sampleDelivery, parseInspectionPlan } from '@/lib/delivery-inspection';
import { rates, type EditRate } from '@/lib/edit-timebase';

export function DeliveryCheck() {
  const [form, set] = useState({
    width: '1280',
    height: '720',
    frames: '96',
    rate: '24/1' as EditRate,
    channels: '2',
    cuts: '',
    subtitles: '0',
  });
  const [notice, note] = useState('');
  const input = 'min-h-10 min-w-0 w-full rounded border border-white/20 bg-zinc-900 px-2 text-white';
  const fields = {
    width: '宽度',
    height: '高度',
    frames: '总帧数',
    channels: '声道数（静音无轨填 0）',
    subtitles: 'SRT 条数（无字幕填 0）',
  } as const;
  function update(key: string, value: string) {
    set((prev) => ({ ...prev, [key]: value }));
    note('');
  }
  function download() {
    try {
      const count = Number(form.subtitles);
      if (Object.keys(fields).some((k) => !/^\d+$/.test(form[k as keyof typeof fields]))) throw Error();
      const cuts = form.cuts.trim()
        ? form.cuts.split(/[,，]/).map((s) => (/^\d+$/.test(s.trim()) ? Number(s) : NaN))
        : [];
      const plan = parseInspectionPlan({
        ...sampleDelivery,
        width: Number(form.width),
        height: Number(form.height),
        rate: form.rate,
        frames: Number(form.frames),
        channels: Number(form.channels),
        cuts,
        captions: count ? [{ file: 'captions.srt', count }] : [],
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(plan, null, 2) + '\n'], { type: 'application/json' }),
      );
      a.download = 'delivery.json';
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      note('已准备清单。请在本机运行命令读取成片。');
    } catch {
      note('请检查偶数宽高、帧数、声道数和字幕条数。切点须严格递增且位于片内。');
    }
  }
  return (
    <details className="min-w-0 space-y-2 rounded-lg border border-white/15 p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer font-semibold">交付前逐帧检查</summary>
      <p>
        按交付要求填写预期值，初始值仅为示例。仅检查本机 MP4，最长 120 秒、3,600 帧、单条音轨最多 8
        声道。命令在装好开发依赖的源码目录运行。
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label>
          帧率
          <select
            aria-label="验收帧率"
            value={form.rate}
            className={input}
            onChange={(e) => update('rate', e.target.value)}
          >
            {Object.entries(rates).map(([id, label]) => (
              <option key={id} value={id}>
                {label} fps · {id}
              </option>
            ))}
          </select>
        </label>
        {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
          <label key={k}>
            {fields[k]}
            <input
              className={input}
              value={form[k]}
              inputMode="numeric"
              onChange={(e) => update(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      <label className="block">
        硬切后首帧（可选）
        <input
          className={input}
          value={form.cuts}
          onChange={(e) => update('cuts', e.target.value)}
          placeholder="例如 24，48，72"
        />
      </label>
      <p>第一帧记作 0。只填写画面明显变化的硬切，叠化请留空。计划内黑场可在清单中另行标注。</p>
      <button type="button" className="min-h-10 rounded-lg border border-white/20 px-3" onClick={download}>
        下载验收清单
      </button>
      {notice && (
        <p role="status" className="text-cyan-200">
          {notice}
        </p>
      )}
      <p>把清单、film.mp4 和需要的 captions.srt 放入同一私有文件夹。请用实际路径替换下方示例。</p>
      <code className="block break-all rounded bg-black/30 p-2">
        node --import tsx scripts/check-delivery.ts /私有目录/delivery.json
      </code>
      <p>命令只写新报告，不会更改成片。近黑和切点提示需要人工复核。外挂字幕检查仅核对格式、条数和时间。</p>
    </details>
  );
}
