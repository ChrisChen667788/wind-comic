import { describe, expect, it, vi } from 'vitest';
import { mirrorSnapshot, verifyMirror } from '@/scripts/modelscope-sync.mjs';

const manifest = (version: string) => JSON.stringify({ version });
const lock = (version: string) => JSON.stringify({ version, packages: { '': { version } } });
const local: Record<string, string> = {
  'docs/modelscope-intro.md': 'current\ncard',
  'package.json': manifest('1.2.3'),
  'package-lock.json': lock('1.2.3'),
};
const snapshot = (cardOnly = false) => mirrorSnapshot((file: string) => local[file], cardOnly);

describe('ModelScope 远端核对', () => {
  it('全量核对三份文件，忽略平台换行差异，不携带授权头', async () => {
    const request = vi.fn(async (url: string, opts: RequestInit) => {
      expect(opts.credentials).toBe('omit');
      expect(new Headers(opts.headers).has('Authorization')).toBe(false);
      const file = new URL(url).pathname.split('/').pop()!;
      return new Response(file === 'README.md' ? 'current\r\ncard\r\n' : local[file]);
    });
    await verifyMirror(snapshot(), request);
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('只核对介绍页不承诺代码一致', async () => {
    const request = vi.fn(async () => new Response(local['docs/modelscope-intro.md']));
    await verifyMirror(snapshot(true), request);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['空白', '  ', '响应为空'],
    ['旧版', 'old', '内容不一致'],
    ['相对路径', '<img src="assets/p.png">', '相对路径'],
  ])('拒绝%s介绍页', async (_, text, reason) => {
    await expect(verifyMirror(snapshot(true), async () => new Response(text))).rejects.toThrow(reason);
  });
  it('网络和 HTTP 错误都会失败，诊断不含响应原文', async () => {
    const failure = await verifyMirror(snapshot(), async (url: string) => {
      if (url.endsWith('.md')) throw Error('sensitive detail');
      return new Response('sensitive detail', { status: 503 });
    }).catch((e: Error) => e);
    expect(failure.message).toContain('读取失败');
    expect(failure.message).toContain('HTTP 503');
    expect(failure.message).not.toContain('sensitive');
  });
  it.each([
    ['package.json', manifest('1.2.2'), '远端 v1.2.2'],
    ['package-lock.json', lock('1.2.2'), '远端 v1.2.2'],
    ['package-lock.json', lock('1.2.3').replace('1.2.3', '9.9.9'), '版本信息无效'],
    ['package.json', '{"version":"1.2.3","extra":true}', '内容不一致'],
    ['package-lock.json', '<html>', '版本信息无效'],
  ])('检测远端文件 %s 的差异', async (file, value, reason) => {
    await expect(verifyMirror(snapshot(), async (url: string) => {
      const name = new URL(url).pathname.split('/').pop()!;
      return new Response(name === file ? value : name === 'README.md' ? local['docs/modelscope-intro.md'] : local[name]);
    })).rejects.toThrow(reason);
  });
  it('拒绝清单和锁文件版本不一致的提交', () => {
    expect(() => mirrorSnapshot((file: string) => file === 'package.json' ? manifest('1.2.4') : local[file], false))
      .toThrow('依赖锁版本不一致');
  });
});
