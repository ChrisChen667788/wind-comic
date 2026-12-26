import { pathToFileURL } from 'node:url';

// 只向本机发送只读预览请求，不接受任意目标地址，不跟随重定向。
export async function preview({ port = '3000', secret }, request = fetch) {
  if (!secret) throw new Error('未配置 CRON_SECRET，未发起请求');
  if (!/^\d+$/.test(port) || +port < 1 || +port > 65535) throw new Error('PORT 应为 1 到 65535 的整数');
  const response = await request(`http://127.0.0.1:${port}/api/cron/cleanup-media?dryRun=1`, {
    headers: { Authorization: `Bearer ${secret}` },
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error(`预览失败，HTTP ${response.status}`);
  const report = await response.json();
  if (report.dryRun !== true) throw new Error('服务端未确认预览模式');
  const rows = ['composed', 'exports', 'media', 'storage'].map(name => {
    const entry = report[name];
    if (![entry?.removed, entry?.freedMB, entry?.skippedReferenced].every(n => Number.isFinite(n) && n >= 0)) {
      throw new Error('服务端返回的统计不完整');
    }
    const blocked = name === 'storage' ? !!entry.aborted : !report.referenceLookup || report.referenceLookup.startsWith('failed');
    return { 目录: name, 候选文件: entry.removed, 可释放MB: entry.freedMB, 引用保护: entry.skippedReferenced,
      状态: blocked ? '引用检查未通过' : entry.refused ? '没有检测到引用，已拒绝' : '仅预览' };
  });
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const rows = await preview({ port: process.env.PORT, secret: process.env.CRON_SECRET });
    console.table(rows);
    console.log('预览完成，未删除文件。可释放空间为各目录估算值。');
    if (rows.some(r => r.状态 !== '仅预览')) process.exitCode = 2;
  } catch (err) {
    const message = String(err?.message);
    console.error(/^(未配置 CRON_SECRET，未发起请求|PORT 应为 1 到 65535 的整数|预览失败，HTTP \d{3}|服务端未确认预览模式|服务端返回的统计不完整)$/.test(message)
      ? message : '无法读取清理预览，请检查本机端口和服务运行状态');
    process.exitCode = 1;
  }
}
