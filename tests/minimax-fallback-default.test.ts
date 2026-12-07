/**
 * 兜底文本模型的默认值:运行时、模型雷达、健康页探针读的是同一个值。
 *
 * 背景(PR #93):此前默认值 `MiniMax-M2.7` 以字面量写在三处。MiniMax 官方已于 2026-11-18 下线
 * M2.5 / M2.7 系列 —— 按量计费的调用从那天起不再可用,套餐用户的旧名被路由到 M3.1 Flash。
 * 三处各写各的,换默认值时漏一处,健康页探的就不是运行时真用的那个模型。
 * PR #93 把它收成一个常量 `DEFAULT_FALLBACK_MODEL`,健康页改读运行时的 getter。
 *
 * 这里守两件事:
 *   ① 三处同源:没设环境变量时都等于那个常量;设了都跟着环境变量走。
 *   ② 模型雷达对它仍然两头都对:清单里只有更旧的型号 → 不建议;有更新的 → 建议。
 *      (PR 改了原断言后只剩「不建议」那一半;一个只会说「没有更新」的雷达坏了也看不出来。)
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_CONFIG, DEFAULT_FALLBACK_MODEL } from '@/lib/config';
import { MODULE_TARGETS, scanLatestModels } from '@/lib/model-scan';

afterEach(() => { vi.unstubAllEnvs(); });

const fallbackTarget = () => MODULE_TARGETS.find((t) => t.module === 'llm-fallback')!;
const scanFallback = async (catalog: string[]) => {
  const report = await scanLatestModels(async (source) => (source === 'fallback' ? catalog : null));
  return report.results.find((r) => r.module === 'llm-fallback')!;
};

describe('兜底文本模型默认值:三处同源', () => {
  it('没设 LLM_FALLBACK_MODEL:运行时与模型雷达都是同一个常量', () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', '');
    expect(API_CONFIG.openai.fallbackModel).toBe(DEFAULT_FALLBACK_MODEL);
    expect(fallbackTarget().defaultModel).toBe(DEFAULT_FALLBACK_MODEL);
  });

  it('设了 LLM_FALLBACK_MODEL:运行时跟着走,雷达报的「当前」也是它', async () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', 'MiniMax-M4');
    expect(API_CONFIG.openai.fallbackModel).toBe('MiniMax-M4');
    expect((await scanFallback(['MiniMax-M4', 'MiniMax-M3'])).current).toBe('MiniMax-M4');
  });

  it('健康页探针用的是运行时那个 getter,不再自己写一份默认值', () => {
    // 这条读源码:探针要发真请求,没法在这里跑。断言的是「路由里不再出现模型名字面量」,
    // 而不是它的具体写法 —— 换成别的读法只要不写死型号就不红。
    const route = readFileSync(join(process.cwd(), 'app/api/health/providers/route.ts'), 'utf8');
    expect(route).toContain('API_CONFIG.openai.fallbackModel');
    expect(route).not.toMatch(/['"`]MiniMax-M\d[\w.-]*['"`]/);
  });
});

describe('兜底文本模型:模型雷达两头都对', () => {
  it('清单里只有更旧的同家族型号 → 不建议(不会把人往回带)', async () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', '');
    const r = await scanFallback(['MiniMax-M2.7', 'MiniMax-M3', 'MiniMax-Music-2.6']);
    expect(r.current).toBe(DEFAULT_FALLBACK_MODEL);
    expect(r.latest).toBeNull();
  });

  it('清单里有更新的同家族型号 → 建议它(正面用例)', async () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', '');
    const r = await scanFallback([DEFAULT_FALLBACK_MODEL, 'MiniMax-M3', 'MiniMax-M9', 'MiniMax-Music-2.6']);
    expect(r.latest).toBe('MiniMax-M9');
  });
});
