/**
 * v12.187 — 一键多语版:localize 端点结构锁(翻译→校验→资产→apply 链)。
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';

describe('v12.187 · 一键多语版', () => {
  it('localize:auth+归属、非中文校验、结构/语种双校验失败原稿不动、多语资产、apply 备份', () => {
    const r = fs.readFileSync('app/api/projects/[id]/localize/route.ts', 'utf-8');
    expect(r).toContain('getOwnedProject');
    expect(r).toContain("lang === 'zh'");
    expect(r).toContain('cand.shots.length === script.shots.length'); // 提档重试版的结构校验
    expect(r).toContain('needsLanguageFix(translated, lang)');
    expect(r).toContain('script-${lang}');
    expect(r).toContain('saveEdition(');
    expect(fs.readFileSync('lib/repos/editions.ts', 'utf-8')).toContain("'script-original'");
    expect(r).toContain('regenVoiceover');
  });
  it('recompose:regenVoiceover TTS 语种可传(没传按项目语言,逐句看台词)', () => {
    const r = fs.readFileSync('app/api/projects/[id]/recompose/route.ts', 'utf-8');
    // issue #2 起缺省值不再写死在路由里:请求的 > 项目记着的 > 按这句台词判,判法收在 lib/project-language,
    // 真跑(配音引擎收到的语种码)见 tests/project-language-routes
    expect(r).toContain('recomposeLineLanguage({ requested: body?.language, projectLanguage');
    expect(r).not.toContain("body?.language || 'zh'");
  });
});



describe('单独译制成片', () => {
  it('localize:auth+归属、非中文校验、结构/语种双校验失败原稿不动、多语资产、审稿版本独立出片', () => {
    const r = fs.readFileSync('app/api/projects/[id]/film-versions/route.ts', 'utf-8');
    expect(r).toContain('getOwnedProject');
    expect(r).toContain("lang === 'zh'");
    expect(r).toContain('cand.shots.length === script.shots.length'); // 提档重试版的结构校验
    expect(r).toContain('needsLanguageFix(translated, lang)');
    expect(fs.readFileSync('lib/repos/film-version-repo.ts', 'utf8')).toContain('script-${language}');
    expect(r).toContain('saveFilmDraft(');
    expect(r).toMatch(/versionId:\s*body\.versionId/);
    expect(r).not.toContain('updateProjectById(');
    expect(r).toContain('regenVoiceover');
  });
});
