/**
 * lib/name-key — 角色名比对用的统一写法(issue #2 后续)。
 *
 * 剧本、用户锁定的角色、定妆图、DNA 表里的名字常常不是同一种写法:全角半角、大小写、空格标点、
 * 「·」这类间隔号,还有繁体和简体 —— 用户用繁体给角色起名「陳曉明」,剧本写的是「陈晓明」,
 * 原来对不上,这一镜就当成没锁这个人。这里把名字统一成一种写法再比:
 *   NFKC(全角字母数字统一)→ 小写 → 繁体转简体(逐字,OpenCC 的繁→简字表,台湾和香港写法都认)→ 去空格标点。
 *
 * 只用来**比对**,不改显示的名字。两边都过同一个函数,所以个别一对多的字(「乾」单独出现会转成「干」)
 * 两边转得一样,不影响比对。
 */
import * as OpenCC from 'opencc-js/t2cn';

// 台湾、香港写法的异体字先各转一遍(「裡」「裏」都成「里」),再走通用繁→简
const fromTw = OpenCC.Converter({ from: 'tw', to: 'cn' });
const fromHk = OpenCC.Converter({ from: 'hk', to: 'cn' });

/** 名字里的繁体字转成简体(只比对用)。没有繁体字的原样返回。 */
export function toSimplifiedName(s: string): string {
  if (!s) return s;
  return fromHk(fromTw(s));
}

const PUNCT = /[\s,.，。、:：;；!！?？\-—·・•‧()（）\[\]【】<>《》「」『』"'“”‘’]/g;

// 同一批名字每镜都要比几十次,转换结果留一份
const memo = new Map<string, string>();
const MEMO_MAX = 2000;

/** 比对用的名字写法:大小写、全半角、标点空格、繁简都不再算不同。 */
export function nameKey(s: string | null | undefined): string {
  if (typeof s !== 'string' || !s) return '';
  const hit = memo.get(s);
  if (hit !== undefined) return hit;
  const out = toSimplifiedName(s.normalize('NFKC').toLowerCase()).replace(PUNCT, '').trim();
  if (memo.size >= MEMO_MAX) memo.clear();
  memo.set(s, out);
  return out;
}
