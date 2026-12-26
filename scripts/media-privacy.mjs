// 只返回风险类型，不记录匹配值。用于截图前的可见文字和媒体中未压缩的元数据。
export function privacyRisk(text) {
  if (/(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-zA-Z0-9_-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) return 'credential';
  if (/bearer\s+[\w.-]{16,}|(?:api[_-]?key|password|access[_-]?token|secret)\s*[=:]\s*["']?[\w.-]{12,}/i.test(text)) return 'credential';
  if (/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)[^\s/\\]+[/\\]/.test(text)) return 'local-path';
  if (/[?&](?:X-Amz-Signature|X-Goog-Signature|Signature|access_token)=[\w%.-]{10,}/i.test(text)) return 'signed-url';
  return null;
}

export async function assertCaptureSafe(page, base) {
  if (new URL(page.url()).origin !== new URL(base).origin) throw Error('unexpected origin');
  const visible = await page.evaluate(() => [
    document.body.innerText,
    ...Array.from(document.querySelectorAll('input,textarea')).filter(el =>
      el.getClientRects().length && el.type !== 'password').map(el => el.value),
  ].join('\n'));
  if (privacyRisk(visible) || /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(visible.replaceAll('demo@qfmanju.ai', ''))) {
    throw Error('sensitive screenshot');
  }
}
