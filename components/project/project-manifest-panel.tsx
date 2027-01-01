'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useEffect, useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import { maxManifestBytes, previewManifest, type ProjectManifest } from '@/lib/portable-manifest';

import { ManifestIssues } from './manifest-issues';

export function ProjectManifestPanel({projectId}:{projectId:string}) {
  const uiText = useWorkbenchText();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [checked,setChecked]=useState<ProjectManifest>();
  const [download,setDownload]=useState<ProjectManifest>();
  const current=useRef<AbortController | null>(null);
  useEffect(()=>()=>current.current?.abort(),[]);
  async function read(file?:File) {
    current.current?.abort();
    const active=current.current=new AbortController();
    setBusy(true);
    setMessage('');
    setDownload(undefined);
    setChecked(undefined);
    try {
      let raw:string;
      if (file) {
        if (file.size>maxManifestBytes) { setMessage('文件超过 4 MiB，未读取。'); return; }
        raw=await file.text();
      } else {
        const token=getToken();
        const response=await fetch('/api/projects/'+encodeURIComponent(projectId)+'/manifest',{
          signal:active.signal,cache:'no-store',headers:{'X-Wind-Manifest-Version':'2',...(token?{Authorization:'Bearer '+token}:{})},
        });
        if (active.signal.aborted) return;
        if (!response.ok) {
          setMessage(response.status===413?'素材过多，未生成清单。':
            [401,403].includes(response.status)?'请确认已登录且有权查看此项目。':'读取项目清单失败，请重试。');
          return;
        }
        raw=await response.text();
      }
      if (active.signal.aborted) return;
      const parsed=JSON.parse(raw);
      const check=previewManifest(parsed);
      if (check.status==='unsupported') { setMessage('此格式版本暂不支持。原文件已保留，项目未更改。');return; }
      if (check.status==='invalid') { setMessage('清单格式不正确，项目未更改。');return; }
      const {counts:c}=check;
      setMessage('格式 v'+check.version+' · '+check.assets+' 条素材 · '+check.files+' 个文件引用。'+
        '含摘要 '+c.ready+'，外链 '+c.external+'，缺失或无效 '+(c.invalid+c.unavailable)+'，超过扫描上限 '+c.deferred+'。'+
        (file?'仅检查清单结构，未核验文件内容。':'未更改项目。'));
      setChecked(parsed);
      if (!file) setDownload(parsed);
    } catch {
      if (!active.signal.aborted) setMessage(file?'文件无法读取，项目未更改。':'读取项目清单失败，请重试。');
    } finally { if (!active.signal.aborted) setBusy(false); }
  }
  function save(legacy = false) {
    if (!download) return;
    const contents = legacy ? {format:download.format,version:1,assets:download.assets} : download;
    const url=URL.createObjectURL(new Blob([JSON.stringify(contents)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;
    link.download=legacy?'wind-comic-manifest-v1.json':'wind-comic-manifest.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  return <details className="border-t border-white/10 mt-2 pt-2 px-1 text-xs leading-relaxed">
    <summary className="cursor-pointer py-1">{uiText("项目交接清单")}</summary>
    <p className="opacity-70">{uiText("只读预演。v2 含文件与时间线字幕摘要，不含原片、正文或地址。")}</p>
    <div className="flex flex-wrap gap-2 my-2">
      <button type="button" className="underline" disabled={busy} onClick={()=>void read()}>{uiText("预览本项目")}</button>
      <label className="underline cursor-pointer focus-within:outline">
        {uiText("检查本机清单")}
        <input type="file" disabled={busy} className="sr-only" accept=".json,application/json" onChange={e=>{
          const file=e.currentTarget.files?.[0];
          e.currentTarget.value='';
          if (file) void read(file);
        }}/>
      </label>
    </div>
    {checked && <ManifestIssues manifest={checked} />}
    <p role="status">{busy?uiText("正在核对…"):message}</p>
    {busy && <button type="button" className="underline" onClick={()=>{
      current.current?.abort();setBusy(false);setMessage('已取消。');
    }}>{uiText("取消核对")}</button>}
    {download && <button type="button" className="underline text-amber-300 py-1" onClick={()=>save()}>{uiText("下载 JSON 清单")}</button>}
    {download?.version === 2 && <button type="button" className="ml-3 underline py-1" onClick={()=>save(true)}>{uiText("兼容版 v1")}</button>}
  </details>;
}
