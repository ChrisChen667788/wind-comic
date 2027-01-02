import { afterEach, beforeEach, expect, it } from 'vitest';
import http from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { planTransfer, transfer } from '../scripts/storage-transfer.mjs';

let temp, root, out, cfg, bucket, server, writes, visits, deny, interrupt, race;
const file = (n) => n.toString(16).padStart(32, '0') + '.mp4';
const local = (n) => path.join(root, file(n));
const plan = () => planTransfer(root, out, cfg);
beforeEach(async () => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-transfer-test-'));
  root = path.join(temp, 'local');
  out = path.join(temp, 'plans');
  fs.mkdirSync(root);
  fs.mkdirSync(out);
  writes = 0;
  visits = 0;
  deny = false;
  interrupt = false;
  race = false;
  bucket = new Map();
  server = http.createServer(async (req, res) => {
    visits++;
    const name = req.url.split('/').at(-1);
    if (!req.headers.authorization) {
      res.writeHead(403).end();
      return;
    }
    if (deny) {
      res.writeHead(deny, { location: '/redirect' }).end('not-in-report');
      return;
    }
    if (req.method === 'GET') {
      if (bucket.has(name)) res.writeHead(200).end(bucket.get(name));
      else res.writeHead(404).end();
      return;
    }
    if (
      req.method !== 'PUT' ||
      req.headers['if-none-match'] !== '*' ||
      !req.headers.authorization.includes('if-none-match')
    ) {
      res.writeHead(400).end();
      return;
    }
    writes++;
    const chunks = [];
    for await (const b of req) chunks.push(b);
    if (race) bucket.set(name, Buffer.from('other-upload'));
    if (bucket.has(name)) {
      res.writeHead(412).end();
      return;
    }
    bucket.set(name, Buffer.concat(chunks));
    if (interrupt) {
      interrupt = false;
      res.destroy();
      return;
    }
    res.writeHead(200).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cfg = {
    endpoint: 'http://127.0.0.1:' + server.address().port,
    region: 'us-east-1',
    bucket: 'media',
    accessKeyId: randomUUID(),
    secretAccessKey: randomUUID(),
  };
});
afterEach(async () => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
it('只读预估、单批限量、双向补缺，收件和回读使用同一内容摘要', async () => {
  fs.writeFileSync(local(1), 'one');
  fs.writeFileSync(local(2), 'two');
  const dir = await plan();
  expect(visits).toBe(0);
  expect(await transfer(root, dir, cfg)).toMatchObject({ push: 2, pushBytes: 6, copied: 0 });
  expect(writes).toBe(0);
  expect(await transfer(root, dir, cfg, 'push', 1)).toMatchObject({ copied: 1, push: 1 });
  expect(writes).toBe(1);
  expect(await transfer(root, dir, cfg, 'push')).toMatchObject({ copied: 1, same: 1 });
  fs.unlinkSync(local(2));
  expect(await transfer(root, dir, cfg)).toMatchObject({ pullBytes: 3, pull: 1 });
  expect(await transfer(root, dir, cfg, 'pull')).toMatchObject({ copied: 1, same: 1 });
  expect(fs.readFileSync(local(2), 'utf8')).toBe('two');
  expect(writes).toBe(2);
});
it('写入后连接断开，下一轮只校验不重写', async () => {
  fs.writeFileSync(local(3), 'one');
  const dir = await plan();
  interrupt = true;
  expect(await transfer(root, dir, cfg, 'push')).toMatchObject({ retry: 1 });
  expect(await transfer(root, dir, cfg, 'push')).toMatchObject({ same: 1 });
  expect(writes).toBe(1);
});
it('远端抢先写入、本机文件变动均报告冲突，永不覆盖', async () => {
  fs.writeFileSync(local(1), 'first');
  const dir = await plan();
  race = true;
  expect(await transfer(root, dir, cfg, 'push')).toMatchObject({ conflict: 1 });
  expect(bucket.get(file(1)).toString()).toBe('other-upload');
  expect(writes).toBe(1);
  bucket.set(file(1), Buffer.from('first'));
  fs.writeFileSync(local(1), 'new-local');
  expect(await transfer(root, dir, cfg, 'pull')).toMatchObject({ conflict: 1 });
  expect(fs.readFileSync(local(1), 'utf8')).toBe('new-local');
});
it.each([403, 307, 500])('读取失败 %i 不当成缺失，不跟随重定向也不输出凭据', async (status) => {
  fs.writeFileSync(local(1), 'one');
  const dir = await plan();
  deny = status;
  expect(await transfer(root, dir, cfg, 'push')).toMatchObject({ retry: 1 });
  expect(visits).toBe(1);
  expect(writes).toBe(0);
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const secret of [cfg.endpoint, cfg.accessKeyId, cfg.secretAccessKey, 'not-in-report', temp])
      expect(text).not.toContain(secret);
  }
});
it('不把录音、商品原图、链接或异常后缀发给对象服务', async () => {
  const key = 'a'.repeat(32);
  for (const ext of ['png', 'wav', 'tmp']) fs.writeFileSync(path.join(root, key + '.' + ext), 'not-shared');
  fs.writeFileSync(local(1), Buffer.from('89504e470d0a1a0a', 'hex'));
  fs.writeFileSync(local(2), 'RIFFxxxxWAVE');
  fs.symlinkSync(local(2), local(3));
  expect(await transfer(root, await plan(), cfg, 'push')).toMatchObject({ excluded: 6, items: 0 });
  expect(visits).toBe(0);
});
it('清单更改、目标存储更换和不安全的远端地址在联网前拒绝', async () => {
  fs.writeFileSync(local(1), 'one');
  const dir = await plan();
  await expect(transfer(root, dir, { ...cfg, bucket: 'changed' })).rejects.toThrow();
  await expect(transfer(root, dir, { ...cfg, endpoint: 'http://example.invalid' })).rejects.toThrow();
  fs.appendFileSync(path.join(dir, 'plan.json'), ' ');
  await expect(transfer(root, dir, cfg)).rejects.toThrow();
  expect(visits).toBe(0);
});
