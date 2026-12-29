/** A position refers to the script's exact cast key, never the order of voices or asset rows. */
export type ScreenPair = { left: string; right: string };
type CastShot = { referenceOrder?: unknown; characters?: unknown; screenPair?: unknown };
export function pairFor(shot?: CastShot): ScreenPair | undefined {
  const names = shot?.characters;
  const pair = shot?.screenPair as Partial<ScreenPair> | undefined;
  if (
    !Array.isArray(names) ||
    names.length !== 2 ||
    names[0] === names[1] ||
    !names.every((n) => typeof n === 'string' && n.length <= 100 && n.trim() && n === n.trim())
  )
    return;
  if (
    typeof pair?.left !== 'string' ||
    typeof pair.right !== 'string' ||
    pair.left === pair.right ||
    !names.includes(pair.left) ||
    !names.includes(pair.right)
  )
    return;
  return { left: pair.left, right: pair.right };
}
// A partial or stale permutation must never remove a performer from the shot.
export function priorityFor(shot?: CastShot): string[] | undefined {
  const cast = shot?.characters,
    order = shot?.referenceOrder;
  if (
    !Array.isArray(cast) ||
    cast.length < 3 ||
    cast.length > 64 ||
    !Array.isArray(order) ||
    order.length !== cast.length ||
    new Set(order).size !== cast.length ||
    new Set(cast).size !== cast.length ||
    !cast.every((n) => typeof n === 'string' && n.trim() === n && !!n && n.length <= 100 && order.includes(n))
  )
    return;
  return [...order];
}
// Sent slots can skip missing images. Address the two actors by name, never by their UI indices.
export function swapReference(order: string[], target: string, replacement: string): string[] | undefined {
  if (target === replacement || !order.includes(target) || !order.includes(replacement)) return;
  return order.map((name) => (name === target ? replacement : name === replacement ? target : name));
}
export function visualCast(shot?: CastShot): string[] {
  const pair = pairFor(shot);
  if (pair) return [pair.left, pair.right];
  const priority = priorityFor(shot);
  if (priority) return priority;
  return Array.isArray(shot?.characters)
    ? shot.characters.filter((n): n is string => typeof n === 'string' && !!n.trim())
    : [];
}
// A previously generated prompt may still contain our old binding after a swap.
export function screenDirection(prompt: string, shot?: CastShot): string {
  const clean = prompt.replace(/\[Screen pair: left=[^\]\r\n]{1,100}, right=[^\]\r\n]{1,100}\] /gu, '');
  const pair = pairFor(shot);
  if (!pair) return clean;
  const safe = (name: string) => name.replace(/[\[\]\r\n]/g, ' ').replace(/--/g, '—');
  return '[Screen pair: left=' + safe(pair.left) + ', right=' + safe(pair.right) + '] ' + clean;
}
