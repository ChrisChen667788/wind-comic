import {requireProjectAccess} from '@/lib/auth-guard';
import {decideBoard} from '@/lib/repos/board-lock';

export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const access=await requireProjectAccess(request,id,'edit');
  if(!access.ok)return Response.json({message:access.message},{status:access.status});
  const check=await decideBoard(id,await request.json().catch(()=>null));
  if(check===null)return Response.json({message:'镜头或复核状态已变化，请刷新后核对。'},{status:409});
  if(!check)return Response.json({message:'请检查镜号和操作。'},{status:400});
  return Response.json(check, {headers:{'Cache-Control':'no-store'}});
}
