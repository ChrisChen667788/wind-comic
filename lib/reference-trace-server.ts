import { createHash } from 'node:crypto';
import type { ReferenceRole, ReferenceTrace, TraceNode } from './reference-trace';

export function referenceKey(project:string, image:string) {
  return createHash('sha256').update(project).update('\0').update(image).digest('hex').slice(0,32);
}

type Input = string | undefined | null;
type Group = [ReferenceRole, Input | Input[], number?];

/** Record the inputs of the reference planner, not a claim of provider acceptance. */
export function traceReferences(project:string, planned:Input[], groups:Group[], firstFrame?:Input):ReferenceTrace {
  const ordered = new Set([firstFrame,...planned].filter((x):x is string=>typeof x==='string' && !!x));
  const nodes:TraceNode[]=[];
  for(const url of ordered) {
    if (nodes.length>=64) break;
    const roles = new Set<ReferenceRole>();
    let fromShot:number | undefined;
    for (const [role,source,shot] of groups) {
      if (Array.isArray(source) ? source.includes(url) : url===source) {
        roles.add(role);
        if (shot && shot>0 && (fromShot===undefined || role==='last')) fromShot=shot;
      }
    }
    if (!roles.size) continue;
    nodes.push({key:referenceKey(project,url),roles:[...roles],...(fromShot ? {fromShot} : {}),
      ...(firstFrame===url ? {firstFrame:true} : {})});
  }
  return {version:1,nodes};
}

/** Only look up images already visible in the current project. Never return raw historical links. */
export function assetReferenceKeys(project:string, raw:unknown, persistent?:string | null) {
  let urls = raw;
  if (typeof urls==='string') {
    try { urls=JSON.parse(urls); } catch { urls=[]; }
  }
  const original=Array.isArray(urls) ? urls[0] : undefined;
  return [...new Set([original,persistent].filter((v):v is string=>typeof v==='string' && !!v))]
    .map(url=>referenceKey(project,url));
}
