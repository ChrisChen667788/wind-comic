/**
 * 发版工具(scripts/release.mjs)与版本台账。
 *
 * 这套工具要防的都是真出过的事(见 docs/RELEASING.md §1、§8):
 *   · 版本号被预先占用,两个会话撞号;
 *   · 发版提交的标题没按 `vX.Y: …` 写,回填脚本认不出(v13.20 的 `release: v13.20.0 …`);
 *   · 台账里的行放错位置、竖线没转义、行尾少竖线(第一次跑 verify 就查出 18 处)。
 *
 * 前半是纯函数:每条负面用例只放一个缺陷 —— 一条里放两个,其中一个被漏判也看不出来。
 * 后半用两个临时克隆把「两个会话抢同一个号」真跑一遍:先到的发出去,后到的被拦、改号、再发。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseVersion, compareVersions, nextVersion, subjectPrefix, subjectMatchesVersion,
  splitCells, versionRows, mainTable, auditLedger, auditReleaseCommit,
  scaffoldRow, pendingLocalRows, renumberRow, normalizeRows, suspiciousFiles, tagPushCommand,
} from '../scripts/release.mjs';

const TODAY = '2026-12-08';
const HEAD = '| 版本 | 日期 | commit | 交付 |\n|---|---|---|---|';
const row = (v: string, date = '2026-12-01', hash = '`abc1234`', desc = '说明') => `| **v${v}** | ${date} | ${hash} | ${desc} |`;
const ledger = (...rows: string[]) => `# 版本\n\n${HEAD}\n${rows.join('\n')}\n\n后面的正文\n`;

const GOOD = ledger(
  row('13.23.0', '2026-12-08', '`待填`', '**这一版**。做了什么'),
  row('13.22.0', '2026-12-08', '`ce53e5e9`'),
  row('13.21.0', '2026-12-07', '`a456008b`'),
);
const audit = (versionsMd: string, extra: Partial<{ pkgVersion: string; today: string; retired: string[] }> = {}) =>
  auditLedger({ versionsMd, pkgVersion: '13.23.0', today: TODAY, ...extra });

describe('版本号', () => {
  it('只认严格的 X.Y.Z', () => {
    expect(parseVersion('13.22.0')).toEqual([13, 22, 0]);
    for (const bad of ['13.22', 'v13.22.0', '13.22.0-beta.1', '', undefined, '13.22.0.1']) expect(parseVersion(bad as string)).toBeNull();
  });

  it('比较按数值不按字符串(13.9.0 < 13.10.0);比不了就抛,不悄悄算成相等', () => {
    expect(compareVersions('13.9.0', '13.10.0')).toBeLessThan(0);
    expect(compareVersions('13.22.1', '13.22.0')).toBeGreaterThan(0);
    expect(compareVersions('13.22.0', '13.22.0')).toBe(0);
    expect(() => compareVersions('13.22', '13.22.0')).toThrow(/X\.Y\.Z/);
  });

  it('下一个号:默认次版本 +1 并把补丁归零;补丁、主版本各自的规则', () => {
    expect(nextVersion('13.22.0')).toBe('13.23.0');
    expect(nextVersion('13.8.1')).toBe('13.9.0');
    expect(nextVersion('13.8.0', 'patch')).toBe('13.8.1');
    expect(nextVersion('13.22.3', 'major')).toBe('14.0.0');
    expect(() => nextVersion('13.22')).toThrow();
    expect(() => nextVersion('13.22.0', 'hotfix' as 'minor')).toThrow(/不认识/);
  });

  it('提交标题前缀:补丁号为 0 时省略,不为 0 时不能省', () => {
    expect(subjectPrefix('13.23.0')).toBe('v13.23');
    expect(subjectPrefix('13.8.1')).toBe('v13.8.1');
  });

  it.each([
    ['v13.23: 做了什么', true],
    ['v13.23.0: 做了什么', true],
    ['v13.23：全角冒号也认', true],
    ['v13.23', true],
    ['release: v13.23.0 做了什么', false],   // v13.20 就是这么写漏的
    ['chore(release): v13.23.0', false],     // 旧 release.sh 的写法
    ['v13.230: 号不对', false],
    ['v13.2: 号不对', false],
    ['v13.23.1: 是补丁版', false],
    ['V13.23: 大写', false],
    ['', false],
  ])('「%s」是不是 13.23.0 的发版标题 → %s', (subject, expected) => {
    expect(subjectMatchesVersion(subject, '13.23.0')).toBe(expected);
  });

  it('补丁版的标题必须带补丁号', () => {
    expect(subjectMatchesVersion('v13.8.1: 修', '13.8.1')).toBe(true);
    expect(subjectMatchesVersion('v13.8: 修', '13.8.1')).toBe(false);
  });
});

describe('读 VERSIONS.md', () => {
  it('按没转义的竖线分列;转义的竖线留在说明里', () => {
    expect(splitCells('| **v1.2.0** | 2026-01-01 | `abc1234` | 开关 `on\\|off` |')).toEqual(
      ['**v1.2.0**', '2026-01-01', '`abc1234`', '开关 `on\\|off`'],
    );
    expect(splitCells('| **v1.2.0** | 2026-01-01 | `abc1234` | 开关 `on|off` |')).toHaveLength(5);
  });

  it('两个反斜杠后面的竖线是真的列分隔(第一个反斜杠转义的是第二个),三个才又是转义', () => {
    expect(splitCells('| **v1.2.0** | 2026-01-01 | `abc1234` | 路径 a\\\\|b |')).toHaveLength(5);
    expect(splitCells('| **v1.2.0** | 2026-01-01 | `abc1234` | 路径 a\\\\\\|b |')).toHaveLength(4);
  });

  it('主表从当前版本那一行开始往下连续;它上面连着的旧行不算', () => {
    const md = `${HEAD}\n${row('12.399.0')}\n${row('13.23.0')}\n${row('13.22.0')}\n\n${row('2.1.0')}`;
    expect(mainTable(md, '13.23.0')!.map((r) => r.version)).toEqual(['13.23.0', '13.22.0']);
    expect(mainTable(md, '13.99.0')).toBeNull();
    expect(versionRows(md)).toHaveLength(4);
  });
});

describe('台账核对:没问题的台账不报', () => {
  it('三行、递减、4 列、日期和提交号都对 → 0 个问题', () => {
    expect(audit(GOOD)).toEqual([]);
  });

  it('今天发、行里写的是明天(发版人在东八区,CI 在 UTC)→ 不算未来', () => {
    expect(audit(GOOD, { today: '2026-12-07' })).toEqual([]);
  });

  it('登记过的跳号不报', () => {
    const md = ledger(row('13.23.0', '2026-12-08', '`待填`'), row('13.20.0'));
    expect(audit(md, { retired: ['13.21.0', '13.22.0'] })).toEqual([]);
  });

  it('补丁版夹在中间不算跳号', () => {
    const md = ledger(row('13.23.0', '2026-12-08', '`待填`'), row('13.22.1'), row('13.22.0'));
    expect(audit(md)).toEqual([]);
  });

  it('跨大版本不查跳号(13.0.0 下面是 12.473.0)', () => {
    const md = ledger(row('13.0.0', '2026-10-15', '`待填`'), row('12.473.0'));
    expect(audit(md, { pkgVersion: '13.0.0' })).toEqual([]);
  });
});

describe('台账核对:每种毛病各报各的(一条用例只放一个缺陷)', () => {
  /** 恰好报出一个问题时返回它;不是恰好一个,就在这里失败并把报出来的全部列出 */
  const only = (md: string, extra = {}): string => {
    const problems = audit(md, extra);
    expect(problems, problems.join('\n')).toHaveLength(1);
    return problems[0];
  };

  it('package.json 的版本不是 X.Y.Z', () => expect(only(GOOD, { pkgVersion: '13.23' })).toMatch(/不是严格的 X\.Y\.Z/));

  it('改了 package.json,VERSIONS.md 里没有这一行', () => {
    expect(only(ledger(row('13.22.0'), row('13.21.0')))).toMatch(/没有 v13\.23\.0 这一行/);
  });

  it('表顶多出一行更新的版本,而 package.json 没跟上', () => {
    expect(only(ledger(row('13.24.0', '2026-12-08', '`待填`'), ...GOOD.split('\n').filter((l) => l.startsWith('| **v'))))).toMatch(/最新的一行是 v13\.24\.0/);
  });

  it('同一个版本号出现两次(两个会话取了同一个号,合并时两行都留下了)', () => {
    expect(only(ledger(row('13.23.0', '2026-12-08', '`待填`'), row('13.22.0'), row('13.21.0')) + row('13.21.0'))).toMatch(/v13\.21\.0 在 VERSIONS\.md 里出现了两次/);
  });

  it('说明里有没转义的竖线 → 那一行不是 4 列', () => {
    expect(only(ledger(row('13.23.0', '2026-12-08', '`待填`', '开关 `on|off`'), row('13.22.0')))).toMatch(/应当恰好 4 列,现在是 5 列/);
  });

  it('行尾少了竖线 → 少读一列', () => {
    expect(only(ledger(row('13.23.0', '2026-12-08', '`待填`').replace(/ \|$/, ''), row('13.22.0')))).toMatch(/应当恰好 4 列,现在是 3 列/);
    // 内部多一个分隔符、行尾少一个时,单看列数恰好是四列。转义竖线也不是行尾。
    for (const tail of ['文字', '末尾\\|  ']) {
      const bad = row('13.23.0', '2026-12-08', '`待填`', '🎬 开关 `on|off` ' + tail).replace(/ \|$/, '');
      const md = ledger(bad, row('13.22.0'));
      expect(only(md)).toMatch(/行尾缺少未转义的竖线/);
      const repaired = normalizeRows(md, '13.23.0');
      expect(repaired.md).toContain('🎬 开关 `on\\|off` ' + tail.trimEnd() + ' |');
      expect(audit(repaired.md)).toEqual([]);
      expect(normalizeRows(repaired.md, '13.23.0').fixed).toBe(0);
    }
  });

  it('日期不存在(2 月 30 日)', () => {
    expect(only(ledger(row('13.23.0', '2026-02-30', '`待填`'), row('13.22.0')))).toMatch(/不是真实的 YYYY-MM-DD/);
  });

  it('日期在未来(超过一天的余量)', () => {
    expect(only(ledger(row('13.23.0', '2026-12-10', '`待填`'), row('13.22.0')))).toMatch(/在未来/);
  });

  it('提交号一栏不是 `待填` 也不是十六进制', () => {
    expect(only(ledger(row('13.23.0', '2026-12-08', '`TBD`'), row('13.22.0')))).toMatch(/提交号一栏/);
  });

  it('行放错了位置(下面一行反而更新)', () => {
    // 补丁行排在了它的基础版本上面的反方向:同一个次版本,所以只有「顺序」这一个问题
    expect(only(ledger(row('13.23.0', '2026-12-08', '`待填`'), row('13.22.0'), row('13.22.1')))).toMatch(/严格递减/);
  });

  it('整行放错位置时会同时报出顺序和跳号(真实台账里 v12.394 / v12.399 就是这样被发现的)', () => {
    const problems = audit(ledger(row('13.23.0', '2026-12-08', '`待填`'), row('13.21.0'), row('13.22.0')));
    expect(problems.some((p) => /严格递减/.test(p))).toBe(true);
    expect(problems.some((p) => /跳过了 v13\.22\.0/.test(p))).toBe(true);
  });

  it('跳过了一个号,又没登记', () => {
    expect(only(ledger(row('13.23.0', '2026-12-08', '`待填`'), row('13.21.0')))).toMatch(/跳过了 v13\.22\.0/);
  });

  it('第一行的说明还是占位文字', () => {
    expect(only(ledger(row('13.23.0', '2026-12-08', '`待填`', '**TODO 一句话标题**'), row('13.22.0')))).toMatch(/占位文字/);
    expect(only(ledger(row('13.23.0', '2026-12-08', '`待填`', '全量 vitest __FILES__ 个文件'), row('13.22.0')))).toMatch(/占位文字/);
  });

  it('占位文字只查第一行:历史行里出现 TODO 这个词不算', () => {
    expect(audit(ledger(row('13.23.0', '2026-12-08', '`待填`'), row('13.22.0', '2026-12-08', '`ce53e5e9`', '清掉了三处 TODO')))).toEqual([]);
  });
});

describe('发布前的两件事', () => {
  const ok = { pkgVersion: '13.23.0', originVersion: '13.22.0', headSubject: 'v13.23: 做了什么' };

  it('号比远端新、标题对 → 不报', () => expect(auditReleaseCommit(ok)).toEqual([]));

  it('号没往前走(没取号,或者被别人发掉了)', () => {
    const p = auditReleaseCommit({ ...ok, originVersion: '13.23.0' });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/不比远端的 13\.23\.0 新/);
  });

  it('标题没按约定写', () => {
    const p = auditReleaseCommit({ ...ok, headSubject: 'release: v13.23.0 做了什么' });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/要以「v13\.23: 」开头/);
  });
});

describe('改 VERSIONS.md 的三个动作', () => {
  it('占行:插在上一版那一行的正上方,带 `待填` 和占位说明;已经有了就不动', () => {
    const md = ledger(row('13.22.0'), row('13.21.0'));
    const out = scaffoldRow(md, '13.23.0', TODAY, '13.22.0');
    const rows = versionRows(out);
    expect(rows.map((r) => r.version)).toEqual(['13.23.0', '13.22.0', '13.21.0']);
    expect(rows[0].cells).toHaveLength(4);
    expect(rows[0].cells[1]).toBe(TODAY);
    expect(rows[0].cells[2]).toBe('`待填`');
    expect(scaffoldRow(out, '13.23.0', TODAY, '13.22.0')).toBe(out);
    expect(() => scaffoldRow(md, '13.23.0', TODAY, '13.99.0')).toThrow(/找不到上一版/);
    // 刚占的行过不了核对 —— 占位说明必须被写掉
    expect(auditLedger({ versionsMd: out, pkgVersion: '13.23.0', today: TODAY }).join('\n')).toMatch(/占位文字/);
  });

  it('撞号后合并、两行同号都留下了:原文和远端不一样的那一行是我的,改号的只有它', () => {
    const theirs = row('13.23.0', '2026-12-08', '`待填`', '对方先发的那一版');
    const mine = row('13.23.0', '2026-12-08', '`待填`', '我这一版');
    const originMd = ledger(theirs, row('13.22.0'));
    const merged = ledger(mine, theirs, row('13.22.0'));
    const pending = pendingLocalRows(merged, originMd, '13.23.0');
    expect(pending).toHaveLength(1);
    expect(pending[0].raw).toBe(mine);

    const out = renumberRow(merged, pending[0].lineNo, '13.24.0', '2026-12-09');
    expect(versionRows(out).map((r) => r.version)).toEqual(['13.24.0', '13.23.0', '13.22.0']);
    expect(versionRows(out)[0].cells).toEqual(['**v13.24.0**', '2026-12-09', '`待填`', '我这一版']);
    expect(auditLedger({ versionsMd: out, pkgVersion: '13.24.0', today: '2026-12-09' })).toEqual([]);
  });

  it('远端最新那一行只是行尾多了空格 / 换行符是 CRLF / 被我改过措辞 → 都不是「我占的」(第一版会把它改号)', () => {
    const latest = row('13.22.0', '2026-12-08', '`待填`', '远端已经发出去的最新一版');
    const originMd = ledger(latest, row('13.21.0'));
    for (const local of [
      ledger(`${latest}   `, row('13.21.0')),
      ledger(latest, row('13.21.0')).replace(/\n/g, '\r\n'),
      ledger(row('13.22.0', '2026-12-08', '`待填`', '远端已经发出去的最新一版(顺手改了个错字)'), row('13.21.0')),
    ]) {
      expect(pendingLocalRows(local, originMd, '13.22.0')).toEqual([]);
    }
  });

  it('撞号且本地文件是 CRLF:对方那一行每行尾多了 \\r,仍然认得出它是对方的,改号的只有我那一行', () => {
    const theirs = row('13.23.0', '2026-12-08', '`待填`', '对方先发的那一版');
    const mine = row('13.23.0', '2026-12-08', '`待填`', '我这一版');
    const originMd = ledger(theirs, row('13.22.0'));
    const mergedCrlf = ledger(mine, theirs, row('13.22.0')).replace(/\n/g, '\r\n');
    const pending = pendingLocalRows(mergedCrlf, originMd, '13.23.0');
    expect(pending.map((r) => r.cells[3])).toEqual(['我这一版']);
  });

  it('比远端新的 `待填` 行是我占的;比远端旧的 `待填` 行是历史遗留,不动', () => {
    const originMd = ledger(row('13.22.0', '2026-12-08', '`待填`'), row('13.21.0', '2026-12-07', '`待填`'));
    const local = ledger(row('13.23.0', '2026-12-08', '`待填`', '我这一版'), row('13.22.0', '2026-12-08', '`待填`'), row('13.21.0', '2026-12-07', '`待填`'));
    expect(pendingLocalRows(local, originMd, '13.22.0').map((r) => r.version)).toEqual(['13.23.0']);
  });

  it('已经有提交号的行不能改号(它发出去了)', () => {
    const md = ledger(row('13.23.0', '2026-12-08', '`ce53e5e9`'));
    expect(() => renumberRow(md, versionRows(md)[0].lineNo, '13.24.0', TODAY)).toThrow(/不能改号/);
  });

  it('修行:补行尾竖线、转义说明里的竖线;修完过得了核对,而且不动没毛病的行', () => {
    const broken = ledger(
      row('13.23.0', '2026-12-08', '`待填`', '开关 `on|off`,或 `a|b|c`'),
      row('13.22.0', '2026-12-08', '`ce53e5e9`').replace(/ \|$/, ''),
      row('13.21.0', '2026-12-07', '`a456008b`', '已经转义过的 `x\\|y`'),
    );
    expect(audit(broken).length).toBeGreaterThanOrEqual(2);
    const { md, fixed } = normalizeRows(broken, '13.23.0');
    expect(fixed).toBe(2);
    expect(audit(md)).toEqual([]);
    expect(md).toContain('开关 `on\\|off`,或 `a\\|b\\|c`');
    expect(md).toContain(row('13.21.0', '2026-12-07', '`a456008b`', '已经转义过的 `x\\|y`'));
    expect(normalizeRows(md, '13.23.0').fixed).toBe(0);
  });

  it('修行也认双反斜杠:`a\\\\|b` 里那个竖线是没转义的,要补上转义', () => {
    const broken = ledger(row('13.23.0', '2026-12-08', '`待填`', '路径 a\\\\|b'), row('13.22.0'));
    expect(audit(broken).join('\n')).toMatch(/现在是 5 列/);
    const { md, fixed } = normalizeRows(broken, '13.23.0');
    expect(fixed).toBe(1);
    expect(audit(md)).toEqual([]);
  });
});

describe('补 tag:推送命令逐个点名,不把本机所有 tag 都带上去', () => {
  it('每个版本一个 refs/tags/vX.Y.Z,带不带 v 前缀都认', () => {
    expect(tagPushCommand(['13.1.0', 'v13.2.0'])).toBe('git push origin refs/tags/v13.1.0 refs/tags/v13.2.0');
    expect(tagPushCommand(['12.373.0'], 'upstream')).toBe('git push upstream refs/tags/v12.373.0');
  });

  it('一个 tag 都没有时不给命令(光秃秃的 git push origin 推的是当前分支)', () => {
    expect(tagPushCommand([])).toBe('');
  });

  it('命令里没有 --tags(它会把备份 tag、旧 tag 一起公开)', () => {
    const cmd = tagPushCommand(['13.1.0', '13.2.0', '13.3.0']);
    expect(cmd.split(' ')).not.toContain('--tags');
    expect(cmd.split(' ').filter((a) => a.startsWith('refs/tags/'))).toHaveLength(3);
  });

  it('真跑一次 tags --apply:打印出来的推送命令只点名新建的那个 tag', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-tags-'));
    try {
      const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 't');
      fs.mkdirSync(path.join(dir, 'scripts/lib'), { recursive: true });
      for (const f of ['scripts/release.mjs', 'scripts/lib/is-main.mjs']) fs.copyFileSync(path.join(process.cwd(), f), path.join(dir, f));
      fs.writeFileSync(path.join(dir, 'scripts/release-ledger.json'), JSON.stringify({ tagsFrom: '1.2.0', retired: [] }));
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', version: '1.1.0' }));
      fs.writeFileSync(path.join(dir, 'VERSIONS.md'), ledger(row('1.1.0', '2026-12-01', '`待填`')));
      g('add', '-A'); g('commit', '-q', '-m', 'v1.1: 第一版');
      const hash = g('rev-parse', '--short=8', 'HEAD');
      g('tag', 'backup-private-1'); // 本机才有、不该公开的 tag
      fs.writeFileSync(path.join(dir, 'VERSIONS.md'), ledger(row('1.1.0', '2026-12-01', `\`${hash}\``)));
      const out = execFileSync('node', ['scripts/release.mjs', 'tags', '--apply'], { cwd: dir, encoding: 'utf-8' });
      expect(out).toContain('git push origin refs/tags/v1.1.0');
      expect(out).not.toMatch(/git push \S+ --tags/);
      expect(out).not.toContain('backup-private-1');
      expect(g('tag', '-l')).toContain('v1.1.0');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('提交前:新文件里像密钥的不替人提交', () => {
  it.each([
    '.env.production', '.env.staging', 'deploy/.env.prod', '.env', 'certs/server.pem', 'keys/app.key',
    'id_rsa', '.ssh/id_ed25519', 'credentials.json', 'config/secrets.yaml', 'service-account-prod.json', 'release.keystore',
  ])('「%s」算可疑', (p) => expect(suspiciousFiles([p])).toEqual([p]));

  it.each([
    '.env.example', 'deploy/.env.example', '.env.docker.example', 'docs/RELEASING.md', 'lib/env.ts',
    'tests/secret-scan.test.ts', 'scripts/keygen.mjs', 'public/keyboard.png', 'lib/credentials.ts',
  ])('「%s」不算', (p) => expect(suspiciousFiles([p])).toEqual([]));
});

describe('这个仓库自己的台账和接线', () => {
  const root = process.cwd();
  const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf-8');

  it('当前的 VERSIONS.md 过得了核对(跳号以 scripts/release-ledger.json 为准)', () => {
    const retired = (JSON.parse(read('scripts/release-ledger.json')).retired as Array<{ version: string; reason: string }>);
    for (const r of retired) {
      expect(parseVersion(r.version), `retired 里的 ${r.version}`).not.toBeNull();
      expect(r.reason.length, `v${r.version} 要写明为什么没用`).toBeGreaterThan(5);
    }
    const problems = auditLedger({
      versionsMd: read('VERSIONS.md'),
      pkgVersion: JSON.parse(read('package.json')).version,
      today: new Date().toISOString().slice(0, 10),
      retired: retired.map((r) => r.version),
    })
      // 「第一行还有占位文字」不在这里查:发版途中要先跑全量测试、再把测试数填进那一行,
      // 这条测试本身就在那次全量里 —— 在这里查就成了先有鸡还是先有蛋。它由 preflight / publish 里的 verify 把关
      // (下面「占位说明没写掉 → 过不了核对」那一段真跑过)。
      .filter((p) => !/占位文字/.test(p));
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('作废的号确实不在表里(登记了又出现,说明登记错了)', () => {
    const present = new Set(versionRows(read('VERSIONS.md')).map((r) => r.version));
    const retired = JSON.parse(read('scripts/release-ledger.json')).retired as Array<{ version: string }>;
    for (const r of retired) expect(present.has(r.version), `v${r.version} 登记为作废,却在 VERSIONS.md 里有一行`).toBe(false);
  });

  it('.gitignore 挡得住 .env.<环境> 这类文件,又不会把示例文件挡在外面', () => {
    const ignored = (f: string) => {
      try { execFileSync('git', ['check-ignore', '-q', f], { cwd: root, stdio: 'ignore' }); return true; } catch { return false; }
    };
    for (const f of ['.env', '.env.local', '.env.production', '.env.staging', '.env.test', '.env.development', '.env.production.local', 'deploy/.env.production']) {
      expect(ignored(f), `${f} 应当被忽略 —— 它可能装着真 key,而发版提交用的是 git add -A`).toBe(true);
    }
    for (const f of ['.env.example', 'deploy/.env.example', '.env.docker.example']) {
      expect(ignored(f), `${f} 是示例文件,不该被忽略`).toBe(false);
    }
  });

  it('`npm run release` 指向新脚本;核对这一步在 preflight 里真的会执行', () => {
    expect(JSON.parse(read('package.json')).scripts.release).toBe('node scripts/release.mjs');
    expect(fs.existsSync(path.join(root, 'scripts/release.sh')), '旧的 release.sh 描述的是另一套流程,应已删除').toBe(false);
    // 只认 STEPS 数组里的 cmd:注释里提到命令不算
    const steps = [...read('scripts/preflight.mjs').matchAll(/^\s*\{ ci: '[^']+', cmd: '([^']+)' \},?\s*$/gm)].map((m) => m[1]);
    expect(steps.length).toBeGreaterThanOrEqual(10);
    expect(steps).toContain('node scripts/release.mjs verify');
  });
});

// ─── 真跑一遍:两个会话抢同一个号 ────────────────────────────────────────

describe('两个会话抢同一个号(临时仓库真跑)', () => {
  const SCRIPT = path.resolve('scripts/release.mjs');
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
    // 不读系统和用户级的 git 配置:有人全局开了 commit.gpgsign,夹具里的提交就会因为签不了名而失败
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  };
  let tmp = '';
  let origin = '';
  let a = '';
  let b = '';

  const sh = (cwd: string, cmd: string, args: string[]) => execFileSync(cmd, args, { cwd, env, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).trim();
  const git = (cwd: string, ...args: string[]) => sh(cwd, 'git', args);
  /** 跑发版脚本;返回退出码与合并输出(失败不抛,好断言被拦的情况) */
  let extraEnv: Record<string, string> = {};
  const release = (cwd: string, ...args: string[]): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync('node', [SCRIPT, ...args], { cwd, env: { ...env, ...extraEnv }, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      return { code: err.status ?? -1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
  };
  /** 把占位的那一行说明写掉(整行重建,不去猜占位文字里有几个转义竖线) */
  const fillRow = (cwd: string, text: string) => {
    const p = path.join(cwd, 'VERSIONS.md');
    const md = fs.readFileSync(p, 'utf-8');
    const todo = versionRows(md).filter((r) => /TODO/.test(r.cells[3] ?? ''));
    expect(todo, '应当恰好有一行占位说明').toHaveLength(1);
    const lines = md.split('\n');
    lines[todo[0].lineNo] = `| **v${todo[0].label}** | ${todo[0].cells[1]} | ${todo[0].cells[2]} | ${text} |`;
    fs.writeFileSync(p, lines.join('\n'));
  };
  const pkgVersion = (cwd: string) => JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf-8')).version;
  const originVersion = () => JSON.parse(git(origin, 'show', 'main:package.json')).version;
  const preflightRuns = () => (fs.existsSync(path.join(tmp, 'preflight.mark')) ? fs.readFileSync(path.join(tmp, 'preflight.mark'), 'utf-8').length : 0);
  const remoteTags = () => git(origin, 'tag', '-l').split('\n').filter(Boolean).sort();

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-tooling-'));
    origin = path.join(tmp, 'origin.git');
    a = path.join(tmp, 'a');
    b = path.join(tmp, 'b');
    extraEnv = { PREFLIGHT_MARK: path.join(tmp, 'preflight.mark') };
    git(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
    git(tmp, 'clone', '-q', origin, a);
    // preflight 的替身:往仓库外的标记文件里记一笔;PREFLIGHT_FAIL 置了就失败
    const preflight = "node -e \"require('fs').appendFileSync(process.env.PREFLIGHT_MARK,'x');process.exit(process.env.PREFLIGHT_FAIL?1:0)\"";
    fs.writeFileSync(path.join(a, 'package.json'), `${JSON.stringify({ name: 'fixture', version: '1.2.0', private: true, scripts: { preflight } }, null, 2)}\n`);
    // 真仓库的 VERSIONS.md 超过 1MB:表后面垫上正文,让「读远端那份原文」这一步走的是和真仓库一样的量级
    // (第一版的 git 调用没设 maxBuffer,小夹具全绿、拿真仓库一跑就 ENOBUFS)。
    const padding = `${'很长的历史正文。'.repeat(64)}\n`.repeat(1400);
    fs.writeFileSync(path.join(a, 'VERSIONS.md'), `# 版本\n\n${HEAD}\n${row('1.2.0', '2026-01-01', '`待填`', '第二版')}\n${row('1.1.0', '2025-12-01', '`abc1234`', '第一版')}\n\n## 更早的记录\n\n${padding}`);
    expect(fs.statSync(path.join(a, 'VERSIONS.md')).size).toBeGreaterThan(1_500_000);
    git(a, 'add', '-A');
    git(a, 'commit', '-q', '-m', 'v1.2: 第二版');
    git(a, 'push', '-q', 'origin', 'HEAD:main');
    git(tmp, 'clone', '-q', origin, b);
  }, 60_000);

  afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

  it('两边各自取号 → 拿到同一个;先到的发出去,main 和 tag 一起上去', () => {
    expect(originVersion()).toBe('1.2.0');
    expect(release(a, 'next').out.trim()).toBe('1.3.0');
    expect(release(a, 'next', '--patch').out.trim()).toBe('1.2.1');
    expect(release(a, 'next', '--major').out.trim()).toBe('2.0.0');
    const status = release(a, 'status');
    expect(status.code).toBe(0);
    expect(status.out).toMatch(/origin\/main:v1\.2\.0/);
    expect(status.out).toMatch(/下一个号 +:v1\.3\.0/);

    fs.writeFileSync(path.join(a, 'a.txt'), 'A 的改动\n');
    fs.writeFileSync(path.join(b, 'b.txt'), 'B 的改动\n');
    expect(release(a, 'start').code).toBe(0);
    expect(release(b, 'start').code).toBe(0);
    expect(pkgVersion(a)).toBe('1.3.0');
    expect(pkgVersion(b)).toBe('1.3.0');

    // 占位说明没写掉 → 过不了核对
    const unfilled = release(a, 'verify');
    expect(unfilled.code).toBe(1);
    expect(unfilled.out).toMatch(/占位文字/);

    fillRow(a, '**A 的第三版**。做了甲');
    fillRow(b, '**B 的第三版**。做了乙');
    expect(release(a, 'commit', '-m', 'A 的第三版').code).toBe(0);
    expect(git(a, 'log', '-1', '--format=%s')).toBe('v1.3: A 的第三版');

    // preflight 红 → 停下:没有 tag,远端没动
    extraEnv.PREFLIGHT_FAIL = '1';
    const blocked = release(a, 'publish');
    expect(blocked.code).toBe(1);
    expect(blocked.out).toMatch(/preflight 没过/);
    expect(preflightRuns()).toBe(1);
    expect(git(a, 'tag', '-l')).toBe('');
    expect(originVersion()).toBe('1.2.0');
    delete extraEnv.PREFLIGHT_FAIL;

    // preflight 绿 → 发出去(这一次没有 --skip-preflight,preflight 真的又跑了一遍)
    const pub = release(a, 'publish');
    expect(pub.code, pub.out).toBe(0);
    expect(preflightRuns()).toBe(2);
    expect(git(origin, 'rev-parse', 'main')).toBe(git(a, 'rev-parse', 'HEAD'));
    expect(remoteTags()).toEqual(['v1.3.0']);
    expect(git(origin, 'rev-parse', 'v1.3.0^{commit}')).toBe(git(a, 'rev-parse', 'HEAD'));
  }, 120_000);

  it('后到的那个被拦下:远端一点没变,本地也没留下 tag', () => {
    expect(originVersion(), '前一条没把 1.3.0 发出去,这一条的前提就不成立').toBe('1.3.0');
    expect(release(b, 'commit', '-m', 'B 的第三版').code).toBe(0);
    const before = git(origin, 'rev-parse', 'main');
    const pub = release(b, 'publish', '--skip-preflight');
    expect(pub.code).toBe(1);
    expect(pub.out).toMatch(/不比远端的 1\.3\.0 新|又往前走了/);
    expect(git(origin, 'rev-parse', 'main')).toBe(before);
    expect(remoteTags()).toEqual(['v1.3.0']);
    expect(git(b, 'tag', '-l')).toBe('');
  }, 120_000);

  it('合并远端、再取一次号 → 自己那一行改成 1.4.0,对方那一行不动;然后发得出去', () => {
    expect(originVersion()).toBe('1.3.0');
    // 合并:VERSIONS.md 两边都在同一位置加了一行,冲突 —— 两行都留下(B 的在上)
    try { git(b, 'merge', '--no-edit', 'origin/main'); } catch { /* 预期冲突 */ }
    const mine = row('1.3.0', versionRows(fs.readFileSync(path.join(a, 'VERSIONS.md'), 'utf-8'))[0].cells[1], '`待填`', '**B 的第三版**。做了乙');
    const theirs = git(b, 'show', 'origin/main:VERSIONS.md');
    const theirRows = theirs.split('\n');
    const at = theirRows.findIndex((l) => l.startsWith('| **v1.3.0**'));
    theirRows.splice(at, 0, mine);
    fs.writeFileSync(path.join(b, 'VERSIONS.md'), theirRows.join('\n'));
    fs.writeFileSync(path.join(b, 'package.json'), git(b, 'show', 'origin/main:package.json') + '\n');
    git(b, 'add', '-A');
    git(b, 'commit', '-q', '-m', 'merge origin/main');

    const again = release(b, 'start');
    expect(again.code, again.out).toBe(0);
    expect(pkgVersion(b)).toBe('1.4.0');
    const rows = versionRows(fs.readFileSync(path.join(b, 'VERSIONS.md'), 'utf-8'));
    expect(rows.map((r) => r.version)).toEqual(['1.4.0', '1.3.0', '1.2.0', '1.1.0']);
    expect(rows[0].cells[3]).toContain('B 的第三版');
    expect(rows[1].cells[3]).toContain('A 的第三版');

    // 这一次用 -F:第一行不带版本前缀 → 补上;正文原样保留
    fs.writeFileSync(path.join(tmp, 'msg.txt'), 'B 的这一版\n\n- 第一条\n- 第二条\n');
    expect(release(b, 'commit', '-F', path.join(tmp, 'msg.txt')).code).toBe(0);
    expect(git(b, 'log', '-1', '--format=%s')).toBe('v1.4: B 的这一版');
    expect(git(b, 'log', '-1', '--format=%b')).toBe('- 第一条\n- 第二条');
    const pub = release(b, 'publish', '--skip-preflight');
    expect(pub.code, pub.out).toBe(0);
    expect(git(origin, 'rev-parse', 'main')).toBe(git(b, 'rev-parse', 'HEAD'));
    expect(remoteTags()).toEqual(['v1.3.0', 'v1.4.0']);
  }, 120_000);

  it('落后于远端时不让取号(在旧基础上取的号多半已被发掉)', () => {
    expect(originVersion()).toBe('1.4.0');
    // A 还停在自己发的 1.3.0,远端已经是 1.4.0
    fs.writeFileSync(path.join(a, 'a2.txt'), 'A 的下一个改动\n');
    git(a, 'add', '-A');
    git(a, 'commit', '-q', '-m', 'wip');
    const r = release(a, 'start');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/不包含 origin\/main 的最新提交/);
    expect(pkgVersion(a)).toBe('1.3.0');
  }, 60_000);

  it('标题写错的提交发不出去', () => {
    expect(originVersion()).toBe('1.4.0');
    git(a, 'merge', '-q', '--no-edit', 'origin/main');
    expect(release(a, 'start').code).toBe(0);
    expect(pkgVersion(a)).toBe('1.5.0');
    fillRow(a, '**A 的第五版**。做了丙');
    git(a, 'add', '-A');
    git(a, 'commit', '-q', '-m', 'release: v1.5.0 标题没按约定写');
    // 不走 publish、直接 git push 的人,CI 上那道 verify 也要拦得住:它查的是「把版本号写进 package.json 的那次提交」
    const plain = release(a, 'verify');
    expect(plain.code).toBe(1);
    expect(plain.out).toMatch(/把版本改成 1\.5\.0 的那次提交/);
    const pub = release(a, 'publish', '--skip-preflight');
    expect(pub.code).toBe(1);
    expect(pub.out).toMatch(/要以「v1\.5: 」开头/);
    expect(remoteTags()).toEqual(['v1.3.0', 'v1.4.0']);
  }, 120_000);

  it('补丁版、--no-tag、新文件里有像密钥的就不提交(用一个新克隆)', () => {
    expect(originVersion()).toBe('1.4.0');
    const c = path.join(tmp, 'c');
    git(tmp, 'clone', '-q', origin, c);
    fs.writeFileSync(path.join(c, 'fix.txt'), '补丁\n');
    expect(release(c, 'start', '--patch').code).toBe(0);
    expect(pkgVersion(c)).toBe('1.4.1');
    fillRow(c, '**补丁**。修了丁');

    // 工作区里躺着一个没被忽略的 .env.production → 不替人提交
    fs.writeFileSync(path.join(c, '.env.production'), 'SECRET=not-a-real-secret\n');
    const refused = release(c, 'commit', '-m', '修了丁');
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/\.env\.production/);
    expect(git(c, 'log', '-1', '--format=%s')).not.toMatch(/^v1\.4\.1/);
    expect(git(c, 'diff', '--cached', '--name-only')).toBe('');
    fs.rmSync(path.join(c, '.env.production'));

    expect(release(c, 'commit', '-m', '修了丁').code).toBe(0);
    expect(git(c, 'log', '-1', '--format=%s')).toBe('v1.4.1: 修了丁');
    const pub = release(c, 'publish', '--no-tag', '--skip-preflight');
    expect(pub.code, pub.out).toBe(0);
    expect(originVersion()).toBe('1.4.1');
    expect(remoteTags(), '--no-tag 不该推 tag').toEqual(['v1.3.0', 'v1.4.0']);
    expect(git(c, 'tag', '-l').split('\n')).not.toContain('v1.4.1');
  }, 120_000);

  it('tags:只列主表里「有提交号、提交在当前历史里、还没有 tag」的版本;--apply 只在本地建', () => {
    const c = path.join(tmp, 'c');
    const p = path.join(c, 'VERSIONS.md');
    const first = git(c, 'rev-list', '--max-parents=0', 'HEAD').slice(0, 8);
    const lines = fs.readFileSync(p, 'utf-8').split('\n');
    const at = lines.findIndex((l) => l.startsWith('| **v1.2.0**'));
    lines[at] = row('1.2.0', '2026-01-01', `\`${first}\``, '第二版');
    fs.writeFileSync(p, lines.join('\n'));

    // v1.1.0 那一行填一个**真实存在、但不在当前历史里**的提交(一个没合进来的旁支提交)
    const side = git(c, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD~1', '-m', '旁支上的提交').slice(0, 8);
    expect(git(c, 'cat-file', '-t', side)).toBe('commit');
    const lines2 = fs.readFileSync(p, 'utf-8').split('\n');
    lines2[lines2.findIndex((l) => l.startsWith('| **v1.1.0**'))] = row('1.1.0', '2025-12-01', `\`${side}\``, '第一版');
    fs.writeFileSync(p, lines2.join('\n'));

    const listed = release(c, 'tags');
    expect(listed.code).toBe(0);
    expect(listed.out).toMatch(new RegExp(`v1\\.2\\.0 +${first}`));
    expect(listed.out, '不在当前历史里的提交不该被列出来打 tag').not.toMatch(/v1\.1\.0/);
    expect(git(c, 'tag', '-l').split('\n')).not.toContain('v1.2.0');   // 只是列出来,没建

    expect(release(c, 'tags', '--apply').code).toBe(0);
    expect(git(c, 'tag', '-l').split('\n')).toContain('v1.2.0');
    expect(git(c, 'rev-parse', '--short=8', 'v1.2.0^{commit}')).toBe(first);
    expect(remoteTags(), '--apply 不推送').toEqual(['v1.3.0', 'v1.4.0']);
  }, 60_000);

  it('fix-rows:就地修好主表里错列的行,修完 verify 的列数问题消失', () => {
    const c = path.join(tmp, 'c');
    const p = path.join(c, 'VERSIONS.md');
    const lines = fs.readFileSync(p, 'utf-8').split('\n');
    const at = lines.findIndex((l) => l.startsWith('| **v1.4.1**'));
    lines[at] = `${lines[at].replace(/ \|$/, '')},开关 \`on|off\``;      // 没转义的竖线 + 少了行尾竖线
    fs.writeFileSync(p, lines.join('\n'));
    expect(release(c, 'verify').out).toMatch(/应当恰好 4 列/);
    const fixed = release(c, 'fix-rows');
    expect(fixed.code).toBe(0);
    expect(fixed.out).toMatch(/修了 1 行/);
    expect(release(c, 'verify').out).not.toMatch(/应当恰好 4 列/);
  }, 60_000);
});
