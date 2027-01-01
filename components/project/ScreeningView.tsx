'use client';
import type { Screening } from '@/lib/screening';

export function ScreeningView({ screening }: { screening: Screening }) {
  return (
    <section className="space-y-3" aria-label="受邀者所见">
      <header>
        <h2 className="text-base font-semibold">
          {screening.episode ? '第 ' + screening.episode + ' 集' : '独立项目'} · {screening.clips.length} 镜
        </h2>
        {screening.watermark ? (
          <p className="my-1 break-words text-xs text-amber-200">
            审片水印 {screening.watermark} · 画面时间为 UTC
          </p>
        ) : (
          <p className="my-1 text-xs text-amber-200">旧版预览，未嵌入审片水印</p>
        )}
        <p className="text-xs text-white/70">
          本地时间有效至 {new Date(screening.expires).toLocaleString('zh-CN')}
        </p>
      </header>
      {screening.clips.map((c) => (
        <figure key={c.shot} className="space-y-1">
          <figcaption className="text-sm">
            镜头 {c.shot} · 版本 {c.version}
          </figcaption>
          <video
            controls
            playsInline
            controlsList="nodownload"
            preload="metadata"
            aria-label={'镜头 ' + c.shot}
            className="w-full max-h-[55vh] rounded-md bg-black"
            src={'data:video/mp4;base64,' + c.video}
          />
        </figure>
      ))}
    </section>
  );
}
