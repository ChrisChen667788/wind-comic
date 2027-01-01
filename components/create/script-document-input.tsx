'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useRef, useState } from 'react';
import { documentTypes, readDocument, placeLabel } from '@/lib/script-document';

type Draft = Awaited<ReturnType<typeof readDocument>> & { before: string };

export function ScriptDocumentInput({ current, apply }: { current: string; apply: (text: string) => void }) {
  const uiText = useWorkbenchText();
  const serial = useRef(0);
  const [draft, setDraft] = useState<Draft>();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  async function preview(file?: File) {
    const token = ++serial.current;
    setPending(!!file);
    setDraft(undefined);
    setMessage('');
    if (!file) return;
    try {
      const result = await readDocument(file);
      if (token === serial.current) setDraft({ ...result, before: current });
    } catch (error) {
      if (token === serial.current)
        setMessage(error instanceof Error ? error.message : '提取失败，请重新选择。');
    } finally {
      if (token === serial.current) setPending(false);
    }
  }
  return (
    <details className="mt-2 min-w-0 rounded-lg border border-white/10 p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer">{uiText("从本地文稿导入")}</summary>
      <p className="my-2">
        {uiText("支持 UTF-8 的 TXT、Markdown、Fountain，按纯文本读取。每个非空行算一段。换页符和 Fountain 分页线显示为「[[分页]]」。")}
      </p>
      <p className="mb-2">
        {uiText("预览留在浏览器。采用后进入「保留全文」，正文随创作请求提交。改稿后以提交版本定位。")}
      </p>
      <input
        aria-label={uiText("选择本地原稿")}
        className="block w-full min-w-0 text-xs"
        type="file"
        accept={documentTypes}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          void preview(file);
        }}
      />
      <div role="status" className="mt-2 text-amber-200">
        {pending ? uiText("正在读取…") : message}
        {draft &&
          (current !== draft.before ? (
            uiText("编辑区已变化，请重新选择文稿。")
          ) : (
            <>
              {draft.entries.length} {uiText("段 ·")} {draft.pages ? draft.pages + ' 页（含空页）' : uiText("无分页信息")}
            </>
          ))}
      </div>
      {draft && (
        <>
          <ol className="mt-2 max-h-48 overflow-y-auto break-words [overflow-wrap:anywhere]">
            {draft.entries.map(({ place, raw }) => (
              <li key={place.line} className="border-t border-white/10 py-1">
                <span className="mr-2 opacity-75">{placeLabel(place)}</span>
                {raw}
              </li>
            ))}
          </ol>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-9 rounded border border-amber-300/60 px-2 text-amber-200 disabled:opacity-40"
              disabled={current !== draft.before}
              onClick={() => {
                if (current !== draft.before) return;
                apply(draft.text);
                void preview();
                setMessage('已采用。请在下方核对逐镜文本。');
              }}
            >
              {current ? uiText("用文稿替换编辑区") : uiText("采用这份文稿")}
            </button>
            <button
              type="button"
              className="min-h-9 rounded border border-white/20 px-2"
              onClick={() => void preview()}
            >
              {uiText("取消")}
            </button>
          </div>
        </>
      )}
    </details>
  );
}
