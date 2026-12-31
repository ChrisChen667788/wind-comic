import { NextResponse } from 'next/server';
import { requireProjectAccess } from '@/lib/auth-guard';
import { validUse } from '@/lib/asset-rights';
import { planShotCopy } from '@/lib/copy-shot';
import { scriptAssetRevision } from '@/lib/polish-revision';
import { isPrimaryScript } from '@/lib/script-asset';
import { projectRights } from '@/lib/repos/asset-rights';
import { getAsset, updateAssetDataInProject } from '@/lib/repos/asset-repo';
import { loadReviewExclusions } from '@/lib/repos/cast-review';

const fail=(message:string,status=400)=>NextResponse.json({message},{status});
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const access=await requireProjectAccess(request,id,'edit');
  if(!access.ok)return fail(access.message,access.status);
  const body=await request.json().catch(()=>null);
  if(!body || typeof body.assetId!=='string' || typeof body.revision!=='string' || !validUse(body.purpose)
    || !['preview','apply'].includes(body.mode))return fail('请选择镜头、复制项和用途。');
  const {assetId,from,to,groups,purpose,revision}=body;
  const asset=await getAsset(assetId);
  if (!asset || asset.project_id!==id || asset.type!=='script' || !isPrimaryScript(asset.name))
    return fail('找不到主稿。',404);
  const conflict=()=>fail('主稿或素材登记已变化，请刷新后再预览。',409);
  if(typeof asset.data!=='string'||scriptAssetRevision(asset.data)!==revision)return conflict();
  let script;
  try{ script=JSON.parse(asset.data); }catch{return conflict();}
  const plan=planShotCopy(script?.shots,from,to,groups);
  if(!plan)return fail('请检查主稿镜号是否重复或缺失，选择两个不同的镜头和有效的复制项。');
  const {next,edits,warnings,sourceNumber,targetNumber}=plan;
  let rows;
  try{
    rows=(await projectRights(id,purpose)).rows.filter(r=>!r.shot||r.shot===sourceNumber||r.shot===targetNumber);
  }catch{return fail('暂时无法核对素材登记，请稍后重试。',503);}
  const review=await loadReviewExclusions(id);
  if(!review.allowsShot(sourceNumber))warnings.push('来源分镜未通过角色复核或记录不可用，不继承参考图。');
  const issues=rows.filter(r=>r.state!=='ok').map(({name,kind,shot,slot,state})=>({name,kind,shot,slot,state}));
  const receipt=scriptAssetRevision(JSON.stringify([assetId,revision,from,to,groups,purpose,rows,warnings]));
  if(body.mode==='preview')return NextResponse.json({edits,warnings,issues,receipt});
  if(!edits.length)return fail('没有可以应用的变更。');
  if(receipt!==body.receipt)return conflict();
  script.shots[to]=next;
  if(!await updateAssetDataInProject(assetId,id,script,asset.data))return conflict();
  return NextResponse.json({shot:next,scriptRevision:scriptAssetRevision(JSON.stringify(script))});
}
