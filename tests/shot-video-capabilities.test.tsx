import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { availableShotChains, shotChainPreview } from '@/lib/shot-video-capabilities';
import { clearVideoProviders, registerVideoProvider, selectProviders } from '@/lib/video-providers/registry';
import type { VideoProvider } from '@/lib/video-providers/types';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/dashboard/create',
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  clearVideoProviders();
});
const provider = (id: string, opts: Partial<VideoProvider> = {}): VideoProvider => ({
  id,
  name: 'not-for-display',
  maxDurationSec: 5,
  priority: 1,
  available: () => true,
  generate: vi.fn(),
  supportsText2Video: true,
  supportsImage2Video: true,
  supportsLastFrame: false,
  supportsSubjectReference: false,
  ...opts,
});
it('uses runtime filters for duration, local input, subject and ending frame; private names never leave the server', () => {
  registerVideoProvider(
    provider('private-implementation', { priority: 2, maxDurationSec: 8, supportsLastFrame: true }),
  );
  registerVideoProvider(
    provider('seedance-ark', { acceptsInlineImages: true, supportsSubjectReference: true }),
  );
  registerVideoProvider(provider('veo', { available: () => false }));
  const local = availableShotChains(selectProviders, true);
  expect(local['5s']).toEqual({
    first: ['Seedance（方舟）'],
    subject: ['Seedance（方舟）'],
    last: [],
    subjectLast: [],
  });
  expect(local['8s'].first).toEqual([]);
  const publicInput = availableShotChains(selectProviders, false);
  expect(publicInput['8s'].last).toEqual(['其他插件']);
  expect(publicInput['5s'].first).toEqual(['Seedance（方舟）', '其他插件']);
  expect(JSON.stringify(publicInput)).not.toMatch(/private-implementation|not-for-display/);
  expect(
    shotChainPreview({ videoPriority: 'registry', shotCapabilities: publicInput }, '8s', true).confirm,
  ).toBe(true);
  expect(shotChainPreview({ videoPriority: 'demo' }, '8s', true).confirm).toBe(false);
});

it('updates the visible candidate order then rechecks before creating any project or sending a paid request', async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  let online = true;
  const work = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/runtime/readiness') {
        return Response.json({
          videoPriority: 'registry',
          storage: { driver: 'local' },
          shotCapabilities: {
            '5s': { first: ['MiniMax'], subject: [], last: [] },
            '8s': { first: online ? ['Seedance（方舟）'] : [], subject: [], last: [] },
          },
        });
      }
      if (url === '/api/create-stream') work();
      return Response.json({});
    }),
  );
  const { default: Page } = await import('@/app/dashboard/create/page');
  const { ToastProvider } = await import('@/components/ui/toast-provider');
  const { container } = render(
    <ToastProvider>
      <Page />
    </ToastProvider>,
  );
  await screen.findByText(/5s · 本地首帧.*MiniMax/);
  fireEvent.click(screen.getByRole('button', { name: '8s' }));
  expect(screen.getByText(/8s · 本地首帧.*Seedance/)).toBeTruthy();
  online = false;
  fireEvent.change(container.querySelector('textarea')!, {
    target: { value: '一个女孩在海边找到一封神秘的来信，开始寻找自己的故乡。' },
  });
  fireEvent.click(screen.getByText(/开机 · ROLL/));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('没有匹配'));
  expect(work).not.toHaveBeenCalled();
  expect(screen.getByText(/没有匹配的首选插件/)).toBeTruthy();
});

it('asks before using the live paid chain if the initial candidate preview could not load', async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  let cold = true;
  const work = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/runtime/readiness') {
        if (cold) return Response.json({}, { status: 503 });
        return Response.json({
          videoPriority: 'registry',
          storage: { driver: 'local' },
          shotCapabilities: {
            '5s': { first: ['Seedance'], subject: [], last: [], subjectLast: [] },
          },
        });
      }
      if (url === '/api/create-stream') work();
      return Response.json({});
    }),
  );
  const { default: Page } = await import('@/app/dashboard/create/page');
  const { ToastProvider } = await import('@/components/ui/toast-provider');
  const { container } = render(
    <ToastProvider>
      <Page />
    </ToastProvider>,
  );
  await screen.findByText(/实际使用的引擎取决于/);
  cold = false;
  fireEvent.change(container.querySelector('textarea')!, {
    target: { value: '两名导演在清晨的海滩边排练第一次合作的短剧，准备开拍。' },
  });
  fireEvent.click(screen.getByText(/开机 · ROLL/));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/收费.*Seedance/));
  expect(work).not.toHaveBeenCalled();
});

it('waits for the active creative brief when a previously reviewed request goes stale',async()=>{
 let release!:()=>void;
 let hold=false;
 const requests:Record<string,unknown>[]=[];
 const ready={videoPriority:'demo',storage:{driver:'local'},videoOrder:[]};
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(url==='/api/runtime/readiness'){
   if(hold)await new Promise<void>(resolve=>{release=resolve});
   return Response.json(ready);
  }
  if(url==='/api/create-stream'){
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({error:'fixture'},{status:400});
  }
  return Response.json({});
 }));
 const {default:Page}=await import('@/app/dashboard/create/page');
 const {ToastProvider}=await import('@/components/ui/toast-provider');
 const {container}=render(<ToastProvider><Page/></ToastProvider>);
 const idea='A street vendor watches the last ferry depart.';
 fireEvent.change(container.querySelector('textarea')!,{target:{value:idea}});
 const change=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
 fireEvent.click(screen.getByText('创作简报'));
 change('制作类型','ad');
 change('商品必露要素','保留包装文案');
 change('成片目标时长（秒）','0');
 expect(screen.getByText('请检查简报时长').closest('button')?.disabled).toBe(true);
 change('成片目标时长（秒）','45');
 hold=true;
 fireEvent.click(screen.getByText(/开机 · ROLL/));
 await waitFor(()=>expect(release).toBeTypeOf('function'));
 change('制作类型','film');
 change('镜头与调度','留白');
 hold=false;release();
 await screen.findByText(/开机 · ROLL/);
 expect(requests).toHaveLength(0);
 fireEvent.click(screen.getByText(/开机 · ROLL/));
 await waitFor(()=>expect(requests).toHaveLength(1));
 expect(requests[0].idea).toBe(idea);
 expect(requests[0].creativeBrief).toEqual({kind:'film',fields:{seconds:'45',camera:'留白'}});
});

it('uses the exact two-line script without submitting alternate draft jobs', async () => {
 const requests:Record<string,unknown>[]=[];
 const urls:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  urls.push(url);
  if(url==='/api/runtime/readiness') return Response.json({videoPriority:'demo',storage:{driver:'local'},videoOrder:[]});
  if(url==='/api/create-stream'){
   requests.push(JSON.parse(String(init?.body)));
   return Response.json({error:'fixture'},{status:400});
  }
  return Response.json({});
 }));
 const {default:Page}=await import('@/app/dashboard/create/page');
 const {ToastProvider}=await import('@/components/ui/toast-provider');
 const {container}=render(<ToastProvider><Page/></ToastProvider>);
 const edit=(value:string)=>fireEvent.change(container.querySelector('textarea')!,{target:{value}});
 edit('缺说话人的一段话，不能发起制作。');
 fireEvent.click(screen.getByLabelText('只拆分镜'));
 expect(screen.getByText('请检查原稿').closest('button')?.disabled).toBe(true);
 const idea='小兰：我到了。\n小明：我们走吧。';
 edit(idea);
 expect(screen.getByText(/2 镜 · 2 段台词/)).toBeInTheDocument();
 fireEvent.click(screen.getByText(/开机 · ROLL/));
 await waitFor(()=>expect(requests).toHaveLength(1));
 expect(requests[0]).toMatchObject({idea,scriptIntent:'split'});
 expect(urls).not.toContain('/api/script-drafts');
});
