import '@testing-library/jest-dom';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// v8.3 P1 / v12.321: next/font/* 是 Next 的**构建期** helper,在 vitest/jsdom 下
// 无法真正执行(google 版还会 fetch Google Fonts,实测把 transform 拖到 268s → 全套超时)。
// stub 成只返回 variable/className 的工厂,让 app/layout.tsx 能被 vite 解析。
//
// v12.321 起 layout 用的是 `next/font/local`(字体文件进仓,构建不再依赖外网);
// `next/font/google` 已无人 import,故只保留 local 的 stub —— 留一个没人用的 mock
// 是会烂掉的死代码。
const fontStub = () => ({ variable: '--font-stub', className: 'font-stub', style: { fontFamily: 'stub' } });
vi.mock('next/font/local', () => ({ default: fontStub }));

// 每个测试后清理
afterEach(() => {
  cleanup();
});

// In-memory localStorage 实现 — 真正可读写, 测试可断言内容
// (此前是裸 vi.fn() 桩, 任何 setItem 都被吃掉, getItem 永远 undefined,
//  导致 wizard 草稿等测试无法验证 "保存到 localStorage")
const __localStore = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => (__localStore.has(key) ? __localStore.get(key)! : null),
  setItem: (key: string, value: string) => { __localStore.set(key, String(value)); },
  removeItem: (key: string) => { __localStore.delete(key); },
  clear: () => { __localStore.clear(); },
  key: (i: number) => Array.from(__localStore.keys())[i] ?? null,
  get length() { return __localStore.size; },
};
global.localStorage = localStorageMock as any;
if (typeof window !== 'undefined') {
  // Existing UI fixtures use Simplified Chinese. Locale tests override the browser
  // getter or set qfmj-locale explicitly, independently of the test machine.
  Object.defineProperty(window.navigator, 'language', { configurable: true, get: () => 'zh-CN' });
  Object.defineProperty(window, 'localStorage', {
    value: localStorageMock,
    writable: true,
    configurable: true,
  });
}

// Mock window.matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation(query => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// v2.13.3: Polyfill IntersectionObserver (jsdom 没有, framer-motion useInView 依赖它)
class IntersectionObserverPolyfill {
  constructor(_cb: any, _opts?: any) {}
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  takeRecords = vi.fn(() => []);
  root = null;
  rootMargin = '';
  thresholds = [];
}
(global as any).IntersectionObserver = IntersectionObserverPolyfill;
if (typeof window !== 'undefined') {
  (window as any).IntersectionObserver = IntersectionObserverPolyfill;
}

// ResizeObserver 也顺手 polyfill (有些 framer-motion 路径用)
class ResizeObserverPolyfill {
  constructor(_cb: any) {}
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}
(global as any).ResizeObserver = ResizeObserverPolyfill;
if (typeof window !== 'undefined') {
  (window as any).ResizeObserver = ResizeObserverPolyfill;
}
