/**
 * 每一镜拿谁的参考图(lib/character-refs)、参考图怎么变成引擎取得到的形式(lib/engine-refs)—— issue #2。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import { deflateSync, crc32 } from 'zlib';
import {
  PRIMARY, castFromProject, designedOf, designedSheetFor, fallbackCast, lockedCastDirective, primaryAbsentFromShot, storyboardCrefs, subjectReferencesFor,
  subjectsForShot, userImageFor, type Cast,
} from '@/lib/character-refs';
import { matchCharacterName, pickConsistencyRefs } from '@/lib/consistency-policy';
import { buildProgressiveRefs } from '@/lib/seedance-enhance';
import { prependStyleAnchor } from '@/lib/style-bible';
import { buildMultiReferenceBundle } from '@/lib/writer-enhance';
import { crefMissNotice, localImagePath, textOnlyNotice, toEngineRef, toEngineRefs } from '@/lib/engine-refs';
import { klingWithCharacters } from '@/lib/kling-elements';
import { storagePut } from '@/lib/storage';

const LIN = 'https://cdn.example/lin.png';
const LU = 'https://cdn.example/lu.png';
const SHEET_LIN = 'https://cdn.example/sheet-lin.png';
const SHEET_LU = 'https://cdn.example/sheet-lu.png';
const SHEET_GRAN = 'https://cdn.example/sheet-gran.png';
const lead = { name: '林晚', role: 'lead' as const, cw: 125, imageUrl: LIN };
const rival = { name: '陆沉', role: 'antagonist' as const, cw: 80, imageUrl: LU };
const designed = new Map([['林晚', SHEET_LIN], ['陆沉', SHEET_LU], ['奶奶', SHEET_GRAN]]);
/** 用户锁了两个人,奶奶是剧本里另外的角色 */
const two: Cast = { lockedCharacters: [lead, rival], primaryRef: LIN, primaryLocked: true, protagonistName: '林晚', designed };
/** 只传了一张主角图,没写名字 */
const onlyFace: Cast = { lockedCharacters: [], primaryRef: LIN, primaryLocked: true, protagonistName: '林晚', designed };

describe('这一镜有没有主角', () => {
  it('写明了出场的人、每一个都认得出是别人 → 确定没有', () => {
    expect(primaryAbsentFromShot(['陆沉'], two)).toBe(true);
    expect(primaryAbsentFromShot(['奶奶'], two)).toBe(true);
    expect(primaryAbsentFromShot(['奶奶', '陆沉'], two)).toBe(true);
    expect(primaryAbsentFromShot(['奶奶'], onlyFace)).toBe(true);
  });
  it('主角在场、没写出场人物、或写了个认不出的名字 → 不敢说没有', () => {
    for (const names of [['林晚'], ['陆沉', '林晚'], [], undefined, ['神秘人'], ['陆沉', '神秘人']]) {
      expect(primaryAbsentFromShot(names, two), JSON.stringify(names)).toBe(false);
    }
  });
  it('不知道主角叫什么 / 没有主角图 → 不敢说没有', () => {
    expect(primaryAbsentFromShot(['奶奶'], { ...onlyFace, protagonistName: undefined })).toBe(false);
    expect(primaryAbsentFromShot(['奶奶'], { ...onlyFace, primaryRef: undefined })).toBe(false);
  });
});

describe('用户给这个角色传的图', () => {
  it('按名字找;没传的返回空', () => {
    expect(userImageFor('林晚', two)).toBe(LIN);
    expect(userImageFor('陆沉', two)).toBe(LU);
    expect(userImageFor('奶奶', two)).toBeUndefined();
  });
  it('只传了一张主角图:归角色表第 1 个人,不归别人', () => {
    expect(userImageFor('林晚', onlyFace)).toBe(LIN);
    expect(userImageFor('陆沉', onlyFace)).toBeUndefined();
  });
  it('主角图是从定妆图里自动取的(用户没传):不算用户的图', () => {
    expect(userImageFor('林晚', { ...onlyFace, primaryLocked: false })).toBeUndefined();
  });
  it('主角图有主(锁定角色在角色表里另有其人):不再塞给第 1 个角色', () => {
    const c: Cast = { lockedCharacters: [{ ...lead, name: '陆沉' }], primaryRef: LIN, primaryLocked: true, protagonistName: '林晚', designed };
    expect(userImageFor('林晚', c)).toBeUndefined();
    expect(userImageFor('陆沉', c)).toBe(LIN);
  });
});

describe('名字对不对得上:说不准就不认,不猜', () => {
  const dad = { ...rival, name: '林爸', role: 'supporting' as const, imageUrl: 'https://cdn.example/dad.png' };
  const table = (...n: string[]) => new Map(n.map((k) => [k, `https://cdn.example/sheet-${k}.png`]));
  it('**「林」同时对得上林爸和林晚:不给林爸的脸,按「可能是主角」处理**(与锁定的先后无关)', () => {
    for (const lockedCharacters of [[dad, lead], [lead, dad]]) {
      const c: Cast = { lockedCharacters, primaryRef: LIN, primaryLocked: true, protagonistName: '林晚', designed: table('林晚', '林爸') };
      expect(userImageFor('林', c)).toBeUndefined();
      expect(primaryAbsentFromShot(['林'], c)).toBe(false);
      expect(subjectsForShot(['林'], c).map((s) => s.imageUrl)).toEqual([LIN]);
    }
  });
  it('**Linda 不是 Lin**:两个人在角色表里各有一行,就各用各的图', () => {
    const c: Cast = { lockedCharacters: [{ ...lead, name: 'Lin' }], primaryRef: LIN, primaryLocked: true, protagonistName: 'Lin', designed: table('Lin', 'Linda') };
    expect(userImageFor('Linda', c)).toBeUndefined();
    expect(subjectsForShot(['Linda'], c)).toEqual([{ name: 'Linda', imageUrl: 'https://cdn.example/sheet-Linda.png' }]);
    expect(subjectsForShot(['lin'], c)[0].imageUrl).toBe(LIN);
  });
  it('正常一侧:同一个人的不同写法还是认得出', () => {
    const c: Cast = { ...two, designed: table('林晚', '陆沉', '奶奶') };
    for (const n of ['林晚(笑)', '林晚(陆沉的妹妹)', ' 林晚 ', '林晚晚']) expect(userImageFor(n, c), n).toBe(LIN);
    const variant: Cast = { lockedCharacters: [{ ...lead, name: '李长安' }], primaryRef: LIN, primaryLocked: true, protagonistName: '李长安道长', designed: table('李长安道长', '柳如烟') };
    for (const n of ['李长安道长', '李长安', '长安']) expect(userImageFor(n, variant), n).toBe(LIN);
  });
  it('匹配函数本身:对得上的不止一个就不认,唯一一个才认', () => {
    expect(matchCharacterName('林', [dad, lead]), '名单里就有两个').toBeUndefined();
    expect(matchCharacterName('林', [dad], ['林晚', '林爸']), '名单里一个、角色表里还有一个').toBeUndefined();
    expect(matchCharacterName('林', [dad], ['林爸', '奶奶']), '唯一').toBe(dad);
    expect(matchCharacterName('Linda', [{ name: 'Lin' }], ['Lin', 'Linda'])).toBeUndefined();
    const li = { name: '李长安' };
    expect(matchCharacterName('长安', [li], ['李长安道长', '柳如烟']), '角色表里那个是同一位的另一种写法').toBe(li);
    expect(matchCharacterName('李长安道长', [li], ['李长安道长', '柳如烟'])).toBe(li);
  });
  it('中点、全角字母、连字符的写法差别不影响', () => {
    const su = { name: '玛丽·苏' }; const max = { name: 'Max-7' };
    for (const n of ['玛丽苏', '玛丽・苏', '玛丽 · 苏']) expect(matchCharacterName(n, [su, max]), n).toBe(su);
    for (const n of ['Ｍａｘ７', 'max 7', 'MAX—7']) expect(matchCharacterName(n, [su, max]), n).toBe(max);
  });
  it('角色表里没有的名字、空名单:不认', () => {
    expect(matchCharacterName('王五', [lead, rival], ['林晚', '陆沉'])).toBeUndefined();
    for (const bad of ['', '  ', '()', undefined, 3]) expect(matchCharacterName(bad as never, [lead], [])).toBeUndefined();
    expect(matchCharacterName('林晚', undefined)).toBeUndefined();
  });
});

describe('主角图是谁的', () => {
  it('**只锁了一个配角:他的图归他,真主角的镜头不会被塞上他的脸**', () => {
    const c: Cast = { lockedCharacters: [rival], primaryRef: LU, primaryLocked: true, protagonistName: '林晚', designed };
    expect(primaryAbsentFromShot(['林晚'], c)).toBe(true);
    expect(userImageFor('林晚', c)).toBeUndefined();
    expect(subjectsForShot(['林晚'], c)).toEqual([{ name: '林晚', imageUrl: SHEET_LIN }]);
    expect(subjectsForShot(['陆沉'], c)).toEqual([{ name: '陆沉', imageUrl: LU }]);
  });
  it('名字在剧本里找不到:归剧本的第 1 个角色', () => {
    const c: Cast = { lockedCharacters: [{ ...lead, name: 'Plushy' }], primaryRef: LIN, primaryLocked: true, protagonistName: '毛绒怪', designed: new Map([['毛绒怪', SHEET_LIN], ['奶奶', SHEET_GRAN]]) };
    expect(userImageFor('毛绒怪', c)).toBe(LIN);
    expect(primaryAbsentFromShot(['奶奶'], c)).toBe(true);
    expect(primaryAbsentFromShot(['毛绒怪'], c)).toBe(false);
  });
});

describe('这一镜锁谁', () => {
  it('**只有配角的镜头:第一位是配角,没有主角的脸**', () => {
    expect(subjectsForShot(['陆沉'], two)).toEqual([{ name: '陆沉', imageUrl: LU }]);
    expect(subjectsForShot(['奶奶'], two)).toEqual([{ name: '奶奶', imageUrl: SHEET_GRAN }]);
  });
  it('按出场顺序;用户的图优先于定妆图', () => {
    expect(subjectsForShot(['陆沉', '林晚'], two).map((s) => s.imageUrl)).toEqual([LU, LIN]);
    expect(subjectsForShot(['林晚', '奶奶'], two).map((s) => s.imageUrl)).toEqual([LIN, SHEET_GRAN]);
  });
  it('没写出场人物、或名字认不出:主角补在最前(单角色片子名字对不上很常见)', () => {
    expect(subjectsForShot([], two)).toEqual([{ name: '林晚', imageUrl: LIN }]);
    expect(subjectsForShot(undefined, onlyFace)).toEqual([{ name: PRIMARY, imageUrl: LIN }]);
    expect(subjectsForShot(['怪物'], onlyFace)).toEqual([{ name: PRIMARY, imageUrl: LIN }]);
  });
  it('用户什么都没锁:用定妆图,不补主角', () => {
    const none: Cast = { primaryRef: SHEET_LIN, primaryLocked: false, protagonistName: '林晚', designed };
    expect(subjectsForShot(['奶奶'], none)).toEqual([{ name: '奶奶', imageUrl: SHEET_GRAN }]);
    expect(subjectsForShot([], none)).toEqual([]);
  });
  it('张数上限、占位图不算、同一张不重复', () => {
    expect(subjectsForShot(['林晚', '陆沉', '奶奶'], two)).toHaveLength(2);
    expect(subjectsForShot(['林晚', '陆沉', '奶奶'], two, 3)).toHaveLength(3);
    expect(subjectsForShot(['奶奶'], { ...two, designed: new Map([['奶奶', 'data:image/svg+xml;utf8,x'], ['林晚', SHEET_LIN]]) })).toEqual([]);
    expect(subjectsForShot(['林晚', '林晚'], two)).toHaveLength(1);
  });
  it('多角度图跟着本人走', () => {
    const c: Cast = { ...two, lockedCharacters: [{ ...lead, refs: [{ role: 'side', url: 'https://cdn.example/side.png' }] } as never, rival] };
    expect(subjectsForShot(['林晚'], c)[0].refImageUrls).toEqual(['https://cdn.example/side.png']);
    expect(subjectsForShot(['陆沉'], c)[0].refImageUrls).toBeUndefined();
  });
});

describe('单镜重生 / 重画分镜', () => {
  it('知道这一镜是谁就只给他们;不知道照旧给全部锁定角色', () => {
    expect(subjectReferencesFor(['陆沉'], two)).toEqual([{ type: 'character', name: '陆沉', imageUrl: LU }]);
    expect(subjectReferencesFor(undefined, two).map((s) => s.name)).toEqual(['林晚', '陆沉']);
    expect(subjectReferencesFor([], two)).toHaveLength(2);
  });
  it('重画分镜:主图是出场第 1 个人,其余进附加;cw 用他自己的', () => {
    expect(storyboardCrefs(['陆沉', '奶奶'], two)).toEqual({ cref: LU, cw: 80, extras: [SHEET_GRAN] });
    expect(storyboardCrefs(['奶奶'], two)).toEqual({ cref: SHEET_GRAN, extras: [] });
    expect(storyboardCrefs(undefined, two)).toEqual({ cref: LIN, cw: 125, extras: [] });
  });
  it('只有配角、又没有他的图:宁可不给,也不拿主角的脸顶', () => {
    const c: Cast = { ...two, designed: new Map([['林晚', SHEET_LIN], ['奶奶', '']]) };
    expect(storyboardCrefs(['奶奶'], c)).toEqual({ cref: undefined, extras: [] });
  });
  it('项目行解析出来的上下文:缺名字 / 缺图的条目不进来', () => {
    const c = castFromProject({ primaryRef: LIN, lockedCharacters: [lead, { ...rival, imageUrl: '' }, { ...rival, name: '' }] }, { protagonistName: '林晚', designed });
    expect(c.lockedCharacters).toEqual([lead]);
    expect(c).toMatchObject({ primaryRef: LIN, primaryLocked: true, protagonistName: '林晚' });
    expect(castFromProject({ lockedCharacters: [] }).primaryLocked).toBe(false);
  });
});

describe('确定没有主角的镜头,各处的兜底也不塞主角', () => {
  const map = new Map([['林晚', SHEET_LIN]]);   // 奶奶的定妆图没画出来
  it('分镜图:宁可不带角色参考', () => {
    const base = { primaryCharacterRef: LIN, primaryCharacterRefLocked: true, charUrlMap: map, shotCharacterNames: ['奶奶'], knownNames: ['林晚', '奶奶'], lockedCharacters: [lead] };
    expect(pickConsistencyRefs({ ...base, primaryAbsent: true } as never).cref).toBeUndefined();
    expect(pickConsistencyRefs(base as never).cref).toBe(LIN);
  });
  it('视频参考包:不拿第一个角色的图顶', () => {
    const base = { shotCharacterNames: ['奶奶'], characterImageMap: map, subjects: [] };
    expect(buildMultiReferenceBundle({ ...base, primaryAbsent: true } as never).referenceImages).toEqual([]);
    expect(buildMultiReferenceBundle(base as never).referenceImages).toEqual([SHEET_LIN]);
  });
  it('角色表:没画出来的也留着名字', () => {
    expect([...designedOf([{ character: '林晚', imageUrl: LIN }, { name: '奶奶', imageUrl: 'data:image/svg+xml;utf8,x' }, { imageUrl: LU }, { name: '林晚', imageUrl: LU }])]).toEqual([['林晚', LIN], ['奶奶', '']]);
    expect(designedOf(undefined).size).toBe(0);
  });
});

describe('用户的图送不进去时的替补(只有 MJ 用)', () => {
  it('给同一个人的定妆图;本来就是定妆图、没画出来、没有 cref 都不给', () => {
    expect(designedSheetFor(LIN, ['林晚'], two)).toBe(SHEET_LIN);
    expect(designedSheetFor(LU, ['林晚', '陆沉(笑)'], two)).toBe(SHEET_LU);
    expect(designedSheetFor(LIN, undefined, onlyFace), '没写出场人物:主角').toBe(SHEET_LIN);
    expect(designedSheetFor(SHEET_GRAN, ['奶奶'], two)).toBeUndefined();
    expect(designedSheetFor(undefined, ['林晚'], two)).toBeUndefined();
    expect(designedSheetFor(LIN, ['林晚'], { ...two, designed: new Map([['林晚', '']]) })).toBeUndefined();
  });
});

describe('写给导演的话', () => {
  it('列出名字和身份,要求原样照抄;没锁人就是空串', () => {
    const d = lockedCastDirective([lead, rival]);
    expect(d).toContain('「林晚」(主角)、「陆沉」(对手)');
    expect(d).toContain('name 原样照抄');
    for (const none of [undefined, [], [{ ...lead, imageUrl: '' }]]) expect(lockedCastDirective(none as never)).toBe('');
  });
  it('没有模型可用时的兜底角色表也用锁定的人', () => {
    expect(fallbackCast('雨夜追凶', [lead, rival]).map((c) => c.name)).toEqual(['林晚', '陆沉']);
    expect(fallbackCast('雨夜追凶', undefined).map((c) => c.name)).toEqual(['主角', '伙伴']);
    expect(fallbackCast('雨夜追凶', [])).toHaveLength(2);
  });
});

// ─────────────────────────── 参考图换成引擎取得到的形式 ───────────────────────────

/** 真 PNG(纯色);noise=true 时写随机像素,体积大、压不动 */
function png(w: number, h: number, noise = false): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const raw = noise ? randomBytes((w * 3 + 1) * h) : Buffer.alloc((w * 3 + 1) * h, 90);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;   // 每行的滤波类型:不滤波
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const PUB = path.join(process.cwd(), 'public', `__cref-test-${process.pid}.png`);
let stored = '';
let big = '';
let notImage = '';
beforeAll(async () => {
  stored = (await storagePut(png(8, 8), 'image/png', '.png')).url;
  big = (await storagePut(png(2200, 1100, true), 'image/png', '.png')).url;
  notImage = (await storagePut(Buffer.from('not an image at all'), 'text/plain', '.txt')).url;
  fs.writeFileSync(PUB, png(4, 4));
}, 60_000);
afterAll(() => { fs.rmSync(PUB, { force: true }); });

describe('参考图 → 引擎取得到的形式', () => {
  it('**上传到本机的角色图转成内嵌图**;带着本站域名的、public 下的也认', async () => {
    expect(stored).toMatch(/^\/api\/serve-file\?/);
    const inline = await toEngineRef(stored);
    expect(inline).toMatch(/^data:image\/png;base64,/);
    expect(Buffer.from(inline!.split(',')[1], 'base64').equals(png(8, 8))).toBe(true);
    expect(await toEngineRef(`https://my-studio.example${stored}`)).toBe(inline);
    expect(await toEngineRef(`/${path.basename(PUB)}`)).toMatch(/^data:image\/png;base64,/);
  });
  it('公网图、已经内嵌的原样', async () => {
    for (const u of [LIN, 'http://cdn.example/x.jpg', 'data:image/jpeg;base64,AAAA']) expect(await toEngineRef(u)).toBe(u);
  });
  it('大图先缩到长边 1536', async () => {
    const sharp = (await import('sharp')).default;
    const raw = fs.statSync(localImagePath(big)!).size;
    expect(raw).toBeGreaterThan(1_500_000);
    const out = Buffer.from((await toEngineRef(big))!.split(',')[1], 'base64');
    expect(out.length).toBeLessThan(raw);
    const m = await sharp(out).metadata();
    expect([m.width, m.height]).toEqual([1536, 768]);
  }, 30_000);
  it('拿不到的返回 null:回环地址、没有签名的任意路径、不存在的、不是图片的、public 之外的', async () => {
    for (const u of ['http://localhost:3000/x.png', 'http://127.0.0.1/x.png', 'http://[::1]/x.png', 'http://[::ffff:127.0.0.1]/x.png', '/api/serve-file?path=/etc/hosts', '/api/serve-file?key=ffffffffffffffffffffffff',
      '/../package.json', '/%2e%2e/package.json', '/no-such.png', notImage, 'data:image/svg+xml;utf8,<svg/>', 'file:///etc/hosts', '', null, undefined]) {
      expect(await toEngineRef(u as never), String(u)).toBeNull();
    }
  });
  it('public 之外的文件连路径都不给(不靠「碰巧不是图片」挡住)', () => {
    for (const u of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '//evil.example/x.png', '/api/serve-file?path=/etc/hosts']) expect(localImagePath(u), u).toBeNull();
    expect(localImagePath(`/${path.basename(PUB)}`)).toBe(PUB);
  });
  it('一组参考图:读不出来的列进 lost,转出来相同的不重复', async () => {
    const { refs, lost } = await toEngineRefs({ cref: stored, sref: LIN, referenceImages: [stored, `https://my.example${stored}`, '/api/serve-file?key=eeeeeeeeeeeeeeeeeeeeeeee'], keep: 1 } as never) as any;
    expect(refs.cref).toMatch(/^data:image/);
    expect(refs.sref).toBe(LIN);
    expect(refs.referenceImages).toEqual([refs.cref]);
    expect(refs.keep).toBe(1);
    expect(lost).toEqual(['/api/serve-file?key=eeeeeeeeeeeeeeeeeeeeeeee']);
    expect((await toEngineRefs({})).refs).toEqual({ cref: undefined, sref: undefined, referenceImages: undefined });
  });
});

describe('画风锚、前一张定妆图:存在本机的也传下去,占位图不传', () => {
  it('prependStyleAnchor / buildProgressiveRefs', () => {
    const local = '/api/serve-file?key=aaaaaaaaaaaaaaaa'; const mock = 'data:image/svg+xml;utf8,x';
    expect(prependStyleAnchor(local, [LIN])).toEqual([local, LIN]);
    expect(prependStyleAnchor(mock, [LIN])).toEqual([LIN]);
    expect(buildProgressiveRefs({ primaryCharRef: local, maxRefs: 2 })).toEqual([local]);
    expect(buildProgressiveRefs({ primaryCharRef: mock, maxRefs: 2 })).toEqual([]);
  });
});

describe('可灵「首帧 + 角色图」同送', () => {
  const kling = (fn: (images: string[]) => Promise<string>) => ({ generateVideoWithElements: (images: string[]) => fn(images) });
  it('开了才用;失败、没有可用的角色图都返回 null(调用方接着走单图),不抛错', async () => {
    const sent: string[][] = [];
    const ok = kling(async (i) => { sent.push(i); return 'https://v.test/1.mp4'; });
    expect(await klingWithCharacters(ok, LIN, [{ imageUrl: LU }, { imageUrl: LIN }], 'p', {}, { KLING_ELEMENTS: '1' })).toBe('https://v.test/1.mp4');
    expect(sent).toEqual([[LIN, LU]]);   // 首帧就是角色图时不重复占名额
    expect(await klingWithCharacters(ok, LIN, [{ imageUrl: LU }], 'p', {}, {})).toBeNull();
    expect(await klingWithCharacters(ok, LIN, [{ imageUrl: '/api/serve-file?key=eeeeeeeeeeeeeeeeeeeeeeee' }], 'p', {}, { KLING_ELEMENTS: '1' })).toBeNull();
    expect(sent).toHaveLength(1);
    expect(await klingWithCharacters(kling(async () => { throw new Error('1102 套餐未开通'); }), LIN, [{ imageUrl: LU }], 'p', {}, { KLING_ELEMENTS: '1' })).toBeNull();
  });
});

describe('没送到就说出来', () => {
  const INLINE = 'data:image/png;base64,AAAA';
  it('收得到的引擎不说话;收不到的说清楚是哪家、为什么', () => {
    for (const e of ['minimax-multi', 'minimax-single', 'falflux', 'seedream'] as const) expect(crefMissNotice(e, INLINE, {}), e).toBeNull();
    for (const e of ['mj', 'falflux', 'seedream'] as const) expect(crefMissNotice(e, LIN, {}), e).toBeNull();
    expect(crefMissNotice('mj', INLINE, {})).toMatch(/Midjourney 只收公网图片地址.*S3/);
    expect(crefMissNotice('mj', undefined, {})).toBeNull();
  });
  it('网关 FLUX 只收文字 —— 除非用户确认它支持传图', () => {
    expect(crefMissNotice('kontext', LIN, {})).toMatch(/只收文字/);
    expect(crefMissNotice('kontext', LIN, { KONTEXT_GATEWAY_IMAGE_INPUT: '1' })).toBeNull();
    expect(crefMissNotice('kontext', INLINE, { KONTEXT_GATEWAY_IMAGE_INPUT: '1' })).toMatch(/只收文字|没有送到/);
  });
  it('视频:Veo / HappyHorse 遇到本机分镜图要说;公网图、没有图、别的引擎不说', () => {
    expect(textOnlyNotice('veo', '/api/serve-file?key=a', 3)).toMatch(/第 3 镜:Veo/);
    expect(textOnlyNotice('happyhorse', INLINE, 3)).toMatch(/HappyHorse/);
    const said = new Set<string>();
    expect([textOnlyNotice('veo', INLINE, 1, said), textOnlyNotice('veo', INLINE, 2, said), textOnlyNotice('happyhorse', INLINE, 2, said)].map((x) => !!x), '整片只说一次,每家各说各的').toEqual([true, false, true]);
    for (const [e, f] of [['veo', LIN], ['veo', ''], ['veo', undefined], ['minimax', INLINE], ['kling', INLINE]] as const) expect(textOnlyNotice(e, f, 3)).toBeNull();
  });
});
