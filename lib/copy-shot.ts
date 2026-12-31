import type { RightsRow } from './asset-rights';
import { nameKey } from './name-key';
import { pairFor, priorityFor } from './screen-pair';

export const copyChoices={camera:'机位',cast:'人物',style:'画风与光色',dialogue:'对白'} as const;
export type CopyChoice=keyof typeof copyChoices;
const columns={
  camera: {shotSize:'景别',cameraAngle:'角度',cameraWork:'机位',cameraMovement:'运镜',lens:'镜头',composition:'构图'},
  cast: {characters:'出场人物'},
  style: {lightingIntent:'光影与色调',globalLighting:'主光',visualStyle:'画风',stylePrompt:'风格描述'},
  dialogue: {dialogue:'对白'},
};
type Row=Record<string,unknown>;
type Edit={label:string;before:string;after:string};
export type CopyPreview={
  edits:Edit[];
  warnings:string[];
  issues:Pick<RightsRow,'kind'|'name'|'slot'|'state'|'shot'>[];
  receipt:string;
};
function validText(v:unknown):v is string {
  return typeof v==='string' && !!v.trim() && v.length<=32000 &&
    !/(?:https?:\/\/|file:|data:(?:image|audio|video)\/|\/api\/serve-file|(?:secret|password|api[_-]?key|token)\s*[=:])/i.test(v);
}
function display(v:unknown):string {
  if(Array.isArray(v)) return v.length && v.every(validText) ? v.join('、') : '未指定';
  return validText(v)?v:'未指定';
}
function row(v:unknown):v is Row {
  return !!v && typeof v==='object' && !Array.isArray(v);
}
/** Copy only fields from the current stored source. Never reuse asset references or the source identity. */
export function planShotCopy(shots:unknown,from:number,to:number,groups:unknown) {
  if (!Array.isArray(shots) || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from===to ||
      !Array.isArray(groups) || !groups.length || groups.length>4 || new Set(groups).size!==groups.length ||
      !groups.every(k=>typeof k==='string' && Object.hasOwn(columns,k))) return;
  const source:unknown=shots[from],target:unknown=shots[to];
  if (!row(source) || !row(target) || ![source.shotNumber,target.shotNumber].every(n=>Number.isSafeInteger(n)&&Number(n)>0) ||
      source.shotNumber===target.shotNumber) return;
  // Rights records and review exclusions use shot numbers, not array
  // positions. A duplicate number cannot identify a unique reviewed shot.
  for (const number of [source.shotNumber, target.shotNumber]) {
    if (shots.filter(s => row(s) && s.shotNumber === number).length !== 1) return;
  }
  const next={...target};
  const edits:Edit[]=[],warnings:string[]=[];
  for(const key of groups as CopyChoice[]){
    for(const [field,label] of Object.entries(columns[key])){
      const v=source[field];
      if (v===undefined || v===null || v==='') continue;
      const isCast=field==='characters';
      if (isCast ? !Array.isArray(v) || !v.length || v.length>64 || new Set(v).size!==v.length ||
            !v.every(name=>validText(name) && name.length<=100) : !validText(v)){
        warnings.push(label+'含空值、链接或不支持的格式，已保留目标值。');
        continue;
      }
      if (isCast && Array.isArray(v)) {
        const keys = v.map(nameKey);
        if (keys.some(k => !k) || new Set(keys).size !== keys.length) {
          warnings.push('来源角色名无法唯一区分，已保留原出场人物。');
          continue;
        }
      }
      if(JSON.stringify(target[field])===JSON.stringify(v))continue;
      edits.push({label,before:display(target[field]),after:display(v)});
      next[field]=Array.isArray(v)?v.slice():v;
    }
  }
  if(next.characters!==target.characters){
    if (target.screenPair && !pairFor(next)) { delete next.screenPair;warnings.push('目标镜原来的左右站位不再适用，将取消。'); }
    if (target.referenceOrder && !priorityFor(next)) { delete next.referenceOrder;warnings.push('原参考顺序不再适用，将取消。'); }
    if(next.dialogue)warnings.push('出场人物有变化，请核对配音人。');
  }
  if (next.dialogue!==target.dialogue || next.characters!==target.characters) {
    if(row(target.scriptSource)) next.scriptSource={...target.scriptSource,edited:true};
    if(next.dialogue!==target.dialogue && next.characters===target.characters)
      warnings.push('仅复制对白时保留目标镜的说话人，请核对。');
  }
  if (Array.isArray(target.beats) && target.beats.length) warnings.push('逐拍脚本仍用目标镜原值，请单独核对。');
  return {next,edits,warnings,sourceNumber:Number(source.shotNumber),targetNumber:Number(target.shotNumber)};
}
