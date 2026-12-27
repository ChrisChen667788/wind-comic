import type { Breakdown } from './script-intent';
type Source = Extract<Breakdown, { ok: true }>;
export type StoryPoint = { scene: number; shot: number; line: number; place: string; detail: string };
type Finding = {
  kind: '道具' | '人物' | '地点' | '时间';
  message: string;
  previous: StoryPoint;
  current: StoryPoint;
};
type Held = { name: string | null; source: StoryPoint };

// Only explicit action lines can change possession. Dialogue and imagined actions are not events.
const take = /^([\p{L}·]{1,15}?)(?:拿起|捡起|拾起|拿走|放下|丢下|放回)([\p{L}\p{N}·]{1,24})$/u;
const give = /^([\p{L}·]{1,15}?)(?:把|将)([\p{L}\p{N}·]{1,24}?)(?:递给|交给|转交给|送给)([\p{L}·]{1,15})$/u;
const direct = /^([\p{L}·]{1,15}?)(?:递给|交给)([\p{L}·]{1,15})\s+([\p{L}\p{N}·]{1,24})$/u;
const move = /^([\p{L}·]{1,15}?)(入场|出场|进场|进门|离场|退场|出门|离开)$/u;
const uncertain =
  /(?:没有|并未|并不|从未|打算|准备|即将|想要|试图|差点|仿佛|假装|可能|不能|别再|并非|不要|如果|似乎|不曾|未曾|并没|正要|即使)/u;
const unnamedActors = new Set(['他', '她', '它', '他们', '她们', '大家', '众人', '有人', '自己']);
const sceneMarkers = new Set(['同一时刻', '同刻', '日', '夜', '内', '外', '连续', '接上场', '次日', '翌日', '第二天', '闪回', '回忆', '梦境', '转场']);
const ambiguous = (name: string) => unnamedActors.has(name) || /[没未不想要将正]$/u.test(name);
const timeOfDay: Record<string, number> = {
  清晨: 1,
  早晨: 2,
  上午: 3,
  中午: 4,
  下午: 5,
  傍晚: 6,
  夜晚: 7,
  深夜: 8,
};

function sceneInfo(scene: string) {
  const parts = scene.split(/[\s·，,|｜/（()）—-]+/).filter(Boolean);
  return {
    place: parts.find((w) => !Object.hasOwn(timeOfDay, w) && !sceneMarkers.has(w)),
    time: parts.find((w) => Object.hasOwn(timeOfDay, w)),
    jump: /(次日|翌日|第二天|闪回|回忆|梦境|转场|年后|年前|天后|此前|过去|后来)/.test(scene),
    connected: /(连续|接上场|同一时刻|同刻)/.test(scene),
  };
}
export function storyContinuity(data: Source) {
  const held = new Map<string, Held>();
  const presence = new Map<string, { present: boolean; source: StoryPoint }>();
  const findings: Finding[] = [];
  let actions = 0,
    matched = 0;
  let previous: StoryPoint | undefined;
  for (const s of data.shots) {
    const spot: StoryPoint = {
      scene: s.scene,
      shot: s.shotNumber,
      line: s.line,
      place: s.sceneDescription,
      detail: s.dialogue ? s.characters[0] + '：' + s.dialogue : s.action,
    };
    if (previous && previous.scene !== spot.scene) {
      const a = sceneInfo(previous.place),
        b = sceneInfo(spot.place);
      if (b.jump || a.jump) held.clear();
      if (!b.connected || a.jump || b.jump) presence.clear();
      if (!a.jump && !b.jump && b.connected) {
        if (a.place && b.place && a.place !== b.place)
          findings.push({
            kind: '地点',
            message: '标为连续，地点从「' + a.place + '」变为「' + b.place + '」。请核对转场。',
            previous,
            current: spot,
          });
        if (a.time && b.time && timeOfDay[a.time] > timeOfDay[b.time])
          findings.push({
            kind: '时间',
            message: '标为连续，时间从' + a.time + '回到' + b.time + '。请核对日期。',
            previous,
            current: spot,
          });
      }
    }
    previous = spot;
    function requirePresent(name: string, point: StoryPoint) {
      if (ambiguous(name)) return;
      const last = presence.get(name);
      if (last && !last.present)
        findings.push({
          kind: '人物',
          message: name + '离场后再次出现，请核对是否漏写入场或画外音。',
          previous: last.source,
          current: point,
        });
      presence.set(name, { present: true, source: point });
    }
    if (s.dialogue) {
      if (s.characters[0] && s.characters[0] !== '旁白') requirePresent(s.characters[0], spot);
      continue;
    }
    for (const raw of s.action.split(/[。！；!?？;，,]/u)) {
      const sentence = raw.trim();
      if (!sentence) continue;
      actions++;
      if (uncertain.test(sentence)) continue;
      const point = { ...spot, detail: sentence };
      const movement = move.exec(sentence);
      if (movement && !ambiguous(movement[1])) {
        const [, name, event] = movement;
        const present = /^(入场|进场|进门|出场)$/.test(event);
        const last = presence.get(name);
        if (last && last.present === present)
          findings.push({
            kind: '人物',
            message: name + (present ? '已在场，请核对重复入场。' : '已离场，请核对重复离场。'),
            previous: last.source,
            current: point,
          });
        presence.set(name, { present, source: point });
        matched++;
        continue;
      }
      const handoff = give.exec(sentence);
      const pass = direct.exec(sentence);
      const single = take.exec(sentence);
      const who = handoff?.[1] || pass?.[1] || single?.[1];
      const prop = handoff?.[2] || pass?.[3] || single?.[2];
      const recipient = handoff?.[3] || pass?.[2];
      if (!who || !prop || ambiguous(who) || (recipient && ambiguous(recipient))) continue;
      const picking = !!single && /^(拿起|捡起|拾起|拿走)/.test(sentence.slice(who.length));
      matched++;
      requirePresent(who, point);
      if (recipient) requirePresent(recipient, point);
      const last = held.get(prop);
      if (last && (picking ? last.name !== null : last.name !== who)) {
        const prior = last.name ? '上一处由' + last.name + '持有' : '上一处已经放下';
        findings.push({
          kind: '道具',
          message: '「' + prop + '」' + prior + '，请核对' + who + '的动作是否缺少交接。',
          previous: last.source,
          current: point,
        });
      }
      held.set(prop, { name: recipient || (picking ? who : null), source: point });
    }
  }
  return { findings, actions, matched };
}

export function sourceRange(text: string, line: number) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.trim().split('\n');
  if (!Number.isInteger(line) || line < 1 || line > lines.length) return;
  let start = normalized.length - normalized.trimStart().length;
  for (let i = 0; i < line - 1; i++) start += lines[i].length + 1;
  return [start, start + lines[line - 1].length] as const;
}
