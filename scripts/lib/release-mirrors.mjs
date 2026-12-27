import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseMediaPointer } from './release-media.mjs';

const atom = 'https://atomgit.com/ChrisChen667788/wind-comic.git';
const models = 'https://modelscope.cn/haozi667788/wind-comic.git';
const card = 'docs/modelscope-intro.md';

function git(dir, ...args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      stdio: 'pipe',
      timeout: 45000,
      maxBuffer: 128 << 20,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
    });
  } catch {
    throw Error('无法只读核对仓库，请检查提交是否已取回及远端是否可访问');
  }
}

function files(dir, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('需要完整提交号');
  if (git(dir, 'rev-parse', '--show-prefix').toString().trim()) throw Error('请提供仓库根目录');
  const items = new Map();
  for (const row of git(dir, 'ls-tree', '--full-tree', '-rlz', sha).toString().split('\0')) {
    if (!row) continue;
    const offset = row.indexOf('\t');
    const [mode, type, id, size] = row.slice(0, offset).trim().split(/\s+/);
    const name = row.slice(offset + 1);
    if (type !== 'blob' || !/^100(644|755)$/.test(mode) || items.has(name))
      throw Error('存在不支持的仓库条目');
    items.set(name, { mode, id, size: Number(size), read: () => git(dir, 'cat-file', 'blob', id) });
  }
  return items;
}

function lfs(file) {
  if (file.size > 1024) return null;
  const body = file.read().toString('utf8');
  if (!body.startsWith('version https://git-lfs.github.com/spec/')) return null;
  try {
    return parseMediaPointer(body);
  } catch {
    return false;
  }
}
function matches(a, b) {
  if (a.id === b.id) return true;
  const pa = lfs(a),
    pb = lfs(b);
  if (pa === false || pb === false || (!pa && !pb)) return false;
  if (pa && pb) return pa.sha256 === pb.sha256 && pa.size === pb.size;
  const raw = pa ? b : a,
    pointer = pa ?? pb;
  return (
    raw.size === pointer.size && createHash('sha256').update(raw.read()).digest('hex') === pointer.sha256
  );
}
function allowedRules(src, target, source, remote) {
  const lines = (f) => f.read().toString().split(/\r?\n/).filter(Boolean);
  const base = lines(src),
    actual = lines(target);
  return (
    base.every((line) => actual.includes(line)) &&
    actual.every((line) => {
      if (base.includes(line)) return true;
      const match = /^"\/([^"*?\[\]\\]+\.[a-zA-Z0-9]+)" filter=lfs diff=lfs merge=lfs -text$/.exec(line);
      return !!match && source.has(match[1]) && remote.has(match[1]) && !!lfs(remote.get(match[1]));
    })
  );
}

export function compareModelTrees(root, sha, directory, remoteSha) {
  const source = files(root, sha),
    remote = files(directory, remoteSha);
  if (!source.has(card) || !source.has('README.md')) throw Error('源版本没有介绍页');
  const changes = { missing: [], different: [], remoteOnly: [], converted: [] };
  const rules = new Set(remote.get('.gitattributes')?.read().toString().split(/\r?\n/));
  for (const [name, file] of source) {
    const other = remote.get(name);
    if (!other) {
      changes.missing.push(name);
      continue;
    }
    const expected = name === 'README.md' ? source.get(card) : file;
    if (file.mode !== other.mode) {
      changes.different.push(name);
      continue;
    }
    if (matches(expected, other)) {
      if (
        expected.id !== other.id &&
        lfs(other) &&
        !lfs(expected) &&
        !rules.has(`"/${name}" filter=lfs diff=lfs merge=lfs -text`)
      ) {
        changes.different.push(name);
      } else if (name === 'README.md' || expected.id !== other.id) changes.converted.push(name);
    } else if (name === '.gitattributes' && allowedRules(file, other, source, remote))
      changes.converted.push(name);
    else changes.different.push(name);
  }
  for (const name of remote.keys()) if (!source.has(name)) changes.remoteOnly.push(name);
  const ok = !changes.different.length && !changes.missing.length && !changes.remoteOnly.length;
  return { ok, sha: remoteSha, sourceCount: source.size, remoteCount: remote.size, ...changes };
}

// Compare Git objects already available in the source checkout. Do not fetch a
// missing mirror commit or use the working tree as a substitute for its tree.
export function compareAtomTrees(root, sha, main, tagged) {
  const valid = /^[a-f0-9]{40}$/;
  if (!valid.test(sha) || (main !== null && !valid.test(main)) || (tagged !== null && !valid.test(tagged)))
    throw Error('镜像引用缺少完整提交号');
  const ok = main === sha && tagged === sha;
  const tagStatus = tagged === sha ? 'match' : tagged === null ? 'missing' : 'different';
  const result = { main, tagged, ok, tagStatus };
  const changes = { missing: [], different: [], remoteOnly: [] };
  if (!main) return { ...result, relation: 'missing', changes: null };
  if (main === sha) return { ...result, relation: 'match', changes };
  let rows;
  try {
    rows = git(
      root,
      'diff-tree',
      '--no-commit-id',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--name-status',
      '-r',
      '-z',
      sha,
      main,
      '--',
    )
      .toString()
      .split('\0');
  } catch {
    return { ...result, relation: 'unknown', changes: null };
  }
  for (let i = 0; i < rows.length - 1; i += 2) {
    const status = rows[i],
      name = rows[i + 1];
    if (!name || !['A', 'M', 'T', 'D'].includes(status)) throw Error('无法解析 AtomGit 文件差异');
    if (status === 'A') changes.remoteOnly.push(name);
    else if (status === 'D') changes.missing.push(name);
    else changes.different.push(name);
  }
  let relation = 'unknown';
  try {
    const base = git(root, 'merge-base', sha, main).toString().trim();
    if (base === main) relation = 'behind';
    else if (base === sha) relation = 'ahead';
    else if (git(root, 'rev-parse', '--is-shallow-repository').toString().trim() === 'false')
      relation = 'diverged';
  } catch {
    /* A shallow or unrelated history can still supply two comparable trees. */
  }
  return { ...result, relation, changes };
}

function refs(root, remote, ...names) {
  const lines = git(root, 'ls-remote', remote, ...names)
    .toString()
    .trim()
    .split('\n');
  return new Map(lines.map((line) => line.split('\t').reverse()));
}
export function inspectMirrors(root, tag, sha, directory) {
  if (!directory) throw Error('请提供 ModelScope Git 仓库目录');
  const ref = 'refs/tags/' + tag;
  const readAtom = () => refs(root, atom, 'refs/heads/main', ref, ref + '^{}');
  const a = readAtom();
  const msHead = () => refs(root, models, 'refs/heads/master').get('refs/heads/master');
  const master = msHead();
  if (!master || git(directory, 'rev-parse', 'HEAD').toString().trim() !== master)
    throw Error('请先将本地 ModelScope 快照更新到远端 master');
  const modelScope = compareModelTrees(root, sha, directory, master);
  if (msHead() !== master) throw Error('核验期间 ModelScope 发生变动，请重试');
  const latest = readAtom();
  if (['refs/heads/main', ref, ref + '^{}'].some((key) => a.get(key) !== latest.get(key)))
    throw Error('核验期间 AtomGit 发生变动，请重试');
  const main = a.get('refs/heads/main') ?? null;
  const tagged = a.get(ref + '^{}') ?? a.get(ref) ?? null;
  const atomGit = compareAtomTrees(root, sha, main, tagged);
  return { atomGit, modelScope, ok: atomGit.ok && modelScope.ok };
}
