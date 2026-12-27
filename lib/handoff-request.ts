import { HandoffCheckError } from './handoff-check';

export async function readHandoffBody(request: Request, maxPackageBytes: number) {
  if (Number(request.headers.get('content-length')) > maxPackageBytes) throw new HandoffCheckError('size');
  if (!request.body) throw new HandoffCheckError('corrupt');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxPackageBytes) {
        await reader.cancel().catch(() => {});
        throw new HandoffCheckError('size');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, length);
}
