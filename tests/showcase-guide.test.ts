import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { breakDown } from '../lib/script-intent';

const load = (path: string) => readFileSync(path, 'utf8');
const pages = ['README.md', 'README.zh-CN.md', 'docs/modelscope-intro.md'];

describe('first scene walkthrough', () => {
  it.each(pages)('splits the actual example in %s without a model call', (file) => {
    const example = /```text\n([^`]+)\n```/.exec(load(file))?.[1];
    expect(example).toBeTruthy();
    expect(breakDown(example!, 'split')).toMatchObject({
      ok: true,
      spoken: 2,
      shots: [
        { characters: ['女儿'], dialogue: '爸，是我。' },
        { characters: [], dialogue: '', action: expect.stringContaining('照片') },
        { characters: ['父亲'], dialogue: expect.stringContaining('小姑娘') },
      ],
    });
  });

  it('the ModelScope card serves the Chinese walkthrough and its own media', () => {
    const source = load('README.zh-CN.md');
    const card = load('docs/modelscope-intro.md');
    const media = [...source.matchAll(/(?:src="|!\[[^\]]*\]\()(assets\/[^"()]+\.(?:jpg|png|gif|webp))/g)];
    expect(media.map(match => match[1])).toContain('assets/showcase/lens-CN.gif');
    for (const [, path] of media) {
      expect(card).toContain('https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/' + path);
    }
    expect(card).toContain('导入演示工程《雨夜信号》');
    expect(card).not.toMatch(/(?:src="|\]\()assets\//);
  });
});
