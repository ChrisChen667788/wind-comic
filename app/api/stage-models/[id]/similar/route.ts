import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { requireUser } from '@/lib/auth-guard';
import { BUILTIN_MODELS, MODEL_FILE_MAX_MB, type StageModel } from '@/lib/stage-models';
import { listStageModels } from '@/lib/repos/stage-model-repo';
import { contentHashKey, LOCAL_STORAGE_ROOT } from '@/lib/storage';
import { rankNeighbors, type SimilarModel } from '@/lib/model-neighbors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
const maxSize = MODEL_FILE_MAX_MB * 1024 * 1024;
const fileKey = (m: StageModel) => m.url.match(/^\/api\/serve-file\?key=([a-f0-9]{32})$/)?.[1];

// Bound total reads and never fetch remote originals during a suggestion lookup.
async function localKey(m: StageModel, budget: { left: number }) {
  const name = m.builtin ? m.url.match(/^\/stage-models\/([a-z0-9-]+\.glb)$/)?.[1] : undefined;
  const key = fileKey(m);
  const path = name
    ? join(process.cwd(), 'public', 'stage-models', name)
    : key
      ? join(LOCAL_STORAGE_ROOT, key + '.glb')
      : undefined;
  if (!path) return;
  try {
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size < 20 || info.size > maxSize || info.size > budget.left) return;
      budget.left -= info.size;
      const bytes = await file.readFile();
      if (bytes.length !== info.size || bytes.toString('ascii', 0, 4) !== 'glTF') return;
      const actual = contentHashKey(bytes);
      return key && key !== actual ? undefined : actual;
    } finally {
      await file.close();
    }
  } catch {
    return;
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = requireUser(req);
  if (!g.ok) return fail(g.message, g.status);
  try {
    const { id } = await params;
    const items = [...(await listStageModels(g.userId)), ...BUILTIN_MODELS];
    const ref = items.find((m) => m.id === id);
    if (!ref) return fail('找不到该模型。', 404);
    const keys = new Map<string, string>();
    const budget = { left: 2 * maxSize };
    for (const m of items) {
      if (m.category !== ref.category) continue;
      const key = m.builtin ? await localKey(m, budget) : fileKey(m);
      if (key) keys.set(m.id, key);
    }
    const seen = new Set<string>(),
      matches: SimilarModel[] = [];
    let omitted = 0;
    for (const entry of rankNeighbors(ref, items, keys)) {
      if (matches.length >= 6 || req.signal.aborted) break;
      const m = entry.model,
        key = keys.get(m.id);
      if (key && seen.has(key)) continue;
      if (!key || (!m.builtin && (await localKey(m, budget)) !== key)) {
        omitted++;
        continue;
      }
      seen.add(key);
      matches.push({ id: entry.id, reasons: entry.reasons });
    }
    return Response.json({ matches, omitted }, { headers });
  } catch {
    return fail('暂时无法检索，请重试。', 503);
  }
}
