'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useEffect, useState } from 'react';
import { getToken } from '@/lib/auth';

const endpoint = '/api/admin/ark-settings';
const messages: Record<string, string> = {
  restored: '已恢复部署配置', saved: '配置已保存，新任务生效', ok: '查询接口可用，余额请在服务商处核对',
  auth_error: '鉴权失败，请检查密钥及权限', out_of_credits: '余额不足', down: '服务不可用或接口不兼容',
};
async function call(body?: object) {
  const token = getToken();

  const res = await fetch(endpoint, {
    method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

export function ArkSettingsPanel({ onChange }: { onChange?: () => void }) {
  const uiText = useWorkbenchText();
  const [settings, setSettings] = useState<{ choices: string[]; active?: string; invalid?: boolean }>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { call().then(s => { if (s?.choices) setSettings(s); }).catch(() => {}); }, []);
  if (!settings) return null;
  return <details className="mb-5 rounded-xl border border-white/10 p-4">
    <summary className="cursor-pointer">{uiText("Seedance 服务配置 · 管理员")}</summary>
    <p className="my-3 text-sm">{settings.invalid ? uiText("已停用，请重新配置或恢复") : settings.active || uiText("当前使用部署配置")}{uiText("。更改对所有用户生效，验证仅查询任务，不生成视频。")}</p>
    <form className="flex flex-wrap gap-3" onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const action = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value;
      if (busy || !action) return;
      if (action === 'restore' && !window.confirm(uiText("删除网页保存的密钥并恢复部署配置？"))) return;
      const data = new FormData(form);
      setBusy(true);
      setMessage('');
      try {
        const result = await call(action === 'restore' ? { action } : { action, base: data.get('base'), key: data.get('key') });
        setMessage(messages[result?.status] || '未生效，请检查配置及连接');
        if (['saved', 'restored'].includes(result?.status)) {
          form.reset();
          onChange?.();
          const next = await call();
          if (next?.choices) setSettings(next);
        }
      } catch { setMessage('请求失败，请刷新后核实当前配置'); }
      finally { setBusy(false); }
    }}>
      <select aria-label={uiText("服务地址")} name="base" className="bg-zinc-900 p-2 max-w-full" key={settings.active || 'env'} defaultValue={settings.active || settings.choices[0]}>
        {settings.choices.map(base => <option key={base}>{base}</option>)}
      </select>
      <input type="password" autoComplete="new-password" required minLength={8} maxLength={2048} name="key" aria-label={uiText("新密钥")} placeholder={uiText("新密钥")} className="bg-zinc-900 p-2" />
      <button disabled={busy} value="check">{uiText("验证连接")}</button>
      <button disabled={busy} value="save">{uiText("验证并保存")}</button>
      <button disabled={busy} value="restore" formNoValidate>{uiText("恢复部署配置")}</button>
    </form>
    <p role="status" className="text-sm mt-2">{message}</p>
  </details>;
}
