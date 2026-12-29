/** A position refers to the script's exact cast key, never the order of voices or asset rows. */
export type ScreenPair = { left: string; right: string };
type CastShot = { characters?: unknown; screenPair?: unknown };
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
export function visualCast(shot?: CastShot): string[] {
  const pair = pairFor(shot);
  if (pair) return [pair.left, pair.right];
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
