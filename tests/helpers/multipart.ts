/**
 * 手拼 multipart:jsdom 的 FormData 与 Node 的 Request 不互通,直接传会挂住(见 v12-448-ref-video-route)。
 * 用它的测试还要把全局 File / Blob 换回 Node 原生的(multipart 解析器只认原生的)。
 */
export function multipart(fields: Record<string, string>, file?: { field?: string; buf: Buffer; name: string; type?: string }) {
  const b = '----wind-comic-test';
  const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  if (file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${file.field ?? 'file'}"; filename="${file.name}"\r\nContent-Type: ${file.type ?? 'application/octet-stream'}\r\n\r\n`), file.buf, Buffer.from('\r\n'));
  return { headers: { 'content-type': `multipart/form-data; boundary=${b}` }, body: Buffer.concat([...parts, Buffer.from(`--${b}--\r\n`)]) };
}
