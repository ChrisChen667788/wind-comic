import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';

function receive(url: URL): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.get(url, { timeout: 30_000 }, resolve);
    req.once('error', reject);
    req.once('timeout', () => req.destroy(new Error('Clip download timeout')));
  });
}

// 只在收到可用响应后打开输出流。等流关闭才交给 ffprobe，失败也先清理再交还工作目录。
export async function downloadComposerMedia(source: string, destination: string): Promise<void> {
  let url = new URL(source);
  for (let hop = 0; hop <= 5; hop++) {
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Invalid clip URL');
    }
    const response = await receive(url);
    const status = response.statusCode ?? 0;
    if (status < 200 || status >= 300) {
      response.destroy();
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location) {
        url = new URL(location, url);
        continue;
      }
      throw new Error(`HTTP ${status} downloading clip`);
    }
    const partial = `${destination}.${randomUUID()}.part`;
    try {
      await pipeline(response, fs.createWriteStream(partial, { flags: 'wx' }));
      await fs.promises.rename(partial, destination);
      return;
    } catch (error) {
      await fs.promises.unlink(partial).catch(() => {});
      throw error;
    }
  }
  throw new Error('Too many clip redirects');
}
