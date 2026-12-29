/**
 * v3.0 P0.2 — End-to-end WS server test.
 *
 * 启动 scripts/ws-server.mjs 子进程, 用 ws + y-protocols 模拟两个客户端:
 *   - Client A 连接, push 一个 Y.Map 到 'comments' Y.Array
 *   - Client B 连接 (后到), 期待立刻收到 sync2 把 Y.Array 同步过来 (含 A push 的项)
 *   - Client A 再 push, B 通过 'update' 实时收到
 *   - 关闭所有 client + server, 验证 SQLite yjs_docs 表里有该 doc + 内容能 restore
 *
 * 用临时端口 + 临时 doc_name 防干扰. 测试结束清理 DB 行.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { spawn, type ChildProcess } from 'child_process';
import { WebSocket as NodeWebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { db, dbPath } from '@/lib/db';
import { deleteDoc } from '@/lib/yjs-persistence';
import path from 'path';

// 多个工作目录可同时跑全测。让系统分配端口，只连接本次启动的子进程。
let testPort: number;
const TEST_DOC = 'test-e2e-doc';
const messageSync = 0;

let serverProc: ChildProcess | null = null;

function waitForServer(proc: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`ws-server: ${reason}\n${stderr || stdout}`));
    };
    const timer = setTimeout(() => fail('startup timeout'), 10_000);
    proc.once('error', (e) => fail(e.message));
    proc.once('exit', (code, signal) => fail(`exited before ready, code=${code} signal=${signal}`));
    proc.stderr?.on('data', (data) => { if (!settled) stderr += data.toString(); });
    proc.stdout?.on('data', (data) => {
      if (settled) return;
      stdout += data.toString();
      // 必须看到数字后的分隔符，避免 stdout 分块时读到半个端口。
      const match = stdout.match(/server listening on 127\.0\.0\.1:(\d+)\s/);
      if (!match) return;
      const port = Number(match[1]);
      if (port < 1 || port > 65535) return fail('invalid bound port');
      settled = true;
      clearTimeout(timer);
      resolve(port);
    });
  });
}

function connectClient(docName: string, port: number, doc: Y.Doc): Promise<NodeWebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new NodeWebSocket(`ws://127.0.0.1:${port}/${docName}`);
    ws.binaryType = 'arraybuffer';

    ws.on('message', (data: ArrayBuffer | Buffer) => {
      const arr = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data);
      const decoder = decoding.createDecoder(arr);
      const messageType = decoding.readVarUint(decoder);
      if (messageType !== messageSync) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, messageSync);
      syncProtocol.readSyncMessage(decoder, encoder, doc, ws);
      if (encoding.length(encoder) > 1) {
        ws.send(encoding.toUint8Array(encoder));
      }
    });

    // 当 doc 本地 mutation 触发 update → 发给 server (用 origin tag = ws 避免回环)
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === ws) return; // server 推回的, 跳
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, messageSync);
      syncProtocol.writeUpdate(enc, update);
      try { ws.send(encoding.toUint8Array(enc)); } catch { /* ignore */ }
    });

    ws.on('open', () => {
      // 主动发 syncStep1, server 回 syncStep2 把我们 catch-up 到 latest
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, messageSync);
      syncProtocol.writeSyncStep1(enc, doc);
      ws.send(encoding.toUint8Array(enc));
      resolve(ws);
    });
    ws.on('error', reject);
  });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

beforeAll(async () => {
  const scriptPath = path.join(process.cwd(), 'scripts', 'ws-server.mjs');
  serverProc = spawn('node', [scriptPath], {
    // v4.x: 显式传 VITEST, 让 ws-server 子进程也走测试库.
    // QFMJ_DB_PATH: lib/db.ts 现在每个测试文件用一个独占的随机库文件, 这里把本测试
    // 进程实际用的那个文件路径透传给子进程, 保证两边读写同一个库 (否则子进程会另开
    // 一个默认名的库, 与测试进程不互通).
    env: { ...process.env, WS_HOST: '127.0.0.1', WS_PORT: '0', VITEST: 'true', NODE_ENV: 'test', QFMJ_DB_PATH: dbPath },
    stdio: 'pipe',
  });
  testPort = await waitForServer(serverProc);
}, 15_000);

afterAll(async () => {
  // 关键: 必须等子进程**真正退出**, 而不是只看 serverProc.killed (那只代表
  // 信号已发出). ws-server 收到 SIGTERM 会先 flush + sqlite.close(), 期间仍持有
  // qfmj.test.db / -wal / -shm 句柄. 若此处提前返回, 下一个测试文件 import '@/lib/db'
  // 时会 unlink 这些仍被打开的文件并重建, 与子进程的收尾写入/关闭竞争, 偶发让
  // CREATE TABLE 抛 SQLITE_BUSY/IOERR (全量跑约 1/2 概率挂). 进程 exit 后内核已
  // 释放其所有 fd, unlink+重建才安全.
  const proc = serverProc;
  serverProc = null;
  if (!proc || proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    let killTimer: ReturnType<typeof setTimeout>;
    const done = () => { clearTimeout(killTimer); resolve(); };
    proc.once('exit', done);
    proc.kill('SIGTERM');
    // 收尾(flush + close)给足时间; 2s 还没退就强杀, exit 仍会触发 done
    killTimer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* already gone */ } }, 2000);
  });
}, 10_000);

beforeEach(() => {
  // 每个测试开始前清掉测试 doc
  db.prepare('DELETE FROM yjs_docs WHERE doc_name LIKE ?').run('test-e2e-%');
});

describe('v3.0 P0.2 · WS server e2e', () => {
  it('two clients sync via Y.Array push', async () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const wsA = await connectClient(TEST_DOC, testPort, docA);
    await sleep(150);

    // A 写入
    const arrA = docA.getArray<{ id: string; content: string }>('comments');
    arrA.push([{ id: 'a1', content: 'from A' }]);
    await sleep(300);

    // B 后到 — 期待 syncStep2 自动把 A 的内容推过来
    const wsB = await connectClient(TEST_DOC, testPort, docB);
    await sleep(300);

    const arrB = docB.getArray<{ id: string; content: string }>('comments');
    expect(arrB.length).toBe(1);
    expect(arrB.get(0)).toEqual({ id: 'a1', content: 'from A' });

    // A 再 push, B 收到 update event
    arrA.push([{ id: 'a2', content: 'second' }]);
    await sleep(300);
    expect(arrB.length).toBe(2);

    wsA.close();
    wsB.close();
    await sleep(200);
  }, 8_000);

  it('persists state to SQLite after disconnect (verified via reconnect restore)', async () => {
    // 验证 持久化→恢复 全链路, 但走 WS reconnect (server 在自己进程里从 DB 恢复),
    // 不在测试进程跨进程裸读 SQLite —— 后者在全量 singleFork 重负载下 WAL 帧可见性不稳.
    const docName = 'test-e2e-persist';
    const docA = new Y.Doc();
    const wsA = await connectClient(docName, testPort, docA);
    await sleep(400);
    docA.getArray<{ k: string }>('items').push([{ k: 'persisted-value' }]);
    await sleep(1500); // 给 push 到达 server + 持久化
    wsA.close();
    await sleep(1000); // server 最后一刷 + 把 doc 从内存卸载 (下次连接强制走 DB 恢复)

    // 新客户端连同一 doc → server 从 SQLite 恢复 → 同步给新客户端
    const docB = new Y.Doc();
    const wsB = await connectClient(docName, testPort, docB);
    let items: Array<{ k: string }> = [];
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      items = docB.getArray<{ k: string }>('items').toArray();
      if (items.length >= 1) break;
    }
    wsB.close();
    expect(items.length).toBe(1);
    expect(items[0]).toEqual({ k: 'persisted-value' });

    deleteDoc(docName);
  }, 30_000);

  it('rejects invalid doc names', async () => {
    // v12.326:这条原先**一个断言都没有** —— 它在 'close' 或 1500ms 超时时都 resolve,
    // 于是服务端即便**不拒绝**非法 doc name,测试照样绿。一条守护白名单的用例,
    // 从写下起就没验过任何东西。改成:记录是否真的被踢,超时路径也要给出判定。
    const closed = await new Promise<boolean>((resolve) => {
      // doc name 含 '/' 不在白名单, server 应直接 close
      const ws = new NodeWebSocket(`ws://127.0.0.1:${testPort}/bad/path/here`);
      const done = (v: boolean) => { try { ws.close(); } catch { /* already closed */ } resolve(v); };
      ws.on('close', () => done(true));
      ws.on('error', () => done(true));   // 连都连不上也算被拒
      setTimeout(() => done(false), 1500);
    });
    expect(closed, '非法 doc name 未被服务端拒绝(连接在 1.5s 内一直开着)').toBe(true);
  }, 3_000);
});
