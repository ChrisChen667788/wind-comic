import { chromium, type Page, type Browser } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  creatorPaths,
  pathNames,
  summarize,
  type CreatorPath,
  type Run,
  type SampleError,
  type Sample,
} from '../../lib/creator-benchmark';

const requireLocal = createRequire(resolve('package.json'));
const { build }: typeof import('esbuild') = createRequire(requireLocal.resolve('tsx'))('esbuild');
const host = 'https://fixture.invalid';
const sizes = { mobile: [360, 740], tablet: [768, 1024], desktop: [1280, 800] } as const;
async function bundle() {
  const result = await build({
    entryPoints: ['scripts/creator-benchmark/fixture.tsx'],
    bundle: true,
    write: false,
    jsx: 'automatic',
    alias: { '@': process.cwd() },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [
      {
        name: 'local-link',
        setup(b) {
          b.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            resolveDir: process.cwd(),
            loader: 'tsx',
            contents:
              'export default function Link({prefetch,...props}){return <a {...props} onClick={e=>{e.preventDefault(); document.body.dataset.link=props.href}}/>}',
          }));
        },
      },
    ],
  });
  const css = await requireLocal('postcss')([
    requireLocal('@tailwindcss/postcss')({ base: process.cwd() }),
  ]).process(readFileSync('app/globals.css', 'utf8'), { from: resolve('app/globals.css') });
  return { script: result.outputFiles[0].text, css: css.css as string };
}
const line = {
  key: 'a:dialogue',
  shot: 1,
  field: 'dialogue',
  source: '渡船快到了。',
  current: '渡船快到了。',
  target: 'The ferry is close.',
  issue: '',
};
const version = {
  id: 'one',
  source: 'a'.repeat(64),
  lang: 'en',
  legacy: false,
  active: false,
  created: '2026-01-01',
  lines: [line],
};
function snapshot(changed: boolean) {
  return {
    draftScope: 'a'.repeat(64),
    revision: (changed ? 'c' : 'b').repeat(64),
    masterAvailable: true,
    editions: changed
      ? [{ ...version, id: 'next', lines: [{ ...line, target: 'The ferry is approaching.' }] }, version]
      : [version],
  };
}
async function sample(
  browser: Browser,
  assets: Awaited<ReturnType<typeof bundle>>,
  viewport: { width: number; height: number },
  path: CreatorPath,
  round: number,
): Promise<Sample> {
  const context = await browser.newContext({
    viewport,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  let started = performance.now(),
    steps = 0,
    reads = 0,
    images = 0,
    waitMs = 0;
  const errors = new Set<SampleError>();
  page.on('pageerror', () => errors.add('page-error'));
  const step = async (action: () => Promise<unknown>) => {
    steps++;
    await action();
  };
  const check = (condition: boolean) => {
    if (!condition) throw Error('wrong-result');
  };
  try {
    await page.route('**/*', async (route) => {
      const request = route.request(),
        u = new URL(request.url());
      if (request.method() === 'GET' && u.origin === host) {
        if (u.pathname === '/' + path)
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body style="background:#101218;color:white"><main style="padding:12px"></main></body></html>',
          });
        if (path === 'translation' && u.pathname === '/api/projects/sample/localize')
          return route.fulfill({ json: snapshot(reads++ > 0) });
        if (path === 'grid' && /^\/thumb\/\d+$/.test(u.pathname)) {
          images++;
          return route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#285364"/></svg>',
          });
        }
      }
      errors.add('unexpected-request');
      return route.abort();
    });
    await page.goto(host + '/' + path);
    await page.addStyleTag({ content: assets.css });
    started = performance.now();
    await page.addScriptTag({ content: assets.script });
    await drive(page, path, step, check);
    if (path === 'translation') check(reads === 2);
    if (path === 'grid') check(images > 0 && images < 100);
  } catch (error) {
    errors.add(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'wrong-result');
  } finally {
    waitMs = Math.round(performance.now() - started);
    await context.close();
  }
  return { path, round, steps, waitMs, errors: [...errors] };
}
async function drive(
  page: Page,
  path: CreatorPath,
  step: (act: () => Promise<unknown>) => Promise<void>,
  check: (ok: boolean) => void,
) {
  const press = (key: string) => step(() => page.keyboard.press(key));
  const click = (text: string) => step(() => page.getByText(text, { exact: true }).click());
  switch (path) {
    case 'resume':
      await step(() => page.locator('a[href="/projects/episode-4#series-shot-7"]').click());
      check(await page.evaluate(() => document.body.dataset.link === '/projects/episode-4#series-shot-7'));
      break;
    case 'grid':
      await page.locator('[data-shot="1"] img').waitFor();
      await step(() => page.locator('[data-shot="1000"]').click());
      await page.waitForFunction(() => {
        const node = document.querySelector('[data-shot="1000"] img');
        return node instanceof HTMLImageElement && node.naturalWidth > 0;
      });
      check(
        await page.evaluate(
          () =>
            document.activeElement?.getAttribute('data-shot') === '1000' &&
            document.querySelectorAll('[data-shot]').length === 1000,
        ),
      );
      break;
    case 'inspector':
      await page.getByText('检查第 7 镜').waitFor();
      await press('Tab');
      await press('Enter');
      await page.getByRole('dialog').waitFor();
      await press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.activeElement?.textContent === '检查第 7 镜');
      break;
    case 'stage':
      await step(() => page.locator('[data-stage-nudge] summary').click());
      await step(() => page.getByLabel('向右微调').click());
      await page.locator('output[data-x="0.1"]').waitFor();
      await click('撤销上次移动');
      await page.locator('output[data-x="0"]').waitFor();
      break;
    case 'translation':
      await click('编辑译句');
      await click('开启本页暂存');
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      const box = page.getByLabel('译句 1', { exact: true });
      await step(() => box.fill('The ferry is near.'));
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.getByText('The ferry is approaching.', { exact: false }).waitFor();
      check(
        (await box.inputValue()) === 'The ferry is near.' &&
          (await page.getByText('另存为新译稿').isDisabled()),
      );
  }
}
async function main() {
  const { values: v } = parseArgs({
    options: {
      out: { type: 'string' },
      against: { type: 'string' },
      station: { type: 'string' },
      size: { type: 'string', default: 'desktop' },
      rounds: { type: 'string', default: '3' },
    },
  });
  const station = Number(v.station),
    rounds = Number(v.rounds);
  if (
    !v.out?.endsWith('.json') ||
    !Number.isInteger(station) ||
    station < 1 ||
    station > 9999 ||
    !Number.isInteger(rounds) ||
    rounds < 1 ||
    rounds > 10 ||
    !Object.hasOwn(sizes, v.size!)
  )
    throw Error('options');
  const [width, height] = sizes[v.size as keyof typeof sizes];
  let prior: Run | undefined;
  if (v.against) {
    if (statSync(v.against).size > 1024 * 1024) throw Error('input size');
    prior = JSON.parse(readFileSync(v.against, 'utf8'));
    summarize(prior!);
  }
  const assets = await bundle();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const run: Run = {
      conditions: {
        station,
        system: process.platform + ' ' + release(),
        arch: process.arch,
        cores: cpus().length,
        browser: browser.version(),
        width,
        height,
        count: 1000,
        cache: 'new-context',
        fixture: 'creator-v1',
        rounds,
      },
      samples: [],
    };
    for (let r = 1; r <= rounds; r++)
      for (const path of creatorPaths) {
        const row = await sample(browser, assets, { width, height }, path, r);
        run.samples.push(row);
        console.log(r, pathNames[path], row.steps, row.waitMs, row.errors.join(',') || '通过');
      }
    const report = summarize(run, prior);
    writeFileSync(v.out, JSON.stringify({ ...run, ...report }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    if (report.failures.length) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
main().catch(() => {
  console.error('无法完成基准。请核对本机 Chrome、参数、基线条件与输出文件是否已存在。');
  process.exitCode = 2;
});
