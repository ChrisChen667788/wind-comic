'use client';
import { useRef, useState } from 'react';
import {
  inspectPlugin,
  pluginKinds,
  manifestLimit,
  type PluginKind,
  type PluginReport,
} from '@/lib/plugin-contract';
const names = { image: '图像', video: '视频', tts: '配音', lipsync: '口型同步' };
const errors = {
  json: '无法读取 JSON。请检查编码和内容。',
  size: '文件超过 8 KiB。',
  schema: '请核对插件种类、标识、版本或额外字段。',
  io: '输入或输出与接口不匹配。',
  permissions: '权限不完整或存在不支持的权限。',
  price: '请核对价格、币种与计费单位。',
  tests: '测试声明需包含接口测试，且只能列出已知类别。',
};
const terms: Record<string, string> = {
  prompt: '提示词',
  references: '参考图',
  firstFrame: '首帧',
  lastFrame: '尾帧',
  subjects: '主体参考',
  text: '文本',
  voice: '音色',
  emotion: '情绪',
  image: '图片',
  audio: '音频',
  video: '视频',
  network: '网络访问',
  providerCredential: '读取服务凭据',
  sendMedia: '发送媒体',
  localCompute: '本地处理',
  contract: '接口',
  offline: '离线',
  integration: '集成',
  paid: '付费调用',
  imageUrl: '图片地址',
  audioUrl: '音频地址',
  videoUrl: '视频地址',
  second: '秒',
  '1000chars': '千字符',
};
export function PluginReview() {
  const [kind, select] = useState<PluginKind>('image'),
    [report, set] = useState<PluginReport>();
  const input = useRef<HTMLInputElement>(null),
    seq = useRef(0);
  async function choose(file?: File) {
    const current = ++seq.current;
    set(undefined);
    if (!file) return;
    if (file.size > manifestLimit) {
      set({ ok: false, reason: 'size' });
      return;
    }
    try {
      const text = await file.text();
      if (current === seq.current) set(inspectPlugin(text, kind));
    } catch {
      if (current === seq.current) set({ ok: false, reason: 'json' });
    }
  }
  return (
    <details
      lang="zh-CN"
      className="min-w-0 rounded-2xl border border-white/15 p-4 text-sm leading-6 text-white [overflow-wrap:anywhere]"
    >
      <summary className="cursor-pointer text-base font-medium">插件兼容检查</summary>
      <p className="my-3 text-neutral-300">
        安装前选择插件种类，打开配套的 .wind.json 声明。仅在本机检查，不上传、不执行代码，也不验证可用额度。
      </p>
      <div className="flex flex-wrap gap-2">
        <select
          className="min-h-11 rounded-xl border border-white/30 bg-neutral-900 px-3"
          aria-label="插件种类"
          value={kind}
          onChange={(e) => {
            seq.current++;
            select(e.target.value as PluginKind);
            set(undefined);
          }}
        >
          {pluginKinds.map((k) => (
            <option key={k} value={k}>
              {names[k]}
            </option>
          ))}
        </select>
        <input
          hidden
          ref={input}
          aria-label="插件声明文件"
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="min-h-11 rounded-xl border border-white/30 px-3"
          onClick={() => input.current?.click()}
        >
          检查本地声明
        </button>
      </div>
      {report &&
        (!report.ok ? (
          <p className="mt-3 text-amber-200" role="alert">
            不兼容 · {errors[report.reason]}
          </p>
        ) : (
          <div role="status" className="mt-3">
            <p className="text-emerald-200">{names[report.kind]} · 声明格式兼容</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt>输入</dt>
              <dd>{report.inputs.map((i) => terms[i]).join('、')}</dd>
              <dt>输出</dt>
              <dd>{terms[report.output]}</dd>
              <dt>所需权限</dt>
              <dd>{report.permissions.map((i) => terms[i]).join('、')}</dd>
              <dt>声明单价</dt>
              <dd>
                {report.price.amount} {report.price.currency} /{' '}
                {report.price.unit === 'image' ? '张' : terms[report.price.unit]}
              </dd>
              <dt>自报测试</dt>
              <dd>{report.tests.map((i) => terms[i]).join('、')}</dd>
            </dl>
            <p className="mt-3 text-neutral-300">
              价格和测试来自作者声明。权限声明不能限制代码执行。只安装已审查的可信插件。
            </p>
          </div>
        ))}
      <p className="mt-3 text-neutral-400">
        目录插件会在服务端复核。旧版无声明的插件只能检查运行接口。口型同步当前仅支持静态注册。
      </p>
    </details>
  );
}
