/**
 * v13.19 · 图片优化接口 /_next/image 只处理本地图片。
 *
 * 首个公开版本起 next.config.ts 里是 `remotePatterns: [{ protocol: 'https', hostname: '**' }]`:
 * 任何未登录访客都能让服务端去取并转码任意 HTTPS 地址的图。Next 16.4.5 修的
 * GHSA-7qx7-33qx-rqx2(dangerouslyAllowSVG 为 false 时仍能让优化器处理攻击者给的 SVG)正是经它命中。
 * 全站只有首页一张本地图在用 next/image,这条通配从来没有读者 —— 去掉。
 *
 * 判定用 Next 自己的匹配函数,不自己写一份规则。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { matchRemotePattern } from 'next/dist/shared/lib/match-remote-pattern';
import nextConfig from '../next.config';

type Pattern = Parameters<typeof matchRemotePattern>[0];
const patterns = ((nextConfig.images?.remotePatterns ?? []) as Pattern[]);
const OUTSIDE = [
  'https://attacker.example/evil.svg',
  'https://cdn.midjourney.com/a/b.png',
  'https://example.com/x.jpg?y=1',
];
const allowed = (ps: Pattern[], url: string) => ps.some((p) => matchRemotePattern(p, new URL(url)));

describe('v13.19 · next.config.ts 不再放行任意远程图', () => {
  it('对照:修前那条通配,按 Next 自己的匹配函数确实放行任意 HTTPS 地址', () => {
    const before: Pattern[] = [{ protocol: 'https', hostname: '**' }];
    for (const u of OUTSIDE) expect(allowed(before, u), u).toBe(true);
  });

  it('现在的配置对这些地址一个都不放行', () => {
    for (const u of OUTSIDE) expect(allowed(patterns, u), u).toBe(false);
  });

  it('没有只由通配符组成的 hostname(以后加域名要写具体的)', () => {
    for (const p of patterns) {
      const host = String((p as { hostname?: string }).hostname ?? '');
      expect(host.replace(/[*.]/g, ''), `hostname「${host}」只有通配符`).not.toBe('');
    }
  });

  it('没有打开会放大这个接口暴露面的开关', () => {
    const images = (nextConfig.images ?? {}) as Record<string, unknown>;
    expect(images.domains ?? []).toEqual([]);
    expect(images.dangerouslyAllowSVG ?? false).toBe(false);
    expect(images.dangerouslyAllowLocalIP ?? false).toBe(false);
  });
});

/** next/image 的两个入口。legacy 那个走的是同一个优化接口。 */
const IMAGE_MODULES = new Set(['next/image', 'next/legacy/image']);

type Usage = { file: string; src: string; local: boolean };
/**
 * 一个文件里对 next/image 的使用。
 * - usages:每个 `<默认导入名 src=…>` 的 src 写法;
 * - opaque:静态看不出 src 的用法(命名空间导入、getImageProps、把组件赋给别的变量再用)—— 一律算不合规,
 *   因为去掉通配之后它们一旦指向远程图就是运行时 400。
 */
function scanImageUsage(file: string, text: string): { usages: Usage[]; opaque: string[] } {
  const usages: Usage[] = [];
  const opaque: string[] = [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = new Set<string>();
  sf.forEachChild((n) => {
    if (!ts.isImportDeclaration(n) || !ts.isStringLiteral(n.moduleSpecifier) || !IMAGE_MODULES.has(n.moduleSpecifier.text)) return;
    const clause = n.importClause;
    if (clause?.name) names.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) opaque.push(`${file}: 命名空间导入 ${bindings.name.text}`);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (imported === 'default') names.add(el.name.text);
        else if (imported === 'getImageProps') opaque.push(`${file}: getImageProps`);
      }
    }
  });
  if (!names.size) return { usages, opaque };
  const visit = (n: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && names.has(n.tagName.getText(sf))) {
      const attr = n.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'src') as ts.JsxAttribute | undefined;
      const hasSpread = n.attributes.properties.some((a) => ts.isJsxSpreadAttribute(a));
      const init = attr?.initializer;
      const literal = init && ts.isStringLiteral(init) ? init.text : null;
      usages.push({
        file,
        src: init ? init.getText(sf) : hasSpread ? '(src 来自展开属性)' : '(没有 src)',
        local: literal !== null && literal.startsWith('/') && !literal.startsWith('//'),
      });
    } else if (ts.isIdentifier(n) && names.has(n.text) && !ts.isImportClause(n.parent) && !ts.isImportSpecifier(n.parent)
      && !ts.isJsxSelfClosingElement(n.parent) && !ts.isJsxOpeningElement(n.parent) && !ts.isJsxClosingElement(n.parent)) {
      // 导入名被当成值用(赋给别的变量、传给高阶组件…):之后怎么渲染就看不见了
      opaque.push(`${file}: ${n.text} 被当成值使用`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { usages, opaque };
}

describe('v13.19 · 扫描器自己认得出各种写法(否则下面那条「全是本地图」可能只是没扫到)', () => {
  const scan = (code: string) => scanImageUsage('x.tsx', code);

  it('本地路径字面量 → 合规', () => {
    expect(scan(`import Image from 'next/image';\nexport const A = () => <Image src="/a.jpg" alt="" />;`))
      .toEqual({ usages: [{ file: 'x.tsx', src: '"/a.jpg"', local: true }], opaque: [] });
  });

  it.each([
    ['远程地址字面量', `import Image from 'next/image';\nexport const A = () => <Image src="https://cdn.example.com/a.png" alt="" />;`],
    ['协议相对地址', `import Image from 'next/image';\nexport const A = () => <Image src="//cdn.example.com/a.png" alt="" />;`],
    ['变量', `import Image from 'next/image';\nexport const A = ({ u }: { u: string }) => <Image src={u} alt="" />;`],
    ['换了导入名', `import Img from 'next/image';\nexport const A = () => <Img src="https://cdn.example.com/a.png" alt="" />;`],
    ['next/legacy/image', `import LegacyImg from 'next/legacy/image';\nexport const A = () => <LegacyImg src="https://cdn.example.com/a.png" alt="" />;`],
    ['default as 写法', `import { default as Pic } from 'next/image';\nexport const A = () => <Pic src="https://cdn.example.com/a.png" alt="" />;`],
    ['src 来自展开属性', `import Image from 'next/image';\nexport const A = (p: any) => <Image {...p} alt="" />;`],
  ])('%s → 判为不合规', (_name, code) => {
    const r = scan(code);
    expect(r.usages).toHaveLength(1);
    expect(r.usages[0].local).toBe(false);
  });

  it.each([
    ['命名空间导入', `import * as NI from 'next/image';\nexport const A = () => <NI.default src="https://x.example/a.png" alt="" />;`],
    ['getImageProps', `import { getImageProps } from 'next/image';\nexport const p = getImageProps({ src: 'https://x.example/a.png', alt: '', width: 1, height: 1 });`],
    ['把组件赋给别的变量', `import Image from 'next/image';\nconst Pic = Image;\nexport const A = () => <Pic src="https://x.example/a.png" alt="" />;`],
  ])('%s → 记为「静态看不出」', (_name, code) => {
    expect(scan(code).opaque.length).toBeGreaterThan(0);
  });

  it('不用 next/image 的文件 → 什么都不报', () => {
    expect(scan(`export const A = () => <img src="https://x.example/a.png" alt="" />;`)).toEqual({ usages: [], opaque: [] });
  });
});

describe('v13.19 · 用 next/image 的地方都只用本地图(否则去掉通配会让它 400)', () => {
  const ROOTS = ['app', 'components', 'lib', 'hooks', 'stores'];
  const files: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx|ts|jsx|js)$/.test(e.name)) files.push(p);
    }
  };
  for (const r of ROOTS) walk(r);

  const usages: Usage[] = [];
  const opaque: string[] = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf-8');
    if (!/next\/(legacy\/)?image/.test(text)) continue;
    const r = scanImageUsage(file, text);
    usages.push(...r.usages);
    opaque.push(...r.opaque);
  }

  it('窗口自证:扫到了首页那一处', () => {
    expect(files.length).toBeGreaterThan(300);
    expect(usages.map((u) => `${u.file}:${u.src}`)).toContain('app/page.tsx:"/hero-cover.jpg"');
  });

  it('每一处的 src 都是以 / 开头的本地路径字面量', () => {
    const remote = usages.filter((u) => !u.local);
    expect(remote, '这些 <Image> 的 src 不是本地路径字面量 —— 要么改用 <img>,要么在 next.config.ts 按具体域名加 remotePatterns').toEqual([]);
  });

  it('没有静态看不出 src 的用法', () => {
    expect(opaque).toEqual([]);
  });

  it('没有手拼 /_next/image 地址的代码', () => {
    const hits = files.filter((f) => fs.readFileSync(f, 'utf-8').includes('/_next/image'));
    expect(hits).toEqual([]);
  });
});
