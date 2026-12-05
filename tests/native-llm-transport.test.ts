// Exercise the same stdin/JSON child-process protocol as the production orchestrator.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';

const server = createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    const answer = JSON.parse(body).messages[1].content;
    res.end(JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] }));
  });
});
let endpoint: string;
beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  endpoint = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

async function answer(content: string) {
  const child = spawn(process.execPath, ['scripts/llm-call.mjs'], {
    env: { ...process.env, HTTP_PROXY: 'http://127.0.0.1:1', http_proxy: '', no_proxy: '127.0.0.1' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  const done = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  child.stdin.end(JSON.stringify({ baseURL: endpoint, apiKey: 'fixture', model: 'stub', system: '', user: content, timeout: 3000 }));
  expect(await done).toBe(0);
  return JSON.parse(output);
}

it.each(['<think>unfinished', '<think>just thinking</think>', ''])('allows another model to handle an empty answer (%s)', async raw => {
  expect(await answer(raw)).toMatchObject({ ok: false, error: 'empty model answer' });
});
it('returns the final answer through a proxy-exempt loopback endpoint', async () => {
  expect(await answer('<think>draft</think>{"shots":[]}')).toMatchObject({ ok: true, content: '{"shots":[]}' });
});
