import { it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { assetReferenceKeys, referenceKey, traceReferences } from '@/lib/reference-trace-server';
import { readTrace } from '@/lib/reference-trace';
import { ReferenceHistory, groupReferenceHistory } from '@/components/project/reference-history';

it('records distinct roles, including an earlier frame, without leaking source addresses',()=>{
  const url='https://example.invalid/cast?temporary=do-not-store';
  const tail='data:image/png;base64,fixture';
  const trace=traceReferences('film',[url,url,'set',tail],[['library',url],['cast',[url]],['scene','set'],
    ['last',tail,8],['recent','not-selected',8]],tail);
  expect(trace.nodes.map(n=>n.roles)).toEqual([['last'],['library','cast'],['scene']]);
  expect(trace.nodes[0]).toMatchObject({firstFrame:true,fromShot:8});
  expect(JSON.stringify(trace)).not.toMatch(/do-not-store|example|fixture|not-selected/);
  expect(referenceKey('other',url)).not.toEqual(referenceKey('film',url));
  expect(readTrace(trace)).toEqual(trace);
  expect(readTrace({version:1,nodes:[{key:trace.nodes[0].key,roles:['__proto__']}]})).toBeUndefined();
  expect(readTrace({version:1,nodes:[{key:'https://example.invalid',roles:['scene']}]})).toBeUndefined();
  expect(readTrace({version:2,nodes:[]})).toBeUndefined();
});
it('retains prior records, keeps video separate and only links a matching local original',async()=>{
  const local='/api/serve-file?key=one';
  const key=referenceKey('film','older');
  const history=groupReferenceHistory([
    {id:'new',type:'storyboard',shotNumber:5,createdAt:'2026-12-03',data:{referenceTrace:traceReferences('film',['newer'],[['scene','newer']])}},
    {id:'old',type:'storyboard',shotNumber:5,createdAt:'2026-12-01',data:{referenceTrace:traceReferences('film',['older'],[['library','older']])}},
    {id:'out',type:'video',shotNumber:5,createdAt:'2026-12-02',data:{referenceTrace:traceReferences('film',['end'],[['last','end',4]],'end')}},
    {id:'match',type:'character',mediaUrls:[local],referenceKeys:assetReferenceKeys('film','["older"]',local)},
    {id:'external',type:'scene',mediaUrls:['https://example.invalid'],referenceKeys:assetReferenceKeys('film',['newer'])},
    {id:'legacy',type:'storyboard',shotNumber:5,mediaUrls:['legacy']},
    {id:'different',type:'video',shotNumber:6,mediaUrls:['other']},
  ]);
  expect(history.entries.get(5)?.map(e=>e.id)).toEqual(['new','out','old','legacy']);
  expect(history.originals.size).toBe(2);
  expect(assetReferenceKeys('film','not JSON')).toEqual([]);
  render(<ReferenceHistory shot={5} history={history} />);
  fireEvent.click(screen.getByText('参考来源 · 第 5 镜'));
  expect((await screen.findByText('查看项目原图')).getAttribute('href')).toBe(local);
  expect(screen.getByTitle(key).textContent).toBe(key.slice(0,10));
  expect(screen.getByText('（第 4 镜）')).toBeTruthy();
  expect(screen.getByText('旧素材未记录参考来源')).toBeTruthy();
  expect(screen.getAllByRole('link')).toHaveLength(1);
});

it('uses the same creation and update tie breakers for the newest board without losing older rows',()=>{
  const board={type:'storyboard',createdAt:'2026-01-01T11:00:00Z',mediaUrls:['legacy'],shotNumber:1};
  const rows=[{...board,id:'z',updatedAt:'2026-01-02'}, {...board,id:'a',updatedAt:'2026-01-03'},
    {...board,id:'x',type:'scene'}, {...board,id:'unassigned',shotNumber:-1}];
  const {entries}=groupReferenceHistory(rows);
  expect(entries.size).toBe(1);
  expect(entries.get(1)?.map(row=>row.id)).toEqual(['a','z']);
  expect(rows[0].id).toBe('z');
});

it('does not attribute a reused provider address to an arbitrary local version', async () => {
  const shared = 'https://example.invalid/current';
  const local = ['/api/serve-file?key=one','/api/serve-file?key=two'];
  const trace = traceReferences('film', [shared, local[0]], [['cast', shared], ['scene', local[0]]]);
  const records = local.map((url,i) => ({
    id: String(i), type: 'character', mediaUrls: [url], referenceKeys: assetReferenceKeys('film',[shared],url),
  }));
  const history = groupReferenceHistory([
    ...records, { ...records[0], id: 'repeated' },
    { id: 's', type: 'storyboard', shotNumber: 7, data: { referenceTrace: trace } },
  ]);
  expect(history.originals.has(referenceKey('film', shared))).toBe(false);
  expect(history.originals.get(referenceKey('film', local[0]))).toBe(local[0]);
  render(<ReferenceHistory shot={7} history={history} />);
  fireEvent.click(screen.getByText('参考来源 · 第 7 镜'));
  expect(await screen.findByText('匹配到多个版本，请对照原素材')).toBeTruthy();
  expect(screen.getAllByRole('link')).toHaveLength(1);
});
