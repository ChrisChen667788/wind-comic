import {readFocus} from '../board-focus';
import {createHash} from 'node:crypto';
import {getDbDriver} from '../db-driver';
import {getAsset,getLatestStoryboard,type AssetRow} from './asset-repo';
import {parseProof,type BoardNote} from '../board-proof';

function hash(v:unknown){return createHash('sha256').update(JSON.stringify(v)).digest('hex');}
function picture(row:AssetRow){
  return hash([row.project_id,row.id,row.version,row.persistent_url,row.media_urls]);
}
export function describeBoard(row:AssetRow,data:Record<string,unknown>|null):BoardNote{
  const media=picture(row);
  const note=data?.boardNotes as Record<string,unknown>|undefined;
  const revision=hash([media,row.data,row.shot_number]);
  const proof=note?.picture===media ? parseProof(note.proof) : undefined;
  // Focus edits advance the write guard, but leave the lettering draft on this picture intact.
  const proofRevision=hash([media,row.shot_number,{...data,boardNotes:undefined},proof]);
  return {revision,proofRevision,...(note?.picture===media?{proof,focus:readFocus(note.focus)}:{})};
}

export async function writeBoardNote(project:string,raw:unknown){
  const input=raw as {id:string;number:number;revision:string;proof?:unknown;focus?:unknown};
  if(typeof input?.id!=='string'||typeof input.revision!=='string'||!Number.isSafeInteger(input.number)||input.number<1)return;
  if ((input.proof===undefined)===(input.focus===undefined)) return;
  const proof=parseProof(input.proof);
  const focus=readFocus(input.focus);
  if(!focus&&!proof)return;
  return getDbDriver().transaction(async tx=>{
    const current=await getLatestStoryboard(project,input.number,tx);
    if(!current||current.id!==input.id)return null;
    const row=await getAsset(current.id,tx);
    if(!row||row.project_id!==project||row.shot_number!==input.number||row.type!==current.type)return null;
    let data;
    try{data=JSON.parse(row.data);}catch{return null;}
    if(!data||typeof data!=='object'||Array.isArray(data)||describeBoard(row,data).revision!==input.revision)return null;
    const media=picture(row);
    const prior=data.boardNotes?.picture===media?data.boardNotes:{};
    data.boardNotes={...prior,picture:media,...(focus?{focus}:{proof})};
    const updated=JSON.stringify(data);
    const result=await tx.run(
      "UPDATE project_assets SET data=?,updated_at=? WHERE project_id=? AND id=? AND type=? AND shot_number=? AND version=? AND data=? AND COALESCE(media_urls,'')=? AND COALESCE(persistent_url,'')=?",
      [updated,new Date().toISOString(),project,row.id,row.type,input.number,row.version,row.data,row.media_urls??'',row.persistent_url??'']);
    if(result.changes!==1)return null;
    return describeBoard({...row,data:updated},data);
  });
}
