import sharp from 'sharp';
import {requireProjectAccess} from '@/lib/auth-guard';
import {listLatestStoryboards,listAssetsByType} from '@/lib/repos/asset-repo';
import {pickScriptAsset} from '@/lib/script-asset';
import {inventorySources} from '@/lib/project-inventory';
import {projectRights,projectAttachment} from '@/lib/repos/asset-rights';
import {stateLabels,type RightsRow} from '@/lib/asset-rights';
import {readLocalMedia} from '@/lib/handoff-media';
import {renderReviewSheets,SheetLimit,type ReviewShot} from '@/lib/review-sheets';

export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
const error=(message:string,status:number)=>Response.json({message},{status,headers});
function parse(raw?:string|null){
  try{return JSON.parse(raw||'{}')??{};}catch{return {};}
}
async function sheetInputs(project:string){
  const script=pickScriptAsset(await listAssetsByType(project,'script')).row?.data;
  const rows=await listLatestStoryboards(project);
  // Compare only fields used on the printed sheet. Review annotations can change independently.
  const pictures=rows.map(row=>[row.shot_number,row.id,row.version,inventorySources(row)[0],parse(row.data).duration]);
  return {script,rows,pictures:JSON.stringify(pictures)};
}
async function jpeg(url:string,signal:AbortSignal){
  const file=await readLocalMedia(url,signal);
  if(file.state!=='ready'||file.bytes.length>24*1024*1024)return;
  try{
    const img=sharp(file.bytes,{limitInputPixels:24000000,animated:false});
    const meta=await img.metadata();
    if(!['jpeg','png','webp'].includes(meta.format??'')||(meta.pages??1)!==1)return;
    const small=await img.rotate().resize(600,500,{fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).jpeg({quality:82}).toBuffer();
    return small.toString('base64');
  }catch{signal.throwIfAborted();return;}
}
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const g=await requireProjectAccess(request,id,'export');
  if(!g.ok)return error(g.message,g.status);
  try{
    const initial=await sheetInputs(id);
    const script=parse(initial.script);
    const list=Array.isArray(script.shots)?script.shots:[];
    const boards=new Map(initial.rows.map(b=>[b.shot_number,b]));
    const byNumber=new Map<number,typeof list[number]>();
    for(const [i,shot] of list.entries()){
      if(!shot)continue;
      const n=shot.shotNumber??(i+1);
      if(Number.isSafeInteger(n)&&n>0&&(!byNumber.has(n)||shot.shotNumber!=null))byNumber.set(n,shot);
    }
    const numbers=new Set([...byNumber.keys(),...[...boards.keys()].filter((n):n is number=>!!n&&n>0)]);
    if(!numbers.size)return error('暂无镜头可导出。',404);
    if(numbers.size>500)throw new SheetLimit();
    const rights=new Map((await projectRights(id,'internal')).rows.map(r=>[r.ref,r]));
    const shots:ReviewShot[]=[];
    const embedded:RightsRow[]=[];
    let length=0;
    for(const n of [...numbers].sort((a,b)=>a-b)){
      request.signal.throwIfAborted();
      const line=byNumber.get(n),board=boards.get(n);
      const duration=[parse(board?.data).duration,line?.duration].find(v=>Number.isFinite(v)&&v>0);
      const shot:ReviewShot={number:n,scene:line?.scriptSource?.scene,seconds:duration,dialogue:typeof line?.dialogue==='string'?line.dialogue:''};
      const url=board&&inventorySources(board)[0];
      if(url&&board){
        const slot=projectAttachment(id,board.id,0,url,board.version);
        const r=rights.get(slot.ref);
        if(!r||r.fingerprint!==slot.fingerprint||r.state!=='ok')
          shot.missing=!r?stateLabels.missing:r.fingerprint!==slot.fingerprint?stateLabels.changed:stateLabels[r.state];
        else if(url.startsWith('/api/serve-file?')){
          shot.jpeg=await jpeg(url,request.signal);
          if(shot.jpeg)embedded.push(r);
        }
        length+=shot.jpeg?.length??0;
        if(length>32*1024*1024)throw new SheetLimit();
      }
      shots.push(shot);
    }
    const html=renderReviewSheets(shots);
    // Rendering may take long enough for someone to withdraw consent or replace a board.
    request.signal.throwIfAborted();
    const latest=await sheetInputs(id);
    const rightsNow=new Map(embedded.length?(await projectRights(id,'internal')).rows.map(r=>[r.ref,r] as const):[]);
    const access=await requireProjectAccess(request,id,'export');
    if(!access.ok)return error(access.message,access.status);
    const stale=embedded.some(previous=>{
      const current=rightsNow.get(previous.ref);
      return !current||current.state!=='ok'||current.shot!==previous.shot||
        current.fingerprint!==previous.fingerprint||current.revision!==previous.revision;
    });
    if(stale||latest.script!==initial.script||latest.pictures!==initial.pictures)
      return error('导出期间剧本、分镜或授权已变更，请刷新后重新导出。',409);
    return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8',
      'X-Content-Type-Options':'nosniff','Content-Disposition':'attachment; filename="storyboard.html"'}});
  }catch(e){
    return e instanceof SheetLimit?error('审片页超过容量上限，请分项目导出。',413):error('无法导出，请核对项目素材。',500);
  }
}
