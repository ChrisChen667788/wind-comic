import { inspectDelivery } from '../lib/inspect-delivery';
import { writeFile, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

async function main() {
  const input = process.argv[2];
  if (process.argv.length !== 3 || !input) {
    console.error('请指定本机的验收清单 delivery.json。');
    process.exitCode = 2;
    return;
  }
  try {
    const root = dirname(await realpath(input));
    const report = await inspectDelivery(input);
    const name = 'qc-' + randomUUID() + '.json';
    await writeFile(join(root, name), JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    console.log((report.ok ? '清单检查通过' : '需要复核') + '，验收报告已生成在清单旁的 ' + name);
    for (const issue of report.issues)
      console.log(
        [
          issue.code,
          issue.item ? '第 ' + issue.item + ' 项' : '',
          issue.frame !== undefined ? '帧 ' + issue.frame : '',
          issue.message,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    if (!report.ok) process.exitCode = 1;
  } catch {
    console.error('无法完成验收。请检查清单格式、文件夹写入权限和本机媒体工具。未修改成片。');
    process.exitCode = 2;
  }
}
void main();
