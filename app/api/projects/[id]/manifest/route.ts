import { requireProjectAccess } from '@/lib/auth-guard';
import { listProjectAssets } from '@/lib/repos/asset-repo';
import { buildProjectInventory, InventoryTooLarge } from '@/lib/project-inventory';
import { maxManifestBytes } from '@/lib/portable-manifest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, {params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  const access=await requireProjectAccess(request,id,'view');
  if (!access.ok) return Response.json({message:access.message},{status:access.status});
  try {
    const manifest=await buildProjectInventory(id,await listProjectAssets(id),request.signal);
    const body=JSON.stringify(manifest);
    if (Buffer.byteLength(body)>maxManifestBytes) throw new InventoryTooLarge();
    return new Response(body,{headers:{
      'content-type':'application/json; charset=utf-8',
      'cache-control':'private, no-store',
      'content-disposition':'attachment; filename="wind-comic-manifest.json"',
      'x-content-type-options':'nosniff',
    }});
  } catch (e) {
    if (e instanceof InventoryTooLarge) return Response.json({message:'项目超出本次清单限制。'},{status:413});
    return Response.json({message:'无法生成项目清单。'},{status:503});
  }
}
