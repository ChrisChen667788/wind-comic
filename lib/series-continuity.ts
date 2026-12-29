export type ReferenceShot = {
  number: number;
  people: string[];
  location: string;
  lookSources: { name: string; asset: string }[];
};
export type EpisodeReferences = {
  project: string;
  number: number;
  day?: number;
  reviewed: boolean;
  stale: boolean;
  position: number;
  people: string[];
  scenes: string[];
  pictures: string[];
  shots: ReferenceShot[];
  unreadable: boolean;
};
export type ReferenceAlert = {
  project: string;
  number: number;
  shot?: number;
  category: '人物' | '场景' | '造型' | '时间' | '剧本' | '前情';
  message: string;
};

export function checkEpisodeOrder(rows: EpisodeReferences[]) {
  const notes: ReferenceAlert[] = [];
  const people = new Set<string>(),
    places = new Set<string>();
  const pictures = new Set(rows.flatMap((r) => r.pictures));
  let latest: EpisodeReferences | undefined;
  let changed = false;
  rows.forEach((row, index) => {
    function add(category: ReferenceAlert['category'], message: string, shot?: number) {
      notes.push({ category, project: row.project, number: row.number, shot, message });
    }
    if (row.position !== index) changed = true;
    if (row.unreadable) add('剧本', '主稿格式或镜号异常，请核对原稿。');
    else if (!row.shots.length) add('剧本', '尚无主稿镜头，人物和场景暂时无法核对。');
    if (row.stale || (row.reviewed && changed)) add('前情', '前序集或本集位置变化，请重新核对手选提要。');
    if (row.day !== undefined) {
      if (latest?.day !== undefined && row.day < latest.day)
        add('时间', '整集剧情日从第 ' + latest.day + ' 天回到第 ' + row.day + ' 天，请确认是否为倒叙。');
      latest = row;
    }
    for (const name of row.people) people.add(name);
    for (const name of row.scenes) places.add(name);
    for (const s of row.shots) {
      for (const name of new Set(s.people))
        if (!people.has(name)) add('人物', name + ' 在本集及之前没有同名角色素材或锁定图。', s.number);
      if (s.location && !places.has(s.location))
        add('场景', s.location + ' 在本集及之前没有同名场景素材。', s.number);
      for (const l of s.lookSources)
        if (!pictures.has(l.asset)) add('造型', l.name + ' 的日历引用已失效，请重新指定定妆图。', s.number);
    }
  });
  return notes;
}
