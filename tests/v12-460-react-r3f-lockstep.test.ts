/**
 * v12.460 · React 与 @react-three/fiber 同步升级。
 *
 * #48 #49(2026-09-17)因 r3f 9.7 的 peer 是 react「>=19 <19.3」被关掉,dependabot.yml 挡住了 >=19.3,
 * 并在**注释**里写下解锁条件。r3f 9.8.0 在 09-22 就支持了 19.3 —— 但这件事**没有任何东西会提醒**:
 * 挡板让 dependabot 不再开 PR,注释又没人去读,于是「已经能升了」静默躺了一周多。
 *
 * 这里把注释里的解锁条件变成测试:挡板必须**正好**等于已装 r3f 的 peer 上限。
 * r3f 放宽上限(能升了)或有人只升了一边(会 ERESOLVE),这条都会红,并告诉你该做什么。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { parse } from 'yaml';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf-8'));
const r3f = JSON.parse(fs.readFileSync('node_modules/@react-three/fiber/package.json', 'utf-8'));
const installed = (name: string) => JSON.parse(fs.readFileSync(`node_modules/${name}/package.json`, 'utf-8')).version as string;
const minor = (v: string) => v.split('.').slice(0, 2).join('.');

/** r3f peer 里 react 的上限,如「>=19 <19.4」→ '19.4';没有上限 → null */
function peerCeiling(range: string): string | null {
  const m = range.match(/<\s*(\d+)\.(\d+)(?:\.0)?(?:\s|$)/);
  return m ? `${m[1]}.${m[2]}` : null;
}

const dependabot = parse(fs.readFileSync('.github/dependabot.yml', 'utf-8')) as {
  updates: Array<{ 'package-ecosystem': string; ignore?: Array<{ 'dependency-name': string; versions?: string[] }> }>;
};
const npmIgnores = dependabot.updates.find((u) => u['package-ecosystem'] === 'npm')?.ignore ?? [];
const blockOf = (name: string) => npmIgnores.find((i) => i['dependency-name'] === name)?.versions ?? [];

const LOCKSTEP = ['react', 'react-dom', '@types/react', '@types/react-dom'];

/**
 * package.json 里 react / react-dom 的范围是否合规;合规返回 null,否则返回原因。
 * 三条:① 用 `~主.次.补丁`(^ 或裸范围会放行下一个次版本);② 与已装版本同一个次版本;
 * ③ 范围起点不高于已装版本(否则 lockfile 与 package.json 对不上)。补丁号本身不限。
 */
function tildeRangeProblem(range: string | undefined, installedVersion: string): string | null {
  const m = typeof range === 'string' ? range.match(/^~(\d+)\.(\d+)\.(\d+)$/) : null;
  if (!m) return `必须用 ~主.次.补丁 锁在当前次版本,实际 ${range}`;
  const [iMaj, iMin, iPatch] = installedVersion.split('.').map(Number);
  if (Number(m[1]) !== iMaj || Number(m[2]) !== iMin) return `范围 ${range} 与已装的 ${installedVersion} 不在同一个次版本`;
  if (Number(m[3]) > iPatch) return `范围 ${range} 的起点高于已装版本 ${installedVersion}`;
  return null;
}

describe('v12.460 · React 跟着 r3f 的 peer 上限走', () => {
  it('窗口自证:读到的是真的 r3f,且它对 react / react-dom 声明的是同一个区间', () => {
    expect(r3f.name).toBe('@react-three/fiber');
    expect(r3f.peerDependencies.react).toBe(r3f.peerDependencies['react-dom']);
  });

  it('已装的 react / react-dom / 两个类型包在同一个次版本上,且都在 r3f 的 peer 上限之下', () => {
    const ceiling = peerCeiling(r3f.peerDependencies.react);
    const minors = new Set(LOCKSTEP.map((n) => minor(installed(n))));
    expect([...minors], '四个包必须一起升,类型别跑到运行时前面').toHaveLength(1);
    if (ceiling) {
      const [cMaj, cMin] = ceiling.split('.').map(Number);
      const [maj, min] = [...minors][0].split('.').map(Number);
      expect(maj * 1000 + min, `react ${[...minors][0]} 超出了 r3f 的 peer 上限 <${ceiling}`).toBeLessThan(cMaj * 1000 + cMin);
    }
  });

  it('package.json 用 ~ 锁在当前次版本(^ 会被 npm 解析到下一个次版本,撞 r3f 的上限)', () => {
    for (const n of ['react', 'react-dom']) {
      expect(tildeRangeProblem(pkg.dependencies[n], installed(n)), `${n}: ${pkg.dependencies[n]}`).toBeNull();
    }
    expect(pkg.dependencies.react, 'react 与 react-dom 的范围必须写成一样').toBe(pkg.dependencies['react-dom']);
  });

  // v13.19:原来这里要求范围**必须**写成 `~次版本.0`。Dependabot 升补丁时会把范围一起抬(~19.3.0 → ~19.3.1),
  // 于是每次 React 出补丁这条都红(#85、#86),而补丁升级恰恰是这条规则想放行的。判据改成下面三条。
  it.each([
    ['~19.3.0', '19.3.1', null],
    ['~19.3.1', '19.3.1', null],
    ['~19.3.0', '19.3.0', null],
    ['^19.3.1', '19.3.1', '必须用 ~'],
    ['19.3.1', '19.3.1', '必须用 ~'],
    ['~19.3', '19.3.1', '必须用 ~'],
    ['>=19.3.0 <19.4.0', '19.3.1', '必须用 ~'],
    ['~19.4.0', '19.3.1', '不在同一个次版本'],
    ['~19.2.9', '19.3.1', '不在同一个次版本'],
    ['~19.3.2', '19.3.1', '高于已装版本'],
    [undefined, '19.3.1', '必须用 ~'],
  ])('范围 %s、已装 %s → %s', (range, inst, problem) => {
    const got = tildeRangeProblem(range as string | undefined, inst);
    if (problem === null) expect(got).toBeNull();
    else expect(got).toContain(problem);
  });

  it('**dependabot 的挡板正好等于 r3f 的 peer 上限** —— r3f 放宽了就红,提醒去升', () => {
    const ceiling = peerCeiling(r3f.peerDependencies.react);
    if (ceiling === null) {
      // r3f 不再设上限:挡板该整个删掉
      expect(LOCKSTEP.flatMap(blockOf), 'r3f 已不设 react 上限 —— 删掉 dependabot.yml 里这四条挡板,把 React 升上去').toEqual([]);
      return;
    }
    for (const n of LOCKSTEP) {
      expect(blockOf(n), `${n} 的挡板应为 >=${ceiling}.0(r3f peer 上限 <${ceiling});不相等说明 r3f 已放宽、可以升了,或挡板没跟着改`)
        .toEqual([`>=${ceiling}.0`]);
    }
  });
});
