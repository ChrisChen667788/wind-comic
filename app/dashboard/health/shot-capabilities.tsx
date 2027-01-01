'use client';

import { useState, useEffect } from 'react';
import { defaultShotDuration, shotDurations, type VideoReadiness } from '@/lib/shot-video-capabilities';

import { VideoTrialsPanel } from './video-trials-panel';

const words = {
  'zh-CN': [
    '视频镜头候选引擎',
    '首帧',
    '角色和首帧',
    '首尾帧',
    '角色和首尾帧',
    '默认',
    '暂无匹配',
    '演示模式',
    '传统引擎',
    '无法读取，请重试',
    '正在读取',
    '仅按配置筛选，未发起生成。',
  ],
  'zh-TW': [
    '影片鏡頭候選引擎',
    '首幀',
    '角色和首幀',
    '首尾幀',
    '角色和首尾幀',
    '預設',
    '暫無匹配',
    '示範模式',
    '傳統引擎',
    '無法讀取，請重試',
    '讀取中',
    '僅依設定篩選，尚未產生影片。',
  ],
  en: [
    'Video engine candidates',
    'First frame',
    'Subject + first',
    'First + last',
    'Subject + both',
    'Default',
    'No match',
    'Demo mode',
    'Legacy engines',
    'Could not load. Retry.',
    'Loading',
    'Based on configuration. No generation request sent.',
  ],
  ja: [
    '動画エンジン候補',
    '開始フレーム',
    '人物と開始',
    '開始と終了',
    '人物と両端',
    '既定',
    '候補なし',
    'デモモード',
    '従来のエンジン',
    '再試行してください',
    '読み込み中',
    '設定に基づく候補です。生成は行いません。',
  ],
  ko: [
    '동영상 엔진 후보',
    '시작 프레임',
    '인물과 시작',
    '시작과 끝',
    '인물과 양쪽',
    '기본값',
    '후보 없음',
    '데모 모드',
    '기존 엔진',
    '다시 시도하세요',
    '불러오는 중',
    '설정 기반 후보입니다. 생성 요청을 보내지 않습니다.',
  ],
  ru: [
    'Видеодвижки',
    'Первый кадр',
    'Персонаж и начало',
    'Начало и конец',
    'Персонаж и оба кадра',
    'По умолчанию',
    'Нет совпадений',
    'Деморежим',
    'Прежние движки',
    'Ошибка. Повторите попытку.',
    'Загрузка',
    'Отбор по настройкам. Запросы генерации не отправляются.',
  ],
};

export function ShotCapabilitiesPanel({ locale, refresh }: { locale: string; refresh: object }) {
  const t = words[locale as keyof typeof words] ?? words.en;
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<VideoReadiness | null>();
  useEffect(() => {
    setResult(undefined);
    if (!open) return;
    const controller = new AbortController();
    fetch('/api/runtime/readiness', { cache: 'no-store', signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!controller.signal.aborted) setResult(d);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult(null);
      });
    return () => controller.abort();
  }, [open, refresh]);

  return (
    <details
      className="rounded-xl border border-white/10 p-4 mt-4"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm">{t[0]}</summary>
      <p className="mt-2 text-xs text-white/70" role="status">
        {result === undefined
          ? t[10]
          : result?.videoPriority === 'demo'
            ? t[7]
            : result?.videoPriority === 'legacy'
              ? t[8]
              : result?.shotCapabilities
                ? t[11]
                : t[9]}
      </p>
      {result?.shotCapabilities && (
        <div className="grid gap-4 mt-3 sm:grid-cols-3">
          {shotDurations.map((duration) => (
            <section key={duration} className="min-w-0">
              <h3 className="text-sm text-amber-300">
                {duration} {duration === defaultShotDuration && t[5]}
              </h3>
              <dl className="text-xs">
                {(['first', 'subject', 'last', 'subjectLast'] as const).map((k, i) => (
                  <div key={k} className="mt-2">
                    <dt className="text-white/70">{t[i + 1]}</dt>
                    <dd className="break-words">
                      {result.shotCapabilities?.[duration]?.[k]?.join(' → ') || t[6]}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      )}
      {result?.shotCapabilities && result.videoPriority !== 'demo' && result.videoPriority !== 'legacy' && (
        <VideoTrialsPanel data={result} locale={locale} />
      )}
    </details>
  );
}
