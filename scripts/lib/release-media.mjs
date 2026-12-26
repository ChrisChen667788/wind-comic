import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, realpathSync, lstatSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export function parseMediaPointer(body) {
  const match = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\noid sha256:([a-f0-9]{64})\r?\nsize ([1-9]\d*)\r?\n?$/.exec(body);
  if (!match || !Number.isSafeInteger(Number(match[2]))) throw Error('invalid-lfs-pointer');
  return { sha256: match[1], size: Number(match[2]) };
}

// Check the first ISO BMFF box without decoding or loading the full movie.
function validFileTypeBox(chunk, size) {
  if (chunk.length < 16 || chunk.toString('latin1', 4, 8) !== 'ftyp') return false;
  const shortSize = chunk.readUInt32BE(0);
  const boxSize = shortSize === 1 ? Number(chunk.readBigUInt64BE(8)) : shortSize;
  const minimum = shortSize === 1 ? 24 : 16;
  return Number.isSafeInteger(boxSize) && boxSize >= minimum &&
    (boxSize - minimum) % 4 === 0 && boxSize <= size - 8;
}

/** Only a tracked, hydrated, ordinary file under the verified checkout may be read. */
export async function verifyVideo(root, name, pointer) {
  const dir = realpathSync(root);
  const target = resolve(dir, name);
  if (!target.startsWith(dir + sep) || !target.toLowerCase().endsWith('.mp4')) throw Error('invalid-path');
  let stat;
  try {
    stat = lstatSync(target);
    if (!stat.isFile() || realpathSync(target) !== target) throw Error('unsafe');
  } catch { throw Error('missing-or-unsafe'); }
  if (!stat.size) throw Error('empty');
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(target)) {
    if (!size) {
      const header = chunk.subarray(0, 256).toString('utf8').trimStart();
      if (header.startsWith('version https://git-lfs.github.com/spec/')) throw Error('unresolved-lfs');
      if (/^<(?:!doctype|html|head|body)/i.test(header)) throw Error('html-response');
      if (!validFileTypeBox(chunk, stat.size)) throw Error('invalid-mp4-header');
      if (stat.size !== pointer.size) throw Error('size-mismatch');
    }
    hash.update(chunk);
    size += chunk.length;
  }
  if (size !== pointer.size) throw Error('size-mismatch');
  const sha256 = hash.digest('hex');
  if (sha256 !== pointer.sha256) throw Error('digest-mismatch');
  return { name, size, sha256 };
}

export async function auditReleaseVideos(commit, root = process.cwd()) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('需要完整的提交号');
  const git = (...args) => execFileSync('git', args, {
    cwd:root, timeout:30000, maxBuffer:16 << 20, encoding:'utf8', stdio:'pipe',
  });
  if (git('rev-parse', '--show-prefix').trim()) throw Error('请从仓库根目录核验 MP4');
  const files = git('ls-tree','--full-tree','-r','-z','-l',commit).split('\0').filter(row => row.toLowerCase().endsWith('.mp4'));
  if (files.length === 0) throw Error('此版本没有可核验的 MP4');
  const verified = [], failures = [];
  for (const row of files) {
    const i = row.indexOf('\t');
    const [mode, type, id, length] = row.slice(0,i).trim().split(/\s+/);
    const name = row.slice(i+1);
    try {
      if (!/^100(644|755)$/.test(mode) || type !== 'blob' || Number(length)>1024) throw Error('invalid-lfs-object');
      const pointer = parseMediaPointer(git('cat-file','blob',id));
      verified.push(await verifyVideo(root,name,pointer));
    } catch (error) {
      const reason = /^[a-z0-9-]+$/.test(error.message) ? error.message : 'unreadable';
      failures.push({name,reason});
    }
  }
  return { scope:'local-mp4', count:files.length, verified, failures };
}
