/**
 * 首帧 / 角色图存在本机时,视频引擎链怎么挑、发出去的是什么(issue #2 后续,v13.30)。
 *
 * 原来首帧一存在本机,编排器先把它转成内嵌图,紧接着一句「是不是 http 开头」把它判成没有首帧 ——
 * 整条链(包括用户自己接的视频引擎)都按纯文字出片。现在:声明了 acceptsInlineImages 的引擎照常带图出;
 * 没声明的不被选来带图出片,带图的都没出成才让它不带图出一次,并标 framesIgnored。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { clearVideoProviders, dispatchVideoGenerate, hasInlineImages, registerVideoProvider, selectProviders } from '@/lib/video-providers/registry';
import type { VideoGenerateInput, VideoProvider } from '@/lib/video-providers/types';
import { lostRefsNotice, noFrameNotice, pluginVideoRefs, splitNoFrame } from '@/lib/video-plugin-refs';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from('frame')]);
const FRAME = `data:image/png;base64,${PNG.toString('base64')}`;
const got: Array<{ id: string; input: VideoGenerateInput }> = [];
/** 内置引擎:在本文件清空注册表之前取一份 */
const builtin = new Map<string, VideoProvider>();
beforeAll(async () => {
  await import('@/lib/video-providers/builtins');
  const { listVideoProviders } = await import('@/lib/video-providers/registry');
  for (const p of listVideoProviders()) builtin.set(p.id, p);
});
const prov = (id: string, o: Partial<VideoProvider> & { fail?: boolean } = {}): VideoProvider => ({
  id, name: id, priority: 50, supportsImage2Video: true, supportsText2Video: true, supportsLastFrame: false, supportsSubjectReference: true,
  maxDurationSec: 10, available: () => true,
  generate: async (input) => { got.push({ id, input }); if (o.fail) throw new Error(`${id} down`); return { videoUrl: `https://out.test/${id}.mp4`, provider: id }; },
  ...o,
});

describe('视频引擎链:内嵌首帧交给谁', () => {
  beforeEach(() => { clearVideoProviders(); got.length = 0; });
  afterAll(() => clearVideoProviders());

  it('**声明收内嵌图的:照常带着首帧和角色图出**', async () => {
    registerVideoProvider(prov('inline-ok', { acceptsInlineImages: true }));
    const r = await dispatchVideoGenerate({ prompt: 'p', firstFrameUrl: FRAME, subjectReferences: [{ imageUrl: FRAME, name: '林晚' }] });
    expect(r.result?.provider).toBe('inline-ok');
    expect(r.result?.framesIgnored).toBeUndefined();
    expect(got[0].input.firstFrameUrl).toBe(FRAME);
    expect(got[0].input.subjectReferences?.[0].imageUrl).toBe(FRAME);
  });
  it('**没声明的:不选它带图出片,也绝不把内嵌图发给它**;它排在前面也一样', async () => {
    registerVideoProvider(prov('http-only', { priority: 1 }));
    registerVideoProvider(prov('inline-ok', { acceptsInlineImages: true, priority: 9 }));
    expect(selectProviders({ hasFirstFrame: true, hasLastFrame: false, hasSubjectReference: false, inlineImages: true }).map((p) => p.id)).toEqual(['inline-ok']);
    const r = await dispatchVideoGenerate({ prompt: 'p', firstFrameUrl: FRAME });
    expect(r.result?.provider).toBe('inline-ok');
    expect(got.map((g) => g.id)).toEqual(['inline-ok']);
  });
  it('**带图的都没出成:让没声明的那家不带图按文字出一次,标 framesIgnored**', async () => {
    registerVideoProvider(prov('inline-down', { acceptsInlineImages: true, fail: true }));
    registerVideoProvider(prov('http-only'));
    const r = await dispatchVideoGenerate({ prompt: 'p', firstFrameUrl: FRAME, subjectReferences: [{ imageUrl: FRAME }], referenceImages: [FRAME, 'https://cdn.example/style.png'] });
    expect(r.result).toMatchObject({ provider: 'http-only', framesIgnored: true });
    const last = got.at(-1)!;
    expect(last.id).toBe('http-only');
    expect(last.input.firstFrameUrl).toBeUndefined();
    expect(last.input.subjectReferences).toBeUndefined();
    expect(last.input.referenceImages, '公网参考图照给,内嵌的去掉').toEqual(['https://cdn.example/style.png']);
    expect(r.tried.map((t) => t.id)).toContain('inline-down');
  });
  it('**只有角色图是本机的、分镜图是公网的:补出那一轮照样带着分镜图**,只拿掉本机的角色图', async () => {
    registerVideoProvider(prov('inline-down', { acceptsInlineImages: true, fail: true }));
    registerVideoProvider(prov('http-only', { supportsSubjectReference: false }));
    const r = await dispatchVideoGenerate({ prompt: 'p', firstFrameUrl: 'https://cdn.example/f.png', subjectReferences: [{ imageUrl: FRAME }, { imageUrl: 'https://cdn.example/lu.png' }] });
    expect(r.result).toMatchObject({ provider: 'http-only', framesIgnored: true });
    const last = got.at(-1)!.input;
    expect(last.firstFrameUrl).toBe('https://cdn.example/f.png');
    expect(last.subjectReferences, '公网的那位还在').toEqual([{ imageUrl: 'https://cdn.example/lu.png' }]);
  });
  it('调用方自己给了挑选条件(没算内嵌图)时,没声明的引擎也收不到内嵌图', async () => {
    registerVideoProvider(prov('http-only'));
    await dispatchVideoGenerate({ prompt: 'p', firstFrameUrl: 'https://cdn.example/f.png', subjectReferences: [{ imageUrl: FRAME, refImageUrls: [FRAME, 'https://cdn.example/side.png'] }] },
      { hasFirstFrame: true, hasLastFrame: false, hasSubjectReference: true });
    expect(JSON.stringify(got[0].input)).not.toContain('data:image');
  });
  it('谁都没有:说清楚是因为内嵌图,不是笼统的「no providers」', async () => {
    registerVideoProvider(prov('i2v-only-http', { supportsText2Video: false }));
    const r = await dispatchVideoGenerate({ prompt: 'p', firstFrameUrl: FRAME });
    expect(r.result).toBeNull();
    expect(r.tried[0].error).toMatch(/acceptsInlineImages/);
  });
  it('正常一侧:首帧是公网地址时,没声明的照常选、照常收到首帧', async () => {
    registerVideoProvider(prov('http-only'));
    const r = await dispatchVideoGenerate({ prompt: 'p', firstFrameUrl: 'https://cdn.example/f.png', referenceImages: [FRAME] });
    expect(r.result?.framesIgnored).toBeUndefined();
    expect(got[0].input.firstFrameUrl).toBe('https://cdn.example/f.png');
    expect(got[0].input.referenceImages, '附带的内嵌参考图对它没用,去掉').toBeUndefined();
  });
  it('hasInlineImages 只看首帧、尾帧、角色正面图(附带的参考图不决定选谁)', () => {
    expect(hasInlineImages({ firstFrameUrl: FRAME })).toBe(true);
    expect(hasInlineImages({ lastFrameUrl: FRAME })).toBe(true);
    expect(hasInlineImages({ subjectReferences: [{ imageUrl: FRAME }] })).toBe(true);
    expect(hasInlineImages({ firstFrameUrl: 'https://a/b.png', subjectReferences: [{ imageUrl: 'https://a/c.png', refImageUrls: [FRAME] }] })).toBe(false);
  });
});

describe('编排器交给引擎链之前', () => {
  it('**本机的角色图读出来转内嵌图;公网的原样;读不出来的数出来**', async () => {
    const { storagePut } = await import('@/lib/storage');
    const local = (await storagePut(PNG, 'image/png', '.png')).url;
    const r = await pluginVideoRefs({ firstFrameUrl: FRAME, subjects: [local, 'https://cdn.example/lu.png', '/api/serve-file?key=0000000000000000000000000000000000000000000000000000000000000000'], names: ['林晚', '陆沉', '奶奶'], referenceImages: [local] });
    expect(r.firstFrameUrl).toBe(FRAME);
    expect(r.subjectReferences).toEqual([{ imageUrl: FRAME, name: '林晚' }, { imageUrl: 'https://cdn.example/lu.png', name: '陆沉' }]);
    expect(r.referenceImages).toEqual([FRAME]);
    expect(r.lost).toBe(1);
    expect((await pluginVideoRefs({ firstFrameUrl: '/api/serve-file?key=x', subjects: [], names: [] })).firstFrameUrl, '没转成功的站内地址不交').toBeUndefined();
  });
  it('「不带图出的」标记拆得开,提示说得清是哪一镜、谁出的', () => {
    expect(splitNoFrame('selfhost(no-frame)')).toEqual({ provider: 'selfhost', noFrame: true, noRefs: false });
    expect(splitNoFrame('kling')).toEqual({ provider: 'kling', noFrame: false, noRefs: false });
    expect(splitNoFrame('seedance-ark(no-refs:privacy)'), 'v13.31:角色图被上游拒掉的,带原因').toEqual({ provider: 'seedance-ark', noFrame: false, noRefs: true, noRefsWhy: 'privacy' });
    expect(splitNoFrame('x(no-frame)(no-refs:inline)')).toEqual({ provider: 'x', noFrame: true, noRefs: true, noRefsWhy: 'inline' });
    expect(splitNoFrame('x(no-refs)')).toEqual({ provider: 'x', noFrame: false, noRefs: true });
    expect(noFrameNotice('selfhost', 3)).toMatch(/第 3 镜.*改由 selfhost 出片.*没带上/);
    expect(lostRefsNotice(0, 3)).toBeNull();
    expect(lostRefsNotice(2, 3)).toMatch(/第 3 镜:有 2 张角色图/);
  });
  it('插件链把 framesIgnored 透给调用方', async () => {
    clearVideoProviders();
    registerVideoProvider(prov('http-only'));
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    try {
      const { withVideoPlugin } = await import('@/lib/plugin-chain-router');
      let seen = '';
      const url = await withVideoPlugin({ prompt: 'p', firstFrameUrl: FRAME }, async () => 'legacy', (p) => { seen = p || ''; });
      expect(url).toBe('https://out.test/http-only.mp4');
      expect(seen).toBe('http-only(no-frame)');
    } finally { delete process.env.PLUGIN_CHAIN_MODE; clearVideoProviders(); }
  });
});

describe('自托管视频端点', () => {
  let server: http.Server; let base = ''; const received: any[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c as Buffer));
      req.on('end', () => { received.push(JSON.parse(Buffer.concat(chunks).toString() || '{}')); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ url: `${base}/out.mp4` })); });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());
  afterEach(() => { delete process.env.SELFHOST_VIDEO_URL; delete process.env.SELFHOST_VIDEO_INLINE_IMAGES; received.length = 0; });

  it('**开了 SELFHOST_VIDEO_INLINE_IMAGES=1 才发内嵌首帧**;没开不发(别人自己写的服务不一定认),公网首帧照发', async () => {
    process.env.SELFHOST_VIDEO_URL = `${base}/generate`;
    const { SelfhostVideoService } = await import('@/services/selfhost-video.service');
    await new SelfhostVideoService().generateVideo('p', { imageUrl: FRAME });
    expect(received.at(-1).image_url).toBeUndefined();
    process.env.SELFHOST_VIDEO_INLINE_IMAGES = '1';
    await new SelfhostVideoService().generateVideo('p', { imageUrl: FRAME });
    expect(received.at(-1).image_url).toBe(FRAME);
    await new SelfhostVideoService().generateVideo('p', { imageUrl: 'https://cdn.example/f.png' });
    expect(received.at(-1).image_url).toBe('https://cdn.example/f.png');
  });
  it('注册表里的声明跟着这个开关走;内置引擎里只有核实过的几家声明收内嵌图', () => {
    const p = builtin.get('selfhost')!;
    expect(p.acceptsInlineImages).toBe(false);
    process.env.SELFHOST_VIDEO_INLINE_IMAGES = '1';
    expect(p.acceptsInlineImages).toBe(true);
    // 官方文档写明收、服务层也原样(或去前缀)发出去的:MiniMax、可灵、Vidu 官方接口,以及 2026-12-17 核过的
    // 万相、LTX(fal)、Grok Imagine。Seedance(req_key 不在官方文档里)、青云网关 Vidu(网关文档读不到)不声明
    const declared = [...builtin.values()].filter((x) => x.acceptsInlineImages).map((x) => x.id).sort();
    // 方舟和旧版视觉服务分别声明，后者仍要求公网首帧。
    expect(declared).toEqual(['grok-imagine', 'kling', 'ltx', 'minimax-video', 'mock-video', 'seedance-ark', 'selfhost', 'vidu', 'wan']);
  });
});

describe('自托管参考实现(selfhost/video/server.mjs)', () => {
  let child: ChildProcess; let port = 0; let dir = '';
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-selfhost-'));
    // 假推理命令:把 {image} 收到的东西记下来(是文件就记内容),再写一个假的 mp4
    const cmd = path.join(dir, 'fake-infer.mjs');
    fs.writeFileSync(cmd, `import fs from 'node:fs';
const [image, out] = process.argv.slice(2);
const isFile = !!image && fs.existsSync(image);
fs.writeFileSync(out + '.json', JSON.stringify({ image, isFile, bytes: isFile ? fs.readFileSync(image).toString('base64') : null }));
fs.writeFileSync(out, 'fake-mp4');`);
    // Only the server child sees this shim. Simulate slow storage and an unlink error.
    const storage = path.join(dir, 'storage.cjs');
    fs.writeFileSync(storage, `const fs = require('node:fs');
const path = require('node:path');
const remove = fs.rm.bind(fs);
fs.rm = (file, options, done) => {
  if (!file.includes('-frame.')) return remove(file, options, done);
  if (fs.existsSync(path.join(process.env.OUT_DIR, 'deny-removal')))
    return setImmediate(() => done(Object.assign(new Error('denied'), { code: 'EACCES' })));
  setTimeout(() => remove(file, options, done), 350);
};`);
    child = spawn(process.execPath, ['--require', storage, 'selfhost/video/server.mjs'], {
      env: { ...process.env, PORT: '0', OUT_DIR: dir, VIDEO_CMD: `${process.execPath} ${cmd} {image} {out}` },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    port = await new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('selfhost did not start within 10s')), 10_000);
      child.once('error', error => { clearTimeout(timeout); reject(error); });
      child.once('exit', code => {
        clearTimeout(timeout);
        reject(new Error(`selfhost exited before it was ready (code ${code})`));
      });
      child.once('message', (message: {type?:string;port?:number}) => {
        clearTimeout(timeout);
        if (message?.type === 'listening' && message.port && Number.isInteger(message.port)) resolve(message.port);
        else reject(new Error('selfhost did not report a listening port'));
      });
    });
    const ready = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000) });
    expect(ready.ok).toBe(true);
    await ready.text();
  }, 15_000);
  afterAll(async () => {
    if (child?.pid && child.exitCode == null && child.signalCode == null) {
      await new Promise<void>(resolve => {
        child.once('exit', () => resolve());
        child.kill();
      });
    }
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = async (image_url: string | undefined) => {
    const { task_id } = await (await fetch(`http://127.0.0.1:${port}/generate`, { method: 'POST', body: JSON.stringify({ prompt: 'p', image_url }) })).json();
    for (let i = 0; i < 100; i++) {
      const t = await (await fetch(`http://127.0.0.1:${port}/generate/${task_id}`)).json();
      if (t.status !== 'processing') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    return { id: task_id as string, seen: JSON.parse(fs.readFileSync(path.join(dir, `${task_id}.mp4.json`), 'utf-8')) };
  };
  it('**内嵌首帧:存成临时文件交给推理命令,内容一字不差;任务结束删掉**', async () => {
    const { id, seen } = await run(FRAME);
    expect(seen.isFile).toBe(true);
    expect(seen.bytes).toBe(PNG.toString('base64'));
    expect(fs.existsSync(path.join(dir, `${id}-frame.png`)), '临时首帧要删').toBe(false);
  });
  it('清理失败时不报成功，不公开临时文件路径，仍能接下一单', async () => {
    const deny = path.join(dir, 'deny-removal');
    fs.writeFileSync(deny, '1');
    try {
      const { id } = await run(FRAME);
      const task = await (await fetch(`http://127.0.0.1:${port}/generate/${id}`)).json();
      expect(task).toMatchObject({ status: 'failed', error: expect.stringContaining('临时首帧') });
      expect(task.error).not.toContain(dir);
      expect(task.url).toBeUndefined();
    } finally {
      fs.rmSync(deny, { force: true });
    }
    const next = await run(FRAME);
    expect(fs.existsSync(next.seen.image)).toBe(false);
  });
  it('公网首帧原样给;认不出的内嵌内容当没给', async () => {
    expect((await run('https://cdn.example/f.png')).seen.image).toBe('https://cdn.example/f.png');
    expect((await run('data:text/html;base64,PGgxPg==')).seen.image).toBe('');
  });
  it('**临时首帧写不进去(磁盘满 / 没权限):这个任务失败,服务照常**(原来整个服务直接崩掉)', async () => {
    fs.chmodSync(dir, 0o555);
    try {
      const { task_id } = await (await fetch(`http://127.0.0.1:${port}/generate`, { method: 'POST', body: JSON.stringify({ prompt: 'p', image_url: FRAME }) })).json();
      let t: any = {};
      for (let i = 0; i < 100; i++) { t = await (await fetch(`http://127.0.0.1:${port}/generate/${task_id}`)).json(); if (t.status !== 'processing') break; await new Promise((r) => setTimeout(r, 50)); }
      expect(t.status).toBe('failed');
      expect(t.error).toMatch(/准备首帧或起命令失败/);
      expect((await fetch(`http://127.0.0.1:${port}/health`)).ok, '服务还活着').toBe(true);
    } finally { fs.chmodSync(dir, 0o755); }
  });
  it('几 MB 的内嵌首帧也收(原来请求体上限 1MB,必然被掐断)', async () => {
    const big = `data:image/png;base64,${Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024, 7)]).toString('base64')}`;
    expect((await run(big)).seen.isFile).toBe(true);
  });
});
