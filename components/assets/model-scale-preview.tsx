'use client';
import { useState } from 'react';
import { calibrateModel, modelUnits, type ModelUnit } from '@/lib/model-units';
import { MODEL_CATEGORIES, type StageModel, type ModelCategory } from '@/lib/stage-models';
import type { inspectModel } from '@/lib/model-inspection';
import type { GlbStats } from '@/lib/glb';

export type ScalePreview = {
  original?: StageModel;
  inspection: ReturnType<typeof inspectModel>;
  file: File;
  bounds: Pick<GlbStats, 'min' | 'max'>;
  category: ModelCategory;
};
export function ModelScalePreview({
  preview,
  busy,
  cancel,
  confirm,
}: {
  preview: ScalePreview;
  busy: boolean;
  cancel: () => void;
  confirm: (unit: ModelUnit, yaw: number) => void;
}) {
  const { inspection } = preview;
  const [unit, setUnit] = useState<ModelUnit>('auto');
  const [yaw, setYaw] = useState(preview.original?.yawOffsetDeg ?? 0);
  const result = calibrateModel(preview.bounds, preview.category, unit);
  const size = result?.size;
  const scale = size ? 94 / Math.max(size.w, size.h, size.d) : 0;
  const w = (size?.w ?? 0) * scale,
    h = (size?.h ?? 0) * scale,
    depth = (size?.d ?? 0) * scale * 0.36;
  const x = 148 - (w + depth) / 2,
    y = 144;
  const list = 'min-w-0 rounded border border-white/20 bg-zinc-900 p-1.5 text-white';
  return (
    <fieldset
      aria-label="模型导入预览"
      disabled={busy}
      className="min-w-0 space-y-2 rounded-lg border border-[var(--cinema-border)] p-3 text-xs"
    >
      <legend>模型导入预览</legend>
      <p className="break-all">
        {preview.file.name} · {MODEL_CATEGORIES[preview.category]}
      </p>
      {preview.original && (
        <section aria-label="修订差异" className="space-y-1 rounded border border-amber-300/30 p-2">
          <p>原模型 · {preview.original.name}</p>
          <p>
            {preview.original.triangles} 面 → {inspection.triangles} 面 · 正面修正{' '}
            {preview.original.yawOffsetDeg}° → {yaw}°
          </p>
          {size &&
            (['w', 'h', 'd'] as const).map((axis) => (
              <p key={axis}>
                {{ w: '宽', h: '高', d: '深' }[axis]} {preview.original!.size[axis]} 米 → {size[axis]} 米
              </p>
            ))}
          <p>新文件单独入库，已有镜头保留原档。已入库的相同文件沿用现有设置。</p>
        </section>
      )}
      <section className="space-y-1 rounded bg-white/5 p-2" aria-label="模型几何检查">
        <p>
          {inspection.triangles.toLocaleString('zh-CN')} 个三角面 · {inspection.materials} 个材质 ·{' '}
          {inspection.images} 张图片
        </p>
        <p>{inspection.fileSize} · 外部资源 0 项</p>
        <p className="font-medium">移动端预览风险{inspection.risk}</p>
        {inspection.tips.length > 0 && (
          <ul className="list-disc pl-4">
            {inspection.tips.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        )}
        <p className="opacity-75">按单个模型估算。实际流畅度还受设备、贴图尺寸和同场模型数量影响。</p>
      </section>
      <div className="flex flex-wrap gap-2">
        <label>
          文件单位{' '}
          <select className={list} value={unit} onChange={(e) => setUnit(e.target.value as ModelUnit)}>
            {Object.entries(modelUnits).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          正面修正{' '}
          <select className={list} value={yaw} onChange={(e) => setYaw(Number(e.target.value))}>
            {[0, 90, 180, 270].map((n) => (
              <option key={n} value={n}>
                {n}°
              </option>
            ))}
          </select>
        </label>
      </div>
      {size ? (
        <>
          <svg
            role="img"
            aria-label="包围盒与地面示意图"
            viewBox="0 0 300 180"
            className="mx-auto w-full max-w-xs rounded bg-zinc-950 text-zinc-300"
          >
            <path d="M12 144H287 M24 144L67 101 M24 144V58" stroke="currentColor" fill="none" />
            <g fill="currentColor" fontSize="11">
              <text x="12" y="49">
                Y 高
              </text>
              <text x="255" y="136">
                X 宽
              </text>
              <text x="51" y="93">
                Z 深
              </text>
              <text x="105" y="164">
                地面 Y = 0 m
              </text>
            </g>
            <g stroke="#ffcf82" strokeWidth="1.4" fill="#f3b44e" fillOpacity=".22">
              <rect x={x} y={y - h} width={w} height={h} />
              <path
                d={`M${x},${y - h} l${depth},${-depth} h${w} l${-depth},${depth} v${h} l${depth},${-depth} v${-h}`}
              />
            </g>
          </svg>
          <p aria-live="polite">
            宽 {size.w} 米 · 高 {size.h} 米 · 深 {size.d} 米
          </p>
          <p>
            以底面中心为锚点，原坐标最低点 Y = {Number(preview.bounds.min[1].toFixed(4))}，放置时对齐地面。GLB
            使用 Y 轴向上。
          </p>
        </>
      ) : (
        <p role="alert">换算后尺寸无效或超过 300 米，请检查文件单位。</p>
      )}
      <p>同一文件已入库时沿用原设置，可在模型编辑中调整。</p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="rounded bg-amber-200 px-3 py-2 text-zinc-950 disabled:opacity-50"
          disabled={!result}
          onClick={() => confirm(unit, yaw)}
        >
          确认入库
        </button>
        <button type="button" onClick={cancel} className="underline">
          取消导入
        </button>
      </div>
    </fieldset>
  );
}
