import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { ShotActionFields } from '@/components/project/shot-action-fields';
import { applyShotFields, changedShotFields, readShotFields } from '@/lib/shot-fields';
import { GET,PATCH } from '@/app/api/projects/[id]/route';
import { signToken } from '@/app/api/auth/lib';
import { db, now } from '@/lib/db';
import { nanoid } from 'nanoid';
import { createAsset } from '@/lib/repos/asset-repo';
import { scriptAssetRevision } from '@/lib/polish-revision';

const shot={shotNumber:5,shotId:'stable',action:'推门',characters:['小满'],dialogue:'早。',scriptSource:{scene:3},screenPair:null};
const characters=[{name:'小满',appearance:'棕色短发'}, {name:'小明',appearance:'白围巾'}];
const data={shots:[shot,{shotNumber:9,action:'跑'}],characters,polishHistory:[{polished:'旧稿'}]};

afterEach(cleanup);
it('sends only action changes and leaves the complete original script unchanged',()=>{
  const original=readShotFields(shot);
  const delta=changedShotFields(original,{...original,action:'转身'});
  expect(delta).toEqual({action:'转身'});
  expect(applyShotFields(data,0,delta)).toEqual({...data,shots:[{...shot,action:'转身',scriptSource:{scene:3,edited:true}},data.shots[1]]});
  expect(shot.action).toBe('推门');
  expect(applyShotFields(data,0,{emotion:'冷静'})?.shots[0].scriptSource).toEqual({scene:3});
  expect(changedShotFields(readShotFields(),readShotFields({action:null}))).toEqual({});
});
it('does not guess the cast or put lock addresses in the panel',()=>{
  const onChange=vi.fn();
  const props={cast:characters,locked:[{name:'小满',imageUrl:'private-link'}],value:shot.action,onChange};
  const {container,rerender}=render(<ShotActionFields shot={shot} {...props}/>);
  expect(screen.getByText('已锁定参考图')).toBeTruthy();
  expect(screen.getByText('棕色短发')).toBeTruthy();
  expect(container.innerHTML).not.toMatch(/private-link|白围巾/);
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'抬手'}});
  expect(onChange).toHaveBeenCalledWith('抬手');
  rerender(<ShotActionFields shot={{}} {...props}/>);
  expect(screen.queryByText('棕色短发')).toBeNull();
  expect(screen.getByText(/这镜没有列出角色/)).toBeTruthy();
});
it('only accepts a versioned, project-scoped text patch and protects cast on stale saves',async()=>{
  const u=nanoid(),other=nanoid(),id=nanoid();
  for (const name of [u,other]) db.prepare("INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)")
    .run(name,name+'@example.invalid',now());
  const locked=JSON.stringify([{name:'小满',imageUrl:'locked-photo'}]);
  db.prepare("INSERT INTO projects(id,user_id,title,status,created_at,updated_at,locked_characters,script_data) VALUES(?,?,'example','active',?,?,?,?)").run(id,u,now(),now(),locked,JSON.stringify(data));
  const asset=await createAsset({projectId:id,type:'script',name:'剧本',data});
  const copy=await createAsset({projectId:id,type:'script',name:'script-original',data});
  const headers=(user:string)=>user?{authorization:'Bearer '+signToken({id:user,role:'user'})}:new Headers();
  const ctx={params:Promise.resolve({id})};
  const read=async()=> (await GET(new Request('http://localhost/',{headers:headers(u)}),ctx)).json();
  const select=(p:any)=>p.assets.find((row:any)=>row.id===asset.id);
  const base=select(await read());
  expect(base.scriptRevision).toBe(scriptAssetRevision(JSON.stringify(data)));
  const edit={revision:base.scriptRevision,index:0,changes:{action:'抬手'}};
  const save=(body:unknown,user=u)=>PATCH(new Request('http://localhost/',{
    method:'PATCH',headers:headers(user),body:JSON.stringify(body)}),ctx);
  const payload={assetId:asset.id,shotEdit:edit};
  expect((await save(payload,'')).status).toBe(401);
  expect((await save(payload,other)).status).toBe(403);
  expect((await save({...payload,assetId:copy.id})).status).toBe(409);
  expect((await save({...payload,data:{characters:[]}})).status).toBe(400);
  for (const changes of [{characters:['小明']},{appearance:'改写'}, {referenceOrder:[]},{action:'x'.repeat(2001)},{action:{}},{}])
    expect((await save({...payload,shotEdit:{...edit,changes}})).status).toBe(400);
  for (const index of [-1,0.5,2,'0']) expect((await save({...payload,shotEdit:{...edit,index}})).status).toBe(400);
  const result=await save(payload);
  expect(result.status).toBe(200);
  expect((await save(payload)).status).toBe(409);
  const fresh=await read();
  expect(select(fresh).scriptRevision).toBe((await result.json()).scriptRevision);
  expect(select(fresh).data).toEqual(applyShotFields(data,0,edit.changes));
  expect(fresh.lockedCharacters).toEqual(JSON.parse(locked));
  expect(fresh.assets.find((row:any)=>row.id===copy.id).data).toEqual(data);
});

it('does not assign a look or a lock to the first of two equivalent names',()=>{
  const duplicate=[...characters,{name:'小滿',appearance:'蓝围巾'}];
  const props={shot,locked:[{name:'小满', imageUrl:'private'}],value:'',onChange:vi.fn()};
  const {container,rerender}=render(<ShotActionFields {...props} cast={duplicate}/>);
  expect(screen.getByText('角色名有重复，请先核对外形和锁定图。')).toBeTruthy();
  expect(container.textContent).not.toMatch(/棕色短发|蓝围巾|已锁定参考图/);
  rerender(<ShotActionFields {...props} cast={characters} locked={[...props.locked,{name:'小滿',imageUrl:'other'}]}/>);
  expect(screen.getByText('棕色短发')).toBeTruthy();
  expect(screen.getByText('锁定参考不唯一，请核对。')).toBeTruthy();
  expect(container.innerHTML).not.toMatch(/已锁定参考图|private|other/);
  rerender(<ShotActionFields {...props} cast={characters}/>);
  expect(screen.getByText('已锁定参考图')).toBeTruthy();
});
