// Internal translation history and render state must stay behind their project routes.
export const LOCALIZED_FILM_TYPE = 'localized_film';
export const LANGUAGE_EDITIONS_TYPE = 'language-editions';
export const ADDRESS_TERMS_TYPE = 'address-terms';
export const privateAssetTypes = [LOCALIZED_FILM_TYPE, LANGUAGE_EDITIONS_TYPE, ADDRESS_TERMS_TYPE] as const;
export const generalAssetFilter = `LOWER(TRIM(type)) NOT IN (${privateAssetTypes.map(() => '?').join(',')})`;

export function isGeneralAssetType(type: unknown): type is string {
  if (typeof type !== 'string') return false;
  const normalized = type.trim().toLowerCase();
  return normalized !== '' && !privateAssetTypes.some((reserved) => reserved === normalized);
}
