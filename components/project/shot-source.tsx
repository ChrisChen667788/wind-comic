import type { ScriptSource } from '@/types/agents';

/** Coordinates describe the adaptation source, including when an editor later rewrites the line. */
export function ShotSource({ source }: { source?: ScriptSource }) {
  if (!source || typeof source.revision !== 'string' || !/^[a-f0-9]{64}$/.test(source.revision)) return null;
  const scene = Number.isSafeInteger(source.scene) && source.scene! > 0 ? source.scene : null;
  const line =
    scene &&
    Number.isSafeInteger(source.start) &&
    source.start! > 0 &&
    Number.isSafeInteger(source.end) &&
    source.end! >= source.start!
      ? source.start
      : null;
  return (
    <div className="mt-1 break-words text-[11px] leading-5 opacity-80" aria-label="原稿出处">
      <span title={source.revision}>原稿 {source.revision.slice(0, 10)}</span>
      {scene ? (
        <>
          {' '}
          · 第 {scene} 场{typeof source.sceneId === 'string' && source.sceneId && <>（{source.sceneId}）</>}
        </>
      ) : (
        ' · 场次待核对'
      )}
      {line ? (
        <>
          {' '}
          · 对白第 {line}
          {source.end !== line && <>–{source.end}</>} 句{source.kind === 'excerpt' && '（节选）'}
        </>
      ) : scene ? (
        ' · 仅定位到场'
      ) : null}
      {source.edited && ' · 已改写，请复核原稿'}
    </div>
  );
}
