// Exercise the same stdin/JSON child-process protocol as the production orchestrator.
import { requestLlm } from '@/lib/llm-transport';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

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

afterEach(() => vi.unstubAllEnvs());

function answer(content: string) {
  vi.stubEnv('HTTP_PROXY', 'http://127.0.0.1:1');
  vi.stubEnv('http_proxy', '');
  vi.stubEnv('no_proxy', '127.0.0.1');
  return requestLlm({ baseURL: endpoint, apiKey: 'fixture', model: 'stub', system: '', user: content, json: true, maxTokens: 32, timeout: 3000 });
}

it.each(['<think>unfinished', '<think>just thinking</think>', ''])('allows another model to handle an empty answer (%s)', async raw => {
  expect(await answer(raw)).toMatchObject({ ok: false, error: 'empty model answer' });
});
it('returns the final answer through a proxy-exempt loopback endpoint', async () => {
  expect(await answer('<think>draft</think>{"shots":[]}')).toMatchObject({ ok: true, content: '{"shots":[]}' });
});
