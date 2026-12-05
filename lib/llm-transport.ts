import { execFile } from 'node:child_process';
import path from 'node:path';

interface LlmRequest {
  baseURL: string;
  apiKey: string;
  model: string;
  system: string;
  user: string;
  json: boolean;
  maxTokens: number;
  timeout: number;
}

interface LlmResponse {
  ok: boolean;
  content?: string;
  error?: string;
  transportCode?: string;
  finishReason?: string;
  usage?: Record<string, number>;
}

/** The isolated worker accepts credentials on stdin and emits one JSON response. */
export function requestLlm(input: LlmRequest): Promise<LlmResponse> {
  return new Promise(resolve => {
    // This is a runtime Node entry point copied into the image alongside .next.
    const worker = [process.cwd(), 'scripts', 'llm-call.mjs'].join(path.sep);
    const child = execFile('node', [worker], {
      timeout: input.timeout + 10_000,
      maxBuffer: 10 * 1024 * 1024,
    }, (error, stdout) => {
      if (error) {
        resolve({ ok: false, error: error.killed ? 'timeout' : error.message });
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve({ ok: false, error: '无效的模型子进程响应' });
      }
    });
    child.stdin?.on('error', () => { /* exit/execFile callback reports an early close */ });
    child.stdin?.end(JSON.stringify(input));
  });
}
