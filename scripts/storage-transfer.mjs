// Explicitly opt-in from a private operator shell. Never invoked by the web
// app, a cron job or startup. The two endpoints are fixed by the deployment.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sigv4Headers, s3ConfigFromEnv } from '../lib/storage.ts';
const max = 128 * 1024 * 1024;
const types = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  glb: 'model/gltf-binary',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
const digest = (b) => createHash('sha256').update(b).digest('hex');
const valid = (name) =>
  typeof name === 'string' &&
  /^[a-f0-9]{16,64}\.[a-z0-9]{2,5}$/.test(name) &&
  Object.hasOwn(types, name.split('.')[1]);
const ensure = (good) => {
  if (!good) throw Error('transfer_stopped');
};
function localRoot(input) {
  const dir = path.resolve(input);
  ensure(fs.lstatSync(dir).isDirectory());
  ensure(path.resolve(fs.realpathSync(dir)) === dir || fs.realpathSync(dir) === '/private' + dir);
  return dir;
}
function privateContent(buf) {
  // Never forward local-only product source images or recorded dialogue,
  // including legacy files with the wrong extension.
  return (
    buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    buf.toString('ascii', 8, 12) === 'WAVE'
  );
}
async function localFile(root, name) {
  ensure(valid(name));
  const file = path.join(root, name);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  ensure(stat.isFile() && stat.nlink === 1 && stat.size <= max && stat.size > 0);
  const fd = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const { bytesRead } = await fd.read(data, offset, stat.size - offset, offset);
      ensure(bytesRead > 0);
      offset += bytesRead;
    }
    const after = await fd.stat();
    ensure(
      after.ino === stat.ino &&
        after.dev === stat.dev &&
        after.size === stat.size &&
        after.ctimeMs === stat.ctimeMs &&
        after.nlink === 1,
    );
    return data;
  } finally {
    await fd.close();
  }
}
function location(cfg) {
  ensure(
    cfg &&
      cfg.accessKeyId &&
      cfg.secretAccessKey &&
      cfg.region &&
      /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(cfg.bucket),
  );
  const url = new URL(cfg.endpoint);
  ensure(!url.username && !url.password && !url.search && !url.hash);
  ensure(
    url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)),
  );
  return digest(JSON.stringify([url.href, cfg.region, cfg.bucket]));
}
async function remote(cfg, name, content) {
  ensure(valid(name));
  const method = content ? 'PUT' : 'GET';
  const url = new URL(cfg.endpoint.replace(/\/+$/, '') + '/' + cfg.bucket + '/' + name);
  const payloadSha256 = digest(content ?? '');
  const headers = sigv4Headers({
    method,
    url,
    headers: {
      'x-amz-content-sha256': payloadSha256,
      ...(content ? { 'if-none-match': '*', 'content-type': types[name.split('.')[1]] } : {}),
    },
    payloadSha256,
    region: cfg.region,
    service: 's3',
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    amzDate: new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, ''),
  });
  const response = await fetch(url, {
    method,
    headers,
    body: content,
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
  });
  if (content) {
    await response.body?.cancel();
    ensure(response.ok || response.status === 412 || response.status === 409);
    return response.ok;
  }
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw Error('remote');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    ensure(bytes <= max);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function privateParent(parent) {
  const dir = fs.realpathSync(parent);
  for (let d = dir; ; d = path.dirname(d)) {
    ensure(
      !fs.existsSync(path.join(d, '.git')) &&
        d !== path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    );
    if (path.dirname(d) === d) break;
  }
  return dir;
}
const matches = (buf, row) => buf !== null && buf.length === row.bytes && digest(buf) === row.hash;
async function commitLocal(root, name, buf) {
  const temp = path.join(root, '.wc-copy-' + randomUUID());
  const fd = await fs.promises.open(temp, 'wx', 0o600);
  try {
    try {
      await fd.writeFile(buf);
      await fd.sync();
    } finally {
      await fd.close();
    }

    // link is an atomic create-if-absent on the same disk. Never replace on error.
    await fs.promises.link(temp, path.join(root, name));
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return false;
  } finally {
    await fs.promises.unlink(temp);
  }
  return true;
}
function persist(folder, name, text) {
  const file = path.join(folder, name);
  const tmp = path.join(folder, '.' + randomUUID());
  fs.writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  fs.renameSync(tmp, file);
}
export async function planTransfer(root, parent, cfg) {
  const store = location(cfg);
  root = localRoot(root);
  const rows = [];
  let excluded = 0;
  const names = (await fs.promises.readdir(root)).sort();
  ensure(names.length <= 100000);
  for (const name of names) {
    if (!valid(name)) {
      excluded++;
      continue;
    }
    let data;
    try {
      data = await localFile(root, name);
    } catch {
      excluded++;
      continue;
    }
    if (!data || privateContent(data)) {
      excluded++;
      continue;
    }
    rows.push({ name, bytes: data.length, hash: digest(data) });
  }
  const dest = privateParent(parent);
  ensure(dest !== root && !dest.startsWith(root + path.sep));
  const folder = fs.mkdtempSync(path.join(dest, 'wc-transfer-'));
  const plan = { version: 1, store, rows, excluded };
  const body = JSON.stringify(plan);
  ensure(Buffer.byteLength(body) <= 32 * 1024 * 1024);
  persist(folder, 'plan.json', body);
  persist(folder, 'plan.sha256', digest(body));
  return folder;
}
function load(folder, cfg) {
  ensure(/^wc-transfer-[a-z0-9]{6}$/i.test(path.basename(folder)));
  privateParent(folder);

  const file = path.join(folder, 'plan.json');
  ensure(
    fs.lstatSync(folder).isDirectory() &&
      fs.lstatSync(file).isFile() &&
      fs.statSync(file).size <= 32 * 1024 * 1024,
  );
  const check = path.join(folder, 'plan.sha256');
  ensure(fs.lstatSync(check).isFile() && fs.statSync(check).size === 64);
  const body = fs.readFileSync(file);
  ensure(digest(body) === fs.readFileSync(check, 'utf8'));
  const plan = JSON.parse(body);
  ensure(
    plan.version === 1 &&
      plan.store === location(cfg) &&
      Array.isArray(plan.rows) &&
      plan.rows.length <= 100000 &&
      Number.isSafeInteger(plan.excluded) &&
      plan.excluded >= 0,
  );
  const seen = new Set();
  for (const row of plan.rows) {
    ensure(
      valid(row.name) &&
        Number.isSafeInteger(row.bytes) &&
        row.bytes > 0 &&
        row.bytes <= max &&
        /^[a-f0-9]{64}$/.test(row.hash) &&
        !seen.has(row.name),
    );
    seen.add(row.name);
  }
  return plan;
}
async function compare(root, cfg, row, action, reserve) {
  const local = await localFile(root, row.name);
  if (local && (!matches(local, row) || privateContent(local))) return 'conflict';
  const other = await remote(cfg, row.name);
  if (other && (!matches(other, row) || privateContent(other))) return 'conflict';
  if (other && local) return 'same';
  if (!local && !other) return 'missing';
  const direction = local ? 'push' : 'pull';
  if (action !== direction || !reserve()) return direction;
  const created = local ? await remote(cfg, row.name, local) : await commitLocal(root, row.name, other);
  const after = local ? await remote(cfg, row.name) : await localFile(root, row.name);
  if (matches(after, row)) return created ? 'copied' : 'same';
  return after === null ? 'retry' : 'conflict';
}
export function transferHtml(r) {
  const metrics = [
    ['一致', r.same],
    ['已复制', r.copied],
    ['待上传', r.push],
    ['待取回', r.pull],
    ['冲突', r.conflict],
    ['两端缺失', r.missing],
    ['需重试', r.retry],
    ['已排除', r.excluded],
  ];
  ensure(metrics.every(([, n]) => Number.isSafeInteger(n) && n >= 0));
  return `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>存储迁移核对</title><style>
 *{box-sizing:border-box}body{font:16px/1.7 system-ui;background:#141516;color:#faf8f2;margin:0}main{max-width:780px;margin:5vh auto;padding:20px}p{color:#ccced4}
 dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(134px,1fr));gap:12px}div{background:#222428;padding:14px;border-radius:12px}dd{margin:0;font-size:24px}div.warn{background:#422f1f;color:#ffda96}h1{font-size:1.6em}
 </style><main><p>Wind Comic · 存储迁移</p><h1>${r.action === 'preview' ? '差异预览' : '本批核对结果'}</h1>
 <dl>${metrics.map(([k, n], i) => '<div class="' + (n && i >= 4 && i < 7 ? 'warn' : '') + '"><dt>' + k + '</dt><dd>' + n + '</dd></div>').join('')}</dl>
 <p>上传和取回需要分别执行。遇到同名不同内容，请保留双方副本，人工核对。再次运行会按文件摘要重新判断。</p></main></html>`;
}
export async function transfer(root, folder, cfg, action = 'preview', batch = 10) {
  ensure(
    ['preview', 'push', 'pull'].includes(action) && Number.isInteger(batch) && batch >= 1 && batch <= 100,
  );
  root = localRoot(root);
  const plan = load(folder, cfg);
  const result = {
    action,
    excluded: plan.excluded,
    items: plan.rows.length,
    same: 0,
    conflict: 0,
    missing: 0,
    retry: 0,
    copied: 0,
    push: 0,
    pull: 0,
    pushBytes: 0,
    pullBytes: 0,
  };
  const status = [];
  let quota = batch;
  for (const row of plan.rows) {
    let state;
    try {
      state = await compare(root, cfg, row, action, () => quota-- > 0);
    } catch {
      state = 'retry';
    }
    result[state]++;
    if (state === 'push' || state === 'pull') result[state + 'Bytes'] += row.bytes;
    status.push(state);
  }
  persist(folder, 'result.json', JSON.stringify({ result, status }));
  persist(folder, 'report.html', transferHtml(result));
  return result;
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [action, input, batch, ...rest] = process.argv.slice(2);
    ensure(input && !rest.length && ['plan', 'preview', 'push', 'pull'].includes(action));
    const cfg = s3ConfigFromEnv();
    const root = path.resolve('data/storage/assets');
    const dir = action === 'plan' ? await planTransfer(root, input, cfg) : input;
    const result = await transfer(
      root,
      dir,
      cfg,
      action === 'plan' ? 'preview' : action,
      batch === undefined ? 10 : Number(batch),
    );
    console.log(
      JSON.stringify({ ...result, ...(action === 'plan' ? { directory: path.basename(dir) } : {}) }),
    );
    if (result.retry || result.conflict || result.missing) process.exitCode = 2;
  } catch {
    console.error('迁移停止。请核对私有清单、存储配置与命令参数。未执行覆盖或删除。');
    process.exitCode = 1;
  }
}
