export type PlannedStop = { id: string; location: string; revision: number };
export type StopAssignment = { board: string; stop: string };
export type Itinerary = { stops: PlannedStop[]; assignments: StopAssignment[] };
export type TripCatalog = {
  places: { location: string; revision: number; title: string }[];
  boards: { board: string; shot: number }[];
  snapshot: string;
};
export type TripReview = TripCatalog & Itinerary & { editable: boolean; revision: number };
export const maxStops = 200;
export const cutaway = 'cutaway';
// A visit is an occurrence in a user-defined itinerary, not a place name.
// Two visits to the same station can have different positions in the sequence.
export function routeIssues(trip: Itinerary, catalog: TripCatalog) {
  const issues: string[] = [];
  if (!trip.stops.length) return ['尚未提供行程表，暂不判断站点顺序。'];
  const places = new Map(catalog.places.map((p) => [p.location, p]));
  const order = new Map(trip.stops.map((s, i) => [s.id, i]));
  const mapped = new Map(trip.assignments.map((a) => [a.board, a.stop]));
  const used = new Set<string>();
  const label = (i: number) =>
    '第 ' + (i + 1) + ' 站 ' + (places.get(trip.stops[i].location)?.title ?? '资料缺失');
  let previous: { position: number; shot: number } | undefined;
  for (const b of catalog.boards) {
    const stop = mapped.get(b.board);
    mapped.delete(b.board);
    if (stop === cutaway) continue;
    const index = stop ? order.get(stop) : undefined;
    if (index === undefined) {
      issues.push('镜头 ' + b.shot + ' 尚未指定站点或过场。');
      continue;
    }
    used.add(trip.stops[index].id);
    if (previous && index < previous.position) {
      issues.push(
        '站点倒序 · 镜头 ' +
          previous.shot +
          '（' +
          label(previous.position) +
          '）在镜头 ' +
          b.shot +
          '（' +
          label(index) +
          '）之前。',
      );
    }
    previous = { position: index, shot: b.shot };
  }
  if (mapped.size) issues.push(mapped.size + ' 个镜头已换版或移除，请重新分配后保存。');
  trip.stops.forEach((s, i) => {
    if (places.get(s.location)?.revision !== s.revision)
      issues.push(label(i) + ' 的资料已变更，请重新确认。');
    if (!used.has(s.id)) issues.push('缺少镜头 · ' + label(i));
  });
  return issues;
}
