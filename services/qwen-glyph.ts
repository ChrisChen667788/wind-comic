// 北京业务空间。只接收空间 ID，避免把凭据发往用户指定的任意地址。
import { safeFetch } from '@/lib/ssrf-guard';
import { isDemoMode } from './demo-orchestrator';

function config() {
  const space = process.env.QWEN_IMAGE_WORKSPACE_ID?.trim();
  const key = process.env.QWEN_IMAGE_API_KEY?.trim();
  if (isDemoMode() || process.env.MOCK_ENGINES === '1' || !space || !key || key.startsWith('your_') ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(space)) return null;
  return { space, key };
}

export function glyphCandidates(seedream: boolean, hasRefs: boolean) {
  const engines: string[] = [];
  if (seedream) engines.push('seedream');
  if (!hasRefs && config()) engines.push('qwen-image');
  return engines;
}

const sizes: Record<string, string> = {
  '16:9': '2688*1536', '9:16': '1536*2688', '1:1': '2048*2048', '4:3': '2368*1728', '3:4': '1728*2368',
};

export async function generateGlyphImage(prompt: string, aspect = '16:9'): Promise<string> {
  const c = config();
  if (!c) throw Error('千问图像未启用');
  const res = await safeFetch(`https://${c.space}.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`, {
    method: 'POST', signal: AbortSignal.timeout(120_000),
    headers: { Authorization: 'Bearer ' + c.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen-image-2.0-pro',
      input: { messages: [{ role: 'user', content: [{ text: prompt }] }] },
      parameters: { n: 1, size: sizes[aspect] ?? sizes['16:9'], prompt_extend: false },
    }),
  }, { maxRedirects: 0 }).catch(() => { throw Error('千问图像请求失败'); });
  if (!res.ok) throw Error(`千问图像返回 HTTP ${res.status}`);
  const body = await res.json().catch(() => null);
  const content = body?.output?.choices?.[0]?.message?.content;
  const url = Array.isArray(content) && content.find(item => typeof item?.image === 'string')?.image;
  if (!url || !URL.canParse(url) || new URL(url).protocol !== 'https:') throw Error('千问未返回可用图片');
  return url;
}
