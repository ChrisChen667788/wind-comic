import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const labels = {
  holds: '保留 · Supported',
  weakened: '限定 · Qualified',
  unverified: '未核实 · Unverified',
  falsified: '撤回 · Withdrawn',
};
const date = /^\d{4}-\d{2}-\d{2}$/;
const safe = (v) => typeof v === 'string' && !!v.trim() && !/[<>|\r\n]/.test(v);
function link(source) {
  if (typeof source !== 'string') throw Error('Invalid evidence');
  if (/^https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9./_-]+$/.test(source)) return source;
  if (
    !/^(docs|services|lib|tests)\/[a-zA-Z0-9_./-]+$/.test(source) ||
    source.includes('..') ||
    !statSync(source).isFile()
  )
    throw Error('Missing evidence');
  return '../../' + source;
}
export function review(book) {
  if (
    !date.test(book.lastReviewedOn) ||
    new Date(book.lastReviewedOn).toISOString().slice(0, 10) !== book.lastReviewedOn ||
    !Array.isArray(book.claims) ||
    book.claims.length < 39
  )
    throw Error('Invalid review');
  let lines = [
    '# 制作任务与证据复核 · Workflow evidence',
    '',
    book.lastReviewedOn +
      ' · [中文对照](../../README.zh-CN.md) · [English comparison](../../README.md) · [历史假设与证伪条件 / Original claims](claims.json)',
    '',
    '编号对应历史假设。旧描述和当年的证据只用于追溯。以下按当前代码、公开资料和能复现的反例收窄结论。未核实的项目不用于排名、定价或宣称独有。没有执行付费生成或竞品账户测试。',
    '',
    'IDs refer to historical hypotheses. Current notes distinguish public documentation, local implementation and outstanding checks. Unverified claims are excluded from rankings and pricing. No paid generation or competitor account testing was performed.',
    '',
    '| ID | 状态 / Status | 本轮判断 | Current finding | 依据 / Evidence |',
    '|---|---|---|---|---|',
  ];
  for (const [i, c] of book.claims.entries()) {
    if (
      !c.id.startsWith('C' + (i + 1) + '-') ||
      !Object.hasOwn(labels, c.lastVerdict) ||
      c.lastVerdictOn !== book.lastReviewedOn ||
      !safe(c.lastVerdictNote) ||
      !safe(c.lastVerdictEnglish) ||
      !safe(c.falsifyBy?.replaceAll('|', '/').replace(/[<>\r\n]/g, ' ')) ||
      !Array.isArray(c.lastVerdictSources) ||
      !c.lastVerdictSources.length
    )
      throw Error('Incomplete claim ' + (i + 1));
    const refs = c.lastVerdictSources.map((src) => {
      const dest = link(src);
      return (
        '[' + (src.startsWith('https:') ? new URL(src).hostname : src.split('/').pop()) + '](' + dest + ')'
      );
    });
    lines.push(
      '| C' +
        (i + 1) +
        ' | ' +
        labels[c.lastVerdict] +
        ' | ' +
        c.lastVerdictNote +
        ' | ' +
        c.lastVerdictEnglish +
        ' | ' +
        refs.join(' · ') +
        ' |',
    );
  }
  const rows = book.workflowComparison;
  if (
    !Array.isArray(rows) ||
    rows.length < 5 ||
    new Set(rows.map((r) => r.source)).size !== rows.length ||
    new Set(rows.map((r) => r.name)).size !== rows.length
  )
    throw Error('Incomplete comparison');
  for (const r of rows) {
    if (
      !safe(r.name) ||
      !link(r.source).startsWith('https:') ||
      !link(r.doc).startsWith('../../docs/') ||
      !['zh', 'en'].every((k) => Array.isArray(r[k]) && r[k].length === 3 && r[k].every(safe))
    )
      throw Error('Invalid workflow row');
  }
  const result = { 'docs/competitive/review.md': lines.join('\n') + '\n' };
  for (const [file, lang] of [
    ['README.md', 'en'],
    ['README.zh-CN.md', 'zh'],
  ]) {
    const text = readFileSync(file, 'utf8');
    const marker = /<!-- workflow-review:start -->[\s\S]*?<!-- workflow-review:end -->/g;
    if (text.match(marker)?.length !== 1) throw Error('Missing comparison anchors');
    const zh = lang === 'zh';
    const table = [
      '<!-- workflow-review:start -->',
      zh
        ? '<summary>五类制作任务怎么选工具 · 公开资料与本地核验</summary>'
        : '<summary>Compare five production tasks and check the evidence</summary>',
      '',
      book.lastReviewedOn +
        ' · ' +
        (zh
          ? '[逐条复核](docs/competitive/review.md)。产品名链接到公开说明。第二列给出本项目可复验的操作。未列出的能力仍需核实。'
          : '[Review the evidence](docs/competitive/review.md). Product links describe documented workflows. Try the Wind Comic steps on your own deployment. Unlisted features remain unverified.'),
      '',
      zh ? '| 任务与来源 | 核对步骤 |' : '| Task and source | Try it |',
      '|---|---|',
      ...rows.map(
        (r) =>
          '| **' +
          r[lang][0] +
          '**<br>[' +
          r.name +
          '](' +
          r.source +
          ') | ' +
          r[lang][1] +
          (zh ? '。' : '. ') +
          '<br>[' +
          r[lang][2] +
          '](' +
          r.doc +
          ') |',
      ),
      '',
      '<!-- workflow-review:end -->',
    ];
    result[file] = text.replace(marker, () => table.join('\n'));
  }
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const write = process.argv[2] === '--write';
  const files = review(JSON.parse(readFileSync('docs/competitive/claims.json', 'utf8')));
  for (const [file, text] of Object.entries(files)) {
    if (write) writeFileSync(file, text);
    else if (readFileSync(file, 'utf8') !== text) throw Error('Review out of sync: ' + file);
  }
  console.log('Verified comparison and evidence tables.');
}
