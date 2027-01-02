import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { afterEach, it, expect, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectPlugin, readyForChain, providerShape } from '@/lib/plugin-contract';
import { clearImageProviders, registerImageProvider, selectProviders } from '@/lib/image-providers/registry';
const meta = {
  version: 1,
  id: 'paper',
  kind: 'image',
  inputs: ['prompt'],
  output: 'imageUrl',
  permissions: ['network', 'providerCredential'],
  price: { currency: 'CNY', unit: 'image', amount: 0.04 },
  tests: ['contract', 'offline'],
};
const check = (patch: Record<string, unknown> = {}) =>
  inspectPlugin(JSON.stringify({ ...meta, ...patch }), 'image');
const provider = {
  id: 'paper',
  name: 'Example',
  priority: 4,
  available: () => true,
  supportsRefs: false,
  maxRefImages: 0,
  generate: async () => ({ provider: 'paper', imageUrl: '' }),
};
const folders: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  clearImageProviders();
  for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true });
});
it.each([
  { version: 0 },
  { kind: 'video' },
  { output: 'audioUrl' },
  { inputs: ['text'] },
  { inputs: ['prompt', 'prompt'] },
  { inputs: ['prompt', 'references'] },
  { permissions: ['localCompute', 'sendMedia'] },
  { permissions: ['disk'] },
  { permissions: [] },
  { price: null },
  { price: { ...meta.price, amount: -1 } },
  { price: { ...meta.price, unit: 'second' } },
  { price: { ...meta.price, currency: { toString: 'bad' } } },
  { tests: ['integration'] },
  { tests: ['contract', 'unknown'] },
  { notes: 'never disclose' },
])('rejects malformed manifest %#', (patch) => {
  const r = check(patch);
  expect(r.ok).toBe(false);
  expect(JSON.stringify(r)).not.toContain('never disclose');
});
it('requires a bounded local manifest', () => {
  expect(inspectPlugin('x', 'image')).toEqual({ ok: false, reason: 'json' });
  expect(inspectPlugin('字'.repeat(3000), 'image')).toEqual({ ok: false, reason: 'size' });
});
it('compares declarations with actual registration before calling any provider method', () => {
  const available = vi.fn(),
    generate = vi.fn(),
    p = { ...provider, available, generate };
  const report = check();
  expect(providerShape('image', p, report)).toBe(true);
  for (const change of [
    { id: 'other' },
    { priority: NaN },
    { maxRefImages: -1 },
    { generate: null },
    { available: null },
    { maxRefImages: 1, supportsRefs: true },
  ]) {
    expect(providerShape('image', { ...p, ...change }, report)).toBe(false);
  }
  expect(available).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});
it('never calls a malformed video, voice or lipsync entry', () => {
  for (const kind of ['video', 'tts', 'lipsync'] as const) expect(readyForChain(kind, provider)).toBe(false);
});
it('ignores an incompatible preferred provider and throwing capability probes', () => {
  registerImageProvider({
    ...provider,
    id: 'ref',
    acceptsReferenceSet: () => {
      throw Error();
    },
  });
  registerImageProvider({
    ...provider,
    id: 'bad',
    available: () => {
      throw Error();
    },
  });
  registerImageProvider({ ...provider, id: 'broken', priority: Infinity });
  registerImageProvider(provider);
  expect(selectProviders({ refCount: 0, prefer: 'bad' }, {}).map((p) => p.id)).toEqual(['paper']);
});
// Run native ESM imports outside Vitest's jsdom module graph, exactly as Node loads operator files.
function discover(dir: string) {
  const run = `
 const {registerImageProvider,autoDiscoverProviders,selectProviders}=require('./lib/image-providers/registry.ts')
 registerImageProvider({id:'existing',name:'Existing',priority:2,maxRefImages:0,supportsRefs:false,available:()=>true,generate:async()=>({})})
 ;(async()=>{
 const count=await autoDiscoverProviders(process.argv[1])
 const repeated=await autoDiscoverProviders(process.argv[1])
 const ids=selectProviders({refCount:0}).map(p=>p.id)
 process.stdout.write(JSON.stringify({count,repeated,ids}))
 })().catch(()=>{process.exitCode=1})
 `;
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['--import', createRequire(import.meta.url).resolve('tsx'), '-e', run, dir],
      {
        encoding: 'utf8',
        timeout: 20000,
        env: { PATH: process.env.PATH, NODE_ENV: 'test' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ),
  );
}
function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'wind-plugin-check-'));
  folders.push(dir);
  return dir;
}
it('only imports local regular files in the selected plugin directory', () => {
  const dir = directory();
  const outside = directory();
  const marker = join(outside, 'loaded');
  const external = join(outside, 'elsewhere.mjs');
  const probe = 'import {writeFileSync} from "node:fs";writeFileSync(' + JSON.stringify(marker) + ',"called")';
  writeFileSync(external, probe);
  symlinkSync(external, join(dir, 'external.mjs'));
  writeFileSync(join(dir, 'ignored.d.ts'), probe);
  writeFileSync(join(dir, 'disabled.mjs.old'), probe);
  expect(discover(dir)).toEqual({ count: 0, repeated: 0, ids: ['existing'] });
  expect(existsSync(marker)).toBe(false);
});
it('rejects invalid, unreadable and symlinked companions before module code can run', async () => {
  const dir = directory(),
    marker = join(dir, 'was-loaded');
  for (const [name, body] of [
    ['v2', '{}'],
    ['big', ' '.repeat(8193)],
    ['bad', 'not JSON'],
    ['link', ''],
  ]) {
    const file = join(dir, name + '.mjs');
    writeFileSync(
      file,
      'import {writeFileSync} from "node:fs";writeFileSync(' + JSON.stringify(marker) + ',"called")',
    );
    if (body) writeFileSync(file + '.wind.json', body);
    else symlinkSync(join(dir, 'v2.mjs.wind.json'), file + '.wind.json');
  }
  expect(discover(dir)).toEqual({ count: 0, repeated: 0, ids: ['existing'] });
  expect(existsSync(marker)).toBe(false);
});
it('loads matching providers and refuses mismatches without overriding registered plugins', async () => {
  const dir = directory();
  for (const [name, id] of [
    ['a', 'mismatch'],
    ['b', 'paper'],
    ['c', 'unused'],
  ]) {
    const file = join(dir, name + '.mjs');
    writeFileSync(
      file,
      'export default ' +
        JSON.stringify({ ...provider, id }).replace(/}$/, ',available:()=>true,generate:async()=>({})}'),
    );
    writeFileSync(file + '.wind.json', JSON.stringify({ ...meta, id: name === 'c' ? 'existing' : 'paper' }));
  }

  expect(discover(dir)).toEqual({ count: 1, repeated: 0, ids: ['existing', 'paper'] });
});
it('stages legacy registrations until a module finishes successfully', () => {
  const dir = directory();
  for (const id of ['allowed', 'broken', 'partial']) {
    const setup =
      'const {registerImageProvider}=require(' +
      JSON.stringify(join(process.cwd(), 'lib/image-providers/registry.ts')) +
      ');';
    const data = JSON.stringify({ ...provider, id }).replace(
      /}$/,
      ',available:()=>true,generate:async()=>({})}',
    );
    writeFileSync(
      join(dir, id + '.cjs'),
      setup +
        'registerImageProvider(' +
        data +
        ');' +
        (id === 'partial' ? 'throw Error()' : id === 'broken' ? 'registerImageProvider({})' : ''),
    );
  }
  expect(discover(dir)).toEqual({ count: 1, repeated: 0, ids: ['existing', 'allowed'] });
});
