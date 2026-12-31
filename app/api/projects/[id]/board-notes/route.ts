import {requireProjectAccess} from '@/lib/auth-guard';
import {writeBoardNote} from '@/lib/repos/board-notes';

export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const access=await requireProjectAccess(request,id,'edit');
  if(!access.ok)return Response.json({message:access.message},{status:access.status});
  const result=await writeBoardNote(id,await request.json().catch(()=>null));
  if(result===null)return Response.json({message:'分镜或校样已变化，请刷新后核对。'},{status:409});
  if(!result)return Response.json({message:'请检查镜号、期望文字和退回原因。'},{status:400});
  return Response.json(result);
}
