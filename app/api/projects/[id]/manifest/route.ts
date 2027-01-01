import { requireProjectAccess } from '@/lib/auth-guard';
import { listProjectAssets } from '@/lib/repos/asset-repo';
import { buildProjectInventory, InventoryTooLarge } from '@/lib/project-inventory';
import { withCaptionSummary } from '@/lib/manifest-captions';
import { maxManifestBytes } from '@/lib/portable-manifest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, {params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  const access=await requireProjectAccess(request,id,'export');
  if (!access.ok) return Response.json({message:access.message},{status:access.status});
  try {
    const version = request.headers.get('x-wind-manifest-version') ?? '1';
    if (version !== '1' && version !== '2') return Response.json({message:'不支持此清单版本。'},{status:400});
    const rows = await listProjectAssets(id);
    const inventory = await buildProjectInventory(id,rows,request.signal);
    const manifest = version === '2' ? await withCaptionSummary(id,rows,inventory) : inventory;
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
