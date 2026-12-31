import {createHash} from 'node:crypto';
import {getDbDriver, type DbExecutor} from '../db-driver';
import {isPlaceholderAsset} from '../placeholder-provenance';
import {isVideoUrl,type BoardCheck,type BoardDecision} from '../board-lock';
import {latestStoryboardByShot} from '../storyboard-latest';
import {pickScriptAsset} from '../script-asset';
import {inventorySources} from '../project-inventory';
import {listProjectAssets, type AssetRow} from './asset-repo';

type Saved = {shot_number:number; fingerprint:string; approved:string; revision:number};
const hash = (data:unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function parse(raw?:string){
  try {return JSON.parse(raw || '{}');} catch {return null;}
}

// Numbering changes move the record with the shot. Notes never count as picture edits.
function content(value:unknown) {
  if(!value || typeof value!=='object' || Array.isArray(value))return value;
  return Object.fromEntries(Object.entries(value).filter(([k])=>
    !['shot_number','shotNumber','shotId','boardNotes'].includes(k)).sort(([a],[b])=>a<b?-1:a>b?1:0));
}
function attachment(row:AssetRow) {
  return hash([row.id,row.version,row.media_urls,row.persistent_url,content(parse(row.data))]);
}

async function inspect(project:string,rows:AssetRow[],tx:DbExecutor){
  const approvals=await tx.query<Saved>(
    'SELECT shot_number,fingerprint,approved,revision FROM project_board_locks WHERE project_id=?',[project]);
  const byShot=new Map(approvals.map(item=>[item.shot_number,item]));
  const boards=new Map(latestStoryboardByShot(rows).map(row=>[row.shot_number,row]));
  const clips=new Map<number,AssetRow[]>();
  for(const row of rows){
    if(row.type!=='video'||!row.shot_number)continue;
    const group=clips.get(row.shot_number)??[];
    group.push(row);
    clips.set(row.shot_number,group);
  }
  const script=pickScriptAsset(rows.filter(row=>row.type==='script')).row;
  const shots=parse(script?.data)?.shots;
  const lines=new Map<number,unknown>();
  if(Array.isArray(shots))shots.forEach((shot,i)=>lines.set(shot?.shotNumber??i+1,content(shot)));
  const numbers=new Set([...boards.keys(),...byShot.keys(),...clips.keys()]);
  return [...numbers].filter((n):n is number=>!!n&&n>0&&Number.isSafeInteger(n)).sort((a,b)=>a-b).map(number=>{
    const board=boards.get(number);
    const saved=byShot.get(number);
    const source=board&&inventorySources(board)[0];
    const fingerprint=source&&board ? hash([project,attachment(board),lines.get(number)]) : '';
    const state:BoardCheck['state']=!source?'missing':!saved?'open':!saved.fingerprint?'unlocked':
      saved.fingerprint===fingerprint?'locked':'changed';
    const prior=parse(saved?.approved);
    const accepted=new Set<string>(state==='locked'&&Array.isArray(prior)?prior:[]);
    const videos=(clips.get(number)??[]).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    const stamps=new Map(videos.map(v=>[v.id,attachment(v)]));
    const revision=hash([project,number,fingerprint,board?.id,[...stamps],saved]);
    const check:BoardCheck={number,board:board?.id??null,version:board?.version??0,state,revision,
      videos:videos.map(video=>{
        const id=video.id;
        if(isPlaceholderAsset(video))return {id,reviewed:false,blocked:'placeholder' as const};
        if(!isVideoUrl(inventorySources(video)[0]??''))return {id,reviewed:false,blocked:'missing' as const};
        return {id,reviewed:accepted.has(stamps.get(id)!)};
      })};
    return {check,stamps,fingerprint,saved};
  });
}

export async function readBoardChecks(project:string,rows:AssetRow[]){
  if(!rows.some(row=>row.shot_number))return [];
  return (await inspect(project,rows,getDbDriver())).map(r=>r.check);
}

type Input={number:number;revision:string;action:BoardDecision;video?:string};
export async function decideBoard(project:string,input:Input){
  if(!Number.isSafeInteger(input?.number)||input.number<=0||typeof input.revision!=='string'||
      !['lock','unlock','approve','return'].includes(input.action))return;
  const videoAction=input.action==='approve'||input.action==='return';
  if(videoAction ? typeof input.video!=='string'||!input.video : input.video!==undefined)return;
  return getDbDriver().transaction(async tx=>{
    const rows=await listProjectAssets(project,tx);
    const entry=(await inspect(project,rows,tx)).find(e=>e.check.number===input.number);
    if(!entry||entry.check.revision!==input.revision)return null;
    const {check,fingerprint,stamps,saved}=entry;
    if(input.action==='lock' ? (!fingerprint||check.state==='locked') : check.state!=='locked')return null;
    const clip=check.videos.find(c=>c.id===input.video);
    if(videoAction&&(!clip||clip.blocked||clip.reviewed===(input.action==='approve')))return null;
    const approved=videoAction?check.videos.filter(c=>c===clip?input.action==='approve':c.reviewed).map(c=>stamps.get(c.id)):[];
    const values=[input.action==='unlock'?'':fingerprint,JSON.stringify(approved),project,check.number];
    const result=saved ? await tx.run(
      'UPDATE project_board_locks SET fingerprint=?,approved=?,revision=revision+1 WHERE project_id=? AND shot_number=? AND revision=?',
      [...values,saved.revision]) : await tx.run(
      'INSERT INTO project_board_locks (fingerprint,approved,project_id,shot_number,revision) VALUES (?,?,?,?,1) ON CONFLICT(project_id,shot_number) DO NOTHING',
      values);
    if(result.changes!==1)return null;
    return (await inspect(project,rows,tx)).find(e=>e.check.number===input.number)?.check;
  });
}
