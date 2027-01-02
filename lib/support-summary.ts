import { type DbDriver } from './db-driver';
import { cleanSupportData, validGroups, type Group, type SupportData } from './support-data';
import { version } from '../package.json';

export async function supportSummary(db: DbDriver, sections: Group[], now = Date.now()) {
  if (!validGroups(sections)) throw Error('invalid');
  const summary: SupportData = {};
  if (sections.includes('version'))
    summary.version = {
      app: version,
      node: Number(process.versions.node.split('.')[0]),
      database: db.dialect,
    };
  if (sections.includes('counts')) {
    const count = async (table: 'users' | 'projects' | 'project_assets' | 'pipeline_jobs') => {
      const row = await db.get<{ n: string | number }>('SELECT count(*) AS n FROM ' + table);
      if (!row || !/^\d+$/.test(String(row.n))) throw Error('unavailable');
      return Number(row.n);
    };
    summary.counts = {
      users: await count('users'),
      projects: await count('projects'),
      assets: await count('project_assets'),
      jobs: await count('pipeline_jobs'),
    };
  }
  const start = new Date(now - 86400000).toISOString(),
    end = new Date(now).toISOString();
  if (sections.includes('codes')) {
    const rows = await db.query<{ status: number | null; n: number | string }>(
      `SELECT CASE WHEN status_code BETWEEN 100 AND 599 THEN status_code ELSE NULL END AS status, count(*) AS n FROM api_usage_events WHERE created_at >= ? AND created_at <= ? GROUP BY 1 ORDER BY 1`,
      [start, end],
    );
    summary.codes = rows.map((row) => ({ status: row.status, count: Number(row.n) }));
  }
  if (sections.includes('events')) {
    // The query never reads error bodies, provider names, request metadata,
    // object keys, identities, costs or exact timestamps into the result.
    const rows = await db.query(
      `SELECT
 CASE WHEN method IN ('generateImage','image') THEN 'image'
 WHEN method IN ('generateVideo','video') THEN 'video'
 WHEN method IN ('tts','synthesizeSpeech','textToSpeech') THEN 'speech'
 WHEN method IN ('chat.completions','chat','generateText') THEN 'text'
 ELSE 'other' END AS category,
 CASE WHEN success=1 THEN 1 ELSE 0 END AS ok,
 CASE WHEN duration_ms IS NULL OR duration_ms<=0 THEN 'unknown'
 WHEN duration_ms<1000 THEN 'under1s' WHEN duration_ms<10000 THEN '1to10s'
 WHEN duration_ms<60000 THEN '10to60s' ELSE 'over60s' END AS elapsed
 FROM api_usage_events WHERE created_at>=? AND created_at<=? ORDER BY created_at DESC,id DESC LIMIT 20`,
      [start, end],
    );
    summary.events = rows.map((e) => ({ category: e.category, ok: e.ok === 1, elapsed: e.elapsed }));
  }
  return cleanSupportData(summary, sections);
}
