/** Displayable metadata only. Never store an address, prompt or inline image in a trace. */
export const sourceLabels = {
  library: '角色库', cast: '角色设计', scene: '场景', style: '风格参考',
  shot: '当前分镜', recent: '其他分镜', last: '上镜尾帧', anchor: '跨镜锚点',
  upload: '上传参考', layout: '构图草图', repair: '局部修复底图',
} as const;
export type ReferenceRole = keyof typeof sourceLabels;
export type TraceNode = { key:string; roles:ReferenceRole[]; fromShot?:number; firstFrame?:true };
export interface ReferenceTrace { version:1; nodes:TraceNode[] }

export function readTrace(input: unknown): ReferenceTrace | undefined {
  const value=input as ReferenceTrace;
  if (value?.version !== 1 || !Array.isArray(value.nodes) || value.nodes.length>64) return;
  const nodes:TraceNode[]=[];
  for (const raw of value.nodes) {
    if (!raw || typeof raw.key!=='string' || !/^[0-9a-f]{32}$/.test(raw.key) ||
        !Array.isArray(raw.roles) || !raw.roles.length || raw.roles.length>12 ||
        !raw.roles.every(role=>typeof role==='string' && Object.hasOwn(sourceLabels,role))) return;
    const node:TraceNode={key:raw.key,roles:[...new Set(raw.roles)]};
    if (Number.isSafeInteger(raw.fromShot) && raw.fromShot!>0) node.fromShot=raw.fromShot;
    if (raw.firstFrame===true) node.firstFrame=true;
    nodes.push(node);
  }
  return {version:1,nodes};
}
