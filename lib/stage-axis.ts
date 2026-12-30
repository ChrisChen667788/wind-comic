import type { StageActor, StageScene } from './stage-blocking';
import { axisDistance } from './stage-reverse';

// Actor IDs are local to one shot. A single, unambiguous name match is required in both shots.
function names(actors: StageActor[]) {
  const found = new Map<string, StageActor | null>();
  for (const actor of actors) {
    const name = actor.name?.trim();
    if (name) found.set(name, found.has(name) ? null : actor);
  }
  return found;
}

export function sharedCast(previous: StageScene, current: StageScene) {
  const old = names(previous.actors);
  return [...names(current.actors)].flatMap(([name, actor]) => {
    const before = old.get(name);
    return before && actor ? [{name, before, actor}] : [];
  });
}

export function compareAxis(previous: StageScene, current: StageScene, first: string, second: string) {
  const common = sharedCast(previous, current);
  const a = common.find(c => c.name === first);
  const b = common.find(c => c.name === second);
  if (!a || !b || first === second) return null;
  const then = axisDistance(a.before, b.before, previous.camera);
  const now = axisDistance(a.actor, b.actor, current.camera);
  if (then === null || now === null) return null;
  // Five centimetres near the line is ambiguous. Avoid flashing warnings on sub-grid changes.
  const onLine = Math.abs(then) < 0.05 || Math.abs(now) < 0.05;
  return { a, b, then, now, onLine, crossed: !onLine && then * now < 0 };
}
