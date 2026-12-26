/** Store fixed categories only. Upstream text can include credentials, prompts and signed links. */
const messages = {
  exhausted: '余额不足',
  saturated: '服务繁忙',
  rate_limited: '请求过于频繁',
  auth_failed: '鉴权失败',
  model_unavailable: '当前套餐或通道不支持此模型',
  timeout: '请求超时',
  network: '网络连接失败',
  failed: '引擎调用失败',
};
export function engineDiagnostic(error: string | undefined, category?: string | null): string {
  if (category && Object.hasOwn(messages, category)) return messages[category as keyof typeof messages];
  if (!error) return '';
  if (Object.values(messages).includes(error)) return error;
  if (/timeout|timed? out|ETIMEDOUT|abort|超时/i.test(error)) return messages.timeout;
  if (/ECONN|network|fetch failed|ENOTFOUND/i.test(error)) return messages.network;
  if (/余额不足|insufficient.quota|out of credits/i.test(error)) return messages.exhausted;
  if (/rate.limit|\b429\b/i.test(error)) return messages.rate_limited;
  if (/\b40[13]\b|unauthorized/i.test(error)) return messages.auth_failed;
  return messages.failed;
}
