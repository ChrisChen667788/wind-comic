'use client';

import { matchCharacterName } from '@/lib/consistency-policy';
import { nameKey } from '@/lib/name-key';
import { visualCast } from '@/lib/screen-pair';

type Person={name:string;appearance?:string;imageUrl?:string};
function people(value:unknown):Person[] {
  return Array.isArray(value) ? value.filter(p=>typeof p?.name==='string' && p.name.trim()) : [];
}

// A normalized name can refer to more than one entry in imported casts.
// Do not present the first look or lock as authoritative in that case.
function repeated(list: Person[], person?: Person) {
  if (!person) return false;
  const key = nameKey(person.name);
  return list.some(other => other !== person && nameKey(other.name) === key);
}

export function ShotActionFields({shot,cast,locked,value,onChange}:{
  shot:Parameters<typeof visualCast>[0];cast:unknown;locked:unknown;value:string;onChange:(v:string)=>void;
}) {
  const names=[...new Set(visualCast(shot))];
  const roles=people(cast), fixed=people(locked), known=roles.map(p=>p.name);
  return <div className="grid min-w-0 gap-3 sm:grid-cols-2">
    <label className="block min-w-0 text-xs">
      本镜动作
      <textarea className="cinema-input mt-1 w-full resize-y text-sm" rows={3} maxLength={2000}
        aria-label="本镜动作" value={value} onChange={e=>onChange(e.currentTarget.value)}
        placeholder="例如，停下脚步，回头看向窗外" />
      <span className="block opacity-70">只写动作变化。保存后不会自动重画或扣费。</span>
    </label>
    <aside aria-label="固定外形" className="min-w-0 rounded-lg border border-white/15 p-3 text-xs leading-relaxed [overflow-wrap:anywhere]">
      <h4 className="mb-1 font-medium">固定外形 · 只读</h4>
      {names.length===0 && <p>这镜没有列出角色，无法核对外形。</p>}
      {names.map(name=>{
        const role=matchCharacterName(name,roles,known);
        const lock=matchCharacterName(name,fixed,known);
        const unclear = repeated(roles, role);
        const multipleLocks = repeated(fixed, lock);
        return <div key={name} className="mb-2">
          <strong>{name}</strong>
          {unclear ? <p>角色名有重复，请先核对外形和锁定图。</p> : <>
            {multipleLocks ? <p>锁定参考不唯一，请核对。</p> :
              typeof lock?.imageUrl === 'string' && !!lock.imageUrl.trim() &&
                <span className="ml-2 text-[var(--cinema-amber)]">已锁定参考图</span>}
            <p>{typeof role?.appearance==='string' && role.appearance.trim() || '剧本未注明外形'}</p>
          </>}
        </div>;
      })}
      <p className="opacity-70">显示剧本角色设定。分集造型和换装沿用原配置。</p>
    </aside>
  </div>;
}
