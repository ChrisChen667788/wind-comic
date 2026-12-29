export const parts = ['appearance', 'costume', 'tone'] as const;
export type Part = (typeof parts)[number];
export type Edition = { revision: number; value: string };
export type Editions = Record<Part, Edition[]>;
export const isPart = (x: unknown): x is Part => typeof x === 'string' && parts.some((key) => key === x);
export class InvalidEditions extends Error {}
export function readEditions(raw: string | null | undefined, appearance: string): Editions {
  const original = (value: string) => [{ revision: 1, value }];
  if (raw == null) return { appearance: original(appearance), costume: original(''), tone: original('') };
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new InvalidEditions();
  }
  for (const key of parts) {
    const entries = data?.[key];
    if (
      !Array.isArray(entries) ||
      entries.length < 1 ||
      entries.length > 20 ||
      entries.some(
        (e, i) =>
          typeof e?.value !== 'string' ||
          !Number.isSafeInteger(e.revision) ||
          e.revision < 1 ||
          (i > 0 && entries[i - 1].revision + 1 !== e.revision),
      )
    )
      throw new InvalidEditions();
  }
  if (data.appearance.at(-1).value !== appearance) throw new InvalidEditions();
  return { appearance: data.appearance, costume: data.costume, tone: data.tone };
}
export function latestEdition(data: Editions, key: Part) {
  const history = data[key];
  return history[history.length - 1];
}
export function reviseEdition(data: Editions, key: Part, value: string) {
  const old = latestEdition(data, key);
  if (value === old.value) return data;
  if (!Number.isSafeInteger(old.revision + 1)) throw new InvalidEditions();
  return { ...data, [key]: [...data[key].slice(-19), { revision: old.revision + 1, value }] };
}
