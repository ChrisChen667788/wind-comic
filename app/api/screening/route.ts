import { visitScreening } from '@/lib/repos/screenings';
export const runtime = 'nodejs';
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
export async function POST(request: Request) {
  try {
    const { key } = await request.json();
    return Response.json(await visitScreening(key), { headers });
  } catch {
    return Response.json({ message: '审片邀请无效或已到期。' }, { headers, status: 404 });
  }
}
