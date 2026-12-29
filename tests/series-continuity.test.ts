import { expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { breakDown, sourceScript } from '@/lib/script-intent';
import { now, db } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET } from '@/app/api/series/[id]/continuity/route';
import { createAsset } from '@/lib/repos/asset-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { checkEpisodeOrder, type EpisodeReferences } from '@/lib/series-continuity';

const first: EpisodeReferences = {
  project: 'first',
  number: 1,
  position: 0,
  day: 1,
  people: ['秋'],
  scenes: ['码头'],
  pictures: ['outfit'],
  shots: [{ number: 2, people: ['秋'], location: '码头', lookSources: [] }],
  unreadable: false,
  reviewed: false,
  stale: false,
};
const second: EpisodeReferences = {
  ...first,
  project: 'second',
  position: 1,
  number: 2,
  day: 8,
  people: [],
  scenes: [],
  pictures: [],
  shots: [
    { number: 22, people: ['秋', '秋'], location: '码头', lookSources: [{ name: '秋', asset: 'outfit' }] },
  ],
  reviewed: true,
};
it('distinguishes a later appearance from an unavailable source and preserves the original number', () => {
  expect(checkEpisodeOrder([first, second])).toEqual([]);
  const changed = checkEpisodeOrder([second, first]);
  expect(changed.map((r) => r.category).sort()).toEqual(['前情', '时间', '人物', '场景'].sort());
  const omitted = checkEpisodeOrder([second]);
  expect(omitted.map((r) => r.category).sort()).toEqual(['前情', '造型', '人物', '场景'].sort());
  expect(
    omitted
      .filter((n) => n.category !== '前情')
      .every((n) => n.shot === 22 && n.number === 2 && n.project === 'second'),
  ).toBe(true);
  expect(checkEpisodeOrder([first, second])).toEqual([]);
});
it('does not invent location names or flag gaps in published episode numbering as reorders', () => {
  const row = {
    ...second,
    number: 5,
    people: ['秋'],
    shots: [{ ...second.shots[0], location: '', lookSources: [] }],
  };
  expect(checkEpisodeOrder([first, row])).toEqual([]);
  expect(checkEpisodeOrder([first, { ...row, stale: true }])[0].category).toBe('前情');
});
it('excludes foreign assets, handles missing scripts and links back after the source episode is deleted', async () => {
  const series = nanoid(),
    owner = nanoid(),
    foreign = nanoid();
  for (const id of [owner, foreign])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
    ).run(id, id + '@example.invalid', now());
  function add(user: string, n: number) {
    const id = nanoid();
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number) VALUES(?,?,'Demo','draft',?,?,?,?)",
    ).run(id, user, now(), now(), series, n);
    return id;
  }
  const a = add(owner, 1),
    b = add(owner, 2),
    other = add(foreign, 1);
  const picture = await createAsset({
    projectId: a,
    type: 'character',
    name: '秋',
    mediaUrls: ['https://example.invalid/image'],
  });
  await createAsset({ projectId: a, type: 'scene', name: '码头' });
  await createAsset({ projectId: other, type: 'character', name: '秋' });
  await createAsset({ projectId: other, type: 'scene', name: '隐藏地点' });
  const script = await createAsset({
    projectId: b,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 22, characters: ['秋'], location: '码头', dialogue: '不传回的台词' }] },
  });
  await createAsset({
    projectId: b,
    type: 'script',
    name: 'script-en',
    data: { shots: [{ shotNumber: 55, characters: ['other'] }] },
  });
  db.prepare('INSERT INTO series_looks (user_id,series_id,revision,data) VALUES(?,?,?,?)').run(
    owner,
    series,
    1,
    JSON.stringify({
      times: [{ project: b, day: 5, shot: '' }],
      looks: [{ asset: picture.id, character: '秋', day: 1, note: '白衣' }],
    }),
  );
  const req = (auth = true) =>
    GET(
      new Request('http://localhost/', {
        headers: auth ? { authorization: 'Bearer ' + signToken({ id: owner, role: 'user' }) } : {},
      }),
      { params: Promise.resolve({ id: series }) },
    );
  expect((await req(false)).status).toBe(401);
  const result = await (await req()).json();
  expect(JSON.stringify(result)).not.toMatch(/example\.invalid|隐藏地点|不传回的台词/);
  expect(result.rows).toHaveLength(2);
  expect(checkEpisodeOrder(result.rows).map((n) => n.category)).toEqual(['剧本']);
  await deleteProjectCascade(a, owner);
  const issues = checkEpisodeOrder((await (await req()).json()).rows);
  expect(issues.map((n) => n.category)).toEqual(['人物', '场景', '造型']);
  expect(issues.every((n) => n.project === b && n.shot === 22)).toBe(true);
  expect(db.prepare('SELECT data FROM project_assets WHERE id=?').get(script.id)).toEqual({
    data: script.data,
  });
});

it('reads a locked scene heading without turning narration or free-form descriptions into visual assets', async () => {
  const series = nanoid(),
    owner = nanoid(),
    project = nanoid();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
  ).run(owner, owner + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number) VALUES(?,?,'Demo','draft',?,?,?,2)",
  ).run(project, owner, now(), now(), series);
  const parsed = breakDown('旁白：雨停了。\n场景：小码头\n阿夜：出发。', 'preserve');
  if (!parsed.ok) throw Error(parsed.reason);
  const [intro, actor] = sourceScript(parsed, 'draft').shots;
  const prose = '船工正在雨中搬货。';
  const shots = [
    intro,
    actor,
    { ...actor, shotNumber: 3, sceneDescription: prose, scriptSource: undefined },
    {
      ...actor,
      shotNumber: 4,
      sceneDescription: prose,
      scriptSource: { ...actor.scriptSource, edited: true },
    },
    { ...actor, shotNumber: 5, sceneName: '船舱' },
  ];
  await createAsset({ projectId: project, type: 'script', name: '剧本', data: { shots } });
  const req = new Request('https://example.invalid/', {
    headers: { authorization: 'Bearer ' + signToken({ id: owner, role: 'user' }) },
  });
  const response = await GET(req, { params: Promise.resolve({ id: series }) });
  expect(response.status).toBe(200);
  const { rows } = await response.json();
  expect(rows[0].shots[0].people).toEqual([]);
  expect(rows[0].shots.map((s: { location: string }) => s.location)).toEqual(['', '小码头', '', '', '船舱']);
  expect(JSON.stringify(rows)).not.toMatch(/雨停了|出发|船工/);
  expect(
    checkEpisodeOrder(rows)
      .filter((n) => n.category === '场景')
      .map((n) => n.shot),
  ).toEqual([2, 5]);
});
