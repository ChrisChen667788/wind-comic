'use client';
import { useState } from 'react';
import { type LipTarget, type LipApproval, matchesApproval } from '@/lib/lip-targets';
import { AssetRightsDialog } from './asset-rights-dialog';

export function LipTargetReview({
  projectId,
  targets,
  approvals,
  change,
  refresh,
  select,
  canSpend,
}: {
  projectId: string;
  targets: LipTarget[];
  approvals: LipApproval[];
  change: (a: LipApproval[]) => void;
  refresh: () => void;
  select: (shot: number) => void;
  canSpend: boolean;
}) {
  const [rights, setRights] = useState(false);
  const seconds = (ms: number) => (ms / 1000).toFixed(3);
  return (
    <section
      aria-label="声画对齐检查"
      className="min-w-0 my-3 rounded-lg border border-white/15 p-3 text-xs text-white/80"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold text-white mr-auto">
          声画对齐检查 · 已确认 {approvals.length} / {targets.length}
        </h4>
        <button type="button" className="cinema-btn" onClick={() => setRights(true)}>
          素材授权
        </button>
        <button type="button" className="cinema-btn" onClick={refresh}>
          重新读取并清空确认
        </button>
      </div>
      <p className="my-2 text-white/65">
        请对照台词、分镜和录音，确认画面中只有说话人的脸清晰可见。时段来自剧本和配音记录。点镜号可测量口型轨和音频的偏差。
      </p>
      {!canSpend && <p>仅制片人可以确认并发起渲染。</p>}
      <ul className="max-h-96 overflow-y-auto divide-y divide-white/10">
        {targets.map((t, i) => {
          const checked = approvals.some((a) => matchesApproval(t, a));
          return (
            <li key={t.revision + i} className="py-3 flex flex-wrap gap-3 items-start">
              {t.face && (
                <img
                  alt={'镜 ' + t.shot + ' 分镜'}
                  src={t.face}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="max-h-28 max-w-full w-28 object-contain rounded"
                />
              )}
              <div className="min-w-0 flex-1 basis-52 space-y-1.5 break-words">
                <div className="flex flex-wrap gap-2 items-center">
                  <button
                    className="underline underline-offset-2"
                    type="button"
                    onClick={() => select(t.shot)}
                  >
                    镜 {t.shot} · {t.speaker || '说话人待定'}
                  </button>
                  <b>{t.view}</b>
                </div>
                <p className="text-white/90 break-all">「{t.text}」</p>
                <p className="tabular-nums">
                  镜头 {seconds(t.startMs)}–{seconds(t.endMs)} s{' '}
                  {t.audioEndMs != null && (
                    <>
                      {' '}
                      · 对白 {seconds(t.entryMs)}–{seconds(t.audioEndMs)} s
                    </>
                  )}
                </p>
                {t.audio && (
                  <audio
                    className="max-w-full h-8"
                    controls
                    preload="none"
                    src={t.audio}
                    aria-label={'镜 ' + t.shot + ' 配音'}
                  />
                )}
                {t.problems.length ? (
                  <p className="text-amber-200">{t.problems.join(' ')}</p>
                ) : (
                  <label className="flex gap-2 items-start cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canSpend}
                      checked={checked}
                      onChange={(e) =>
                        change(
                          e.target.checked
                            ? [
                                ...approvals,
                                {
                                  shot: t.shot,
                                  speaker: t.speaker,
                                  revision: t.revision,
                                  singleFace: true,
                                  allowSend: true,
                                },
                              ]
                            : approvals.filter((a) => a.shot !== t.shot),
                        )
                      }
                    />
                    <span>确认仅有 {t.speaker} 的脸清晰可见，已获准将本镜分镜和配音发送给口型引擎</span>
                  </label>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {rights && (
        <AssetRightsDialog
          projectId={projectId}
          close={() => {
            setRights(false);
            refresh();
          }}
        />
      )}
    </section>
  );
}
