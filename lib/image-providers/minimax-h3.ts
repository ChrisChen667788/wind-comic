import { H3_IMAGE_TIMEOUT_MS, h3ImageSettings } from '../minimax-h3-image';
import { MAX_REF_IMAGES } from './refs';
import { orderedEditRefs } from './edit-refs';
import type { ImageGenerateInput } from './types';
import { registerImageProvider } from './registry';

registerImageProvider({
  id: 'minimax-h3',
  name: 'MiniMax H3 text to image',
  supportsRefs: false,
  maxRefImages: 0,
  priority: 61, // 排在同为按需开启的 gpt-image(60)之后:两者都开时次序不靠 import 先后决定
  available: () => !!h3ImageSettings(),
  generate: input => submit(input, false),
});

const MAX_BODY = 64 * 1024 * 1024;
type References = Pick<ImageGenerateInput, 'referenceImages' | 'cref' | 'sref'>;

function editImages(input: References) {
  const refs = orderedEditRefs(input, MAX_REF_IMAGES);
  if (!refs.length || refs.reduce((n, url) => n + Buffer.byteLength(url), 0) >= MAX_BODY) {
    throw Error('请提供 1 至 8 张参考图，并将请求压缩到 64 MiB 以内。');
  }
  return refs.map(image_url => ({ image_url }));
}

registerImageProvider({
  id: 'minimax-h3-edit',
  name: 'MiniMax H3 image edit',
  supportsRefs: true,
  acceptsInlineRefs: true,
  minRefImages: 1,
  maxRefImages: MAX_REF_IMAGES,
  priority: 62,
  available: () => process.env.MINIMAX_H3_IMAGE_EDIT === '1' && !!h3ImageSettings(),
  acceptsReferenceSet: input => {
    try { editImages(input); return true; } catch { return false; }
  },
  generate: input => submit(input, true),
});

async function submit(input: ImageGenerateInput, edit: boolean) {
  const settings = h3ImageSettings();
  if (!settings || (edit && process.env.MINIMAX_H3_IMAGE_EDIT !== '1')) {
    throw new Error('MiniMax H3 image generation is unavailable');
  }
  const { prompt, aspectRatio } = input;
  if (!edit && (input.cref || input.sref || input.referenceImages?.length)) {
    throw Error('H3 文生图不能接收参考图，请选择图片编辑。');
  }
  if (edit && (!prompt.trim() || Array.from(prompt.trim()).length > 32000)) {
    throw Error('请输入 1 至 32,000 字的图片编辑描述。');
  }
  const bodyJson = JSON.stringify({
    model: settings.model, prompt, n: 1, response_format: 'url',
    aspect_ratio: aspectRatio === '2.35:1' ? '47:20' : aspectRatio,
    ...(edit ? { images: editImages(input) } : {}),
  });
  if (Buffer.byteLength(bodyJson) > MAX_BODY) throw Error('图片请求超过 64 MiB，请压缩参考图后再提交。');
  // H3 bills successful requests even if the client disconnects. Submit once.
  const response = await fetch(edit ? settings.editEndpoint : settings.endpoint, {
    method: 'POST', redirect: 'error',
    signal: AbortSignal.timeout(H3_IMAGE_TIMEOUT_MS),
    headers: { Authorization: `Bearer ${settings.apiKey}`, 'Content-Type': 'application/json' },
    body: bodyJson,
  }).catch(() => { throw Error('MiniMax H3 请求未确认，请先核对上游记录。'); });
  // 网关 502 之类会回 HTML:先别让 JSON 解析的报错盖掉真正的状态码
  const body = await response.json().catch(() => null);
  const image = body?.data?.[0];
  if (!response.ok || !body || body.error || image?.error) {
    if (edit) throw Error(`MiniMax H3 图片编辑未成功 (HTTP ${response.status})，请先核对上游记录和参考图。`);
    const message = body?.error?.message || image?.error?.message
      || (body ? response.statusText : `response body is not JSON (${response.statusText || 'no status text'})`);
    throw new Error(`MiniMax H3 image generation failed (HTTP ${response.status}): ${message}`);
  }
  if (typeof image?.url !== 'string' || !/^https?:\/\//.test(image.url)) {
    throw new Error('MiniMax H3 returned no image URL');
  }
  return { imageUrl: image.url, provider: edit ? 'minimax-h3-edit' : 'minimax-h3', upstreamId: body.request_id };
}
