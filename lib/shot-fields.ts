export const shotFields=['sceneDescription','dialogue','emotion','action'] as const;
type Field=typeof shotFields[number];
export type ShotDraft=Record<Field,string>;

export function readShotFields(shot?:Record<string,unknown>):ShotDraft {
  return Object.fromEntries(shotFields.map(k=>[k,typeof shot?.[k]==='string'?shot[k]:''])) as ShotDraft;
}

export function changedShotFields(original:ShotDraft, draft:ShotDraft) {
  return Object.fromEntries(shotFields.filter(k=>original[k]!==draft[k]).map(k=>[k,draft[k]]));
}

/** Update only the selected text fields of the stored shot. The client never supplies a cast or look. */
export function applyShotFields(script:Record<string,unknown>, index:unknown, changes:unknown) {
  const shots=script.shots;
  if (!Array.isArray(shots) || typeof index!=='number' || !Number.isSafeInteger(index) || index<0 ||
    !changes || typeof changes!=='object' || Array.isArray(changes)) return;
  const shot=shots[index];
  if (!shot || typeof shot!=='object' || Array.isArray(shot)) return;
  const fields=Object.entries(changes);
  if (!fields.length || fields.some(([k,value])=>!shotFields.some(field=>field===k) ||
    typeof value!=='string' || value.length>(k==='action'?2000:32000))) return;
  const edited=fields.some(([key,value])=>key!=='emotion' && (shot[key]??'')!==value);
  const updated={...shot,...changes};
  if (edited && shot.scriptSource && typeof shot.scriptSource==='object')
    updated.scriptSource={...shot.scriptSource,edited:true};
  const result=shots.slice();
  result[index]=updated;
  return {...script,shots:result};
}
