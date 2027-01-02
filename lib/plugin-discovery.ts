import type { AsyncLocalStorage } from 'node:async_hooks';
import {
  inspectPlugin,
  manifestLimit,
  providerShape,
  type PluginKind,
  type PluginReport,
} from './plugin-contract';

type Pending = { kind: PluginKind; closed: boolean; invalid: boolean; staged: unknown[] };
let contexts: AsyncLocalStorage<Pending> | undefined;
// Imports can overlap requests. Do not expose partial registrations to a live fallback chain.
export function stagePlugin(kind: PluginKind, provider: unknown) {
  const pending = contexts?.getStore();
  if (!pending) return false;
  if (pending.closed) return true;
  if (pending.kind !== kind) pending.invalid = true;
  else pending.staged.push(provider);
  return true;
}
export async function discoverPlugins<T extends { id: string }>(
  dir: string,
  kind: PluginKind,
  registry: Map<string, T>,
) {
  if (typeof window !== 'undefined') return 0;
  const { AsyncLocalStorage } = await import('node:async_hooks');
  const fs = await import('node:fs/promises');
  const { resolve } = await import('node:path'),
    { pathToFileURL } = await import('node:url');
  const scope = (contexts ??= new AsyncLocalStorage<Pending>());
  let entries: string[];
  try {
    entries = (await fs.readdir(dir)).sort();
  } catch {
    return 0;
  }
  let count = 0;
  for (const entry of entries) {
    if (
      !/\.(mjs|cjs|js|ts)$/i.test(entry) ||
      entry.toLowerCase().endsWith('.d.ts') ||
      (kind === 'image' && /\.ts$/i.test(entry))
    )
      continue;
    const file = resolve(dir, entry);
    const pending: Pending = { kind, closed: false, invalid: false, staged: [] };
    try {
      if (!(await fs.lstat(file)).isFile()) continue;
      let report: PluginReport | undefined;
      // The associated file is named <complete module filename>.wind.json.
      // Only an absent sidecar means legacy. Unreadable, invalid or oversized files are never ignored.
      const companion = file + '.wind.json';
      const stat = await fs.lstat(companion).catch((e) => {
        if (e.code === 'ENOENT') return undefined;
        throw e;
      });
      if (stat) {
        if (!stat.isFile() || stat.size > manifestLimit) continue;
        report = inspectPlugin(await fs.readFile(companion, 'utf8'), kind);
        if (!report.ok || registry.has(report.id)) continue;
      }
      const href = pathToFileURL(file).href;
      const mod = await scope.run(
        pending,
        () => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ href),
      );
      pending.closed = true;
      if (!pending.staged.length && mod.default?.id) pending.staged.push(mod.default);
      if (pending.invalid || !pending.staged.length || (report && pending.staged.length !== 1)) continue;
      const accepted = new Map<string, T>();
      for (const candidate of pending.staged) {
        if (!providerShape(kind, candidate, report)) throw Error();
        const p = candidate as T;
        if (registry.has(p.id) || accepted.has(p.id)) throw Error();
        accepted.set(p.id, p);
      }
      for (const [id, p] of accepted) {
        registry.set(id, p);
        count++;
      }
    } catch {
      // Paths, exception text and module contents can contain configuration. Do not echo them.
      console.warn('[plugin] ' + kind + ' provider skipped during compatibility check');
    } finally {
      pending.closed = true;
    }
  }
  return count;
}
