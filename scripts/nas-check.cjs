#!/usr/bin/env node
// Local, read-only inspection for an instance that cannot authenticate.
// Do not open SQLite, execute shell commands or echo paths and configuration.
const fs = require('node:fs');
const path = require('node:path');

const help = {
  auth_missing: '服务端没配置 JWT_SECRET。请在容器环境中设置独立的随机值，重新创建容器并保留原数据卷。',
  driver_invalid: '请检查 DB_DRIVER。支持 sqlite、pg 和 postgres。',
  pg_missing: 'PostgreSQL 连接配置缺失。请在容器环境中检查 DATABASE_URL。',
  data_missing: '缺少数据目录。先确认挂载目标和原有数据卷，再启动服务。',
  wrong_type: '挂载类型不符。数据目录应为文件夹，SQLite 主库应为普通文件。',
  mount_readonly: '数据卷以只读方式挂载。确认挂载的是工作副本，再改为可读写并重新创建容器。',
  mount_unverified: '未确认独立数据挂载。请先检查容器的持久卷设置，避免重建时丢失数据。',
  owner: '访问失败且属主与进程身份不同。请核对容器 UID、NAS 映射和专用目录 ACL，备份后只调整必要权限。',
  denied: '无法访问数据。检查上级目录的进入权限、NAS ACL 与挂载模式。',
  busy: '服务报告数据库锁冲突。先等待写入结束，核对是否有多个实例写同一库。不要删除日志文件。',
  readonly: '服务报告 SQLite 不可写。检查数据卷、库文件和日志文件的写权限。',
  storage_full: '服务报告空间不足。先核对磁盘容量和配额，保留数据库及日志。',
  storage_unknown: '未能确认存储状态，请核对容器服务日志。',
};
function mountOf(text, dir) {
  let current = null;
  for (const row of text.split('\n')) {
    const [head, tail] = row.split(' - ');
    if (!tail) continue;
    const fields = head.split(' ');
    if (!fields[4] || !fields[5]) continue;
    const point = fields[4].replace(/\\(040|011|012|134)/g, (_, value) =>
      String.fromCharCode(parseInt(value, 8)),
    );
    if (dir !== point && !(dir + '/').startsWith(point === '/' ? '/' : point + '/')) continue;
    if (current && point.length < current.point.length) continue;
    const flags = [fields[5], tail.split(' ')[2] || ''].join(',').split(',');
    current = { point, readOnly: flags.includes('ro') };
  }
  return current;
}
function inspect({ data, env, mounts, uid, container, observation }) {
  const issues = new Set();
  if (!env.JWT_SECRET?.trim()) issues.add('auth_missing');
  const driver = (env.DB_DRIVER || 'sqlite').toLowerCase();
  const pg = driver === 'pg' || driver === 'postgres';
  if (!pg && driver !== 'sqlite') issues.add('driver_invalid');
  if (pg && !env.DATABASE_URL?.trim()) issues.add('pg_missing');
  const mount = mountOf(mounts, data);
  if (container && (!mount || mount.point === '/')) issues.add('mount_unverified');
  if (mount?.readOnly) issues.add('mount_readonly');
  function check(target, directory) {
    let info;
    try {
      info = fs.statSync(target);
      if (directory ? !info.isDirectory() : !info.isFile()) {
        issues.add('wrong_type');
        return false;
      }
      const source = mountOf(mounts, target);
      if (source?.readOnly) {
        issues.add('mount_readonly');
        return false;
      }
      fs.accessSync(target, fs.constants.R_OK | fs.constants.W_OK | (directory ? fs.constants.X_OK : 0));
      return true;
    } catch (error) {
      if (error.code === 'ENOENT' && !directory) return true; // new deployments and absent sidecars
      if (error.code === 'ENOENT') issues.add('data_missing');
      else if (error.code === 'ENOTDIR') issues.add('wrong_type');
      else if (error.code === 'EROFS') issues.add('mount_readonly');
      else if (['EPERM', 'EACCES'].includes(error.code))
        issues.add(info && uid != null && info.uid !== uid ? 'owner' : 'denied');
      else issues.add('storage_unknown');
      return false;
    }
  }
  if (check(data, true) && !pg) {
    for (const suffix of ['', '-wal', '-shm', '-journal']) check(path.join(data, 'qfmj.db' + suffix), false);
  }
  if (['busy', 'readonly', 'storage_full'].includes(observation) && !pg) issues.add(observation);
  return { driver: pg ? 'postgres' : driver === 'sqlite' ? 'sqlite' : 'unknown', issues: Array.from(issues) };
}
if (require.main === module) {
  let mounts = '';
  try {
    mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8');
  } catch {}
  const observation = process.argv[2];
  if (
    process.argv.length > 3 ||
    (observation && !['busy', 'readonly', 'storage_full'].includes(observation))
  ) {
    console.error('仅接受可选的登录提示代码 busy、readonly 或 storage_full。');
    process.exitCode = 2;
  } else {
    const result = inspect({
      data: path.resolve(__dirname, '../data'),
      env: process.env,
      mounts,
      uid: process.getuid?.(),
      container: fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv'),
      observation,
    });
    console.log('数据库', result.driver, '· 当前进程 UID', process.getuid?.() ?? '未知');
    for (const key of result.issues) console.log('[' + key + ']', help[key]);
    if (!result.issues.length) console.log('未发现明确的配置缺项及目录访问异常。');
    console.log('只读检查。未验证密钥强度、数据库连接或写锁。锁冲突依据传入的登录提示，不执行试写。');
    process.exitCode = result.issues.length ? 1 : 0;
  }
}
module.exports = { inspect, mountOf };
