'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useRef, useState } from 'react';
import { documentTypes, placeLabel, locateDocument } from '@/lib/script-document';
import type { ScriptSource } from '@/types/agents';

/** Coordinates describe the adaptation source, including when an editor later rewrites the line. */
export function ShotSource({ source }: { source?: ScriptSource }) {
  const uiText = useWorkbenchText();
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
  const place = placeLabel(source.document);
  return (
    <div className="mt-1 break-words text-[11px] leading-5 opacity-80" aria-label={uiText("原稿出处")}>
      <span title={source.revision}>{uiText("原稿")} {source.revision.slice(0, 10)}</span>
      {scene ? (
        <>
          {' '}
          {uiText("· 第")} {scene} {uiText("场")}{typeof source.sceneId === 'string' && source.sceneId && <>（{source.sceneId}）</>}
        </>
      ) : (
        ' ' + uiText("· 场次待核对")
      )}
      {place ? ' · ' + place : source.document || source.kind === 'unresolved' ? ' ' + uiText("· 原稿段落待核对") : null}
      {line ? (
        <>
          {' '}
          {uiText("· 对白第")} {line}
          {source.end !== line && <>–{source.end}</>} {uiText("句")}{source.kind === 'excerpt' && uiText("（节选）")}
        </>
      ) : scene && !place ? (
        ' ' + uiText("· 仅定位到场")
      ) : null}
      {source.edited && ' ' + uiText("· 已改写，请复核原稿")}
      {place && (
        <LocalParagraph key={[source.revision, place, source.document?.line].join('/')} source={source} />
      )}
    </div>
  );
}

function LocalParagraph({ source }: { source: ScriptSource }) {
  const uiText = useWorkbenchText();
  const token = useRef(0);
  const [result, setResult] = useState<{ paragraph?: string; message?: string }>({});
  async function locate(file?: File) {
    const id = ++token.current;
    if (!file) {
      setResult({});
      return;
    }
    setResult({ message: '正在核对版本…' });
    try {
      const paragraph = await locateDocument(file, source);
      if (id === token.current) setResult({ paragraph });
    } catch (error) {
      if (id === token.current) setResult({ message: error instanceof Error ? error.message : '定位失败。' });
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) void locate();
      }}
      className="min-w-0"
    >
      <summary className="cursor-pointer underline">{uiText("用本地原稿定位")}</summary>
      <p>{uiText("选择当时的文本文件，核对版本并显示原段。文件留在浏览器。")}</p>
      <input
        type="file"
        aria-label={uiText("核对本地原稿")}
        accept={documentTypes}
        className="block w-full min-w-0"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          void locate(file);
        }}
      />
      <div role="status" className="[overflow-wrap:anywhere]">
        {result.message}
        {result.paragraph && (
          <blockquote className="border-l-2 border-amber-300 pl-2">{result.paragraph}</blockquote>
        )}
      </div>
    </details>
  );
}
