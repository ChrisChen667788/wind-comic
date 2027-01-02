// Both the operator's offline review and the server loader use this parser.
// Only recognized values reach the report, never the supplied manifest or its filename.
export const pluginKinds = ['image', 'video', 'tts', 'lipsync'] as const;
export type PluginKind = (typeof pluginKinds)[number];
export const manifestLimit = 8192;
const io = {
  image: { required: ['prompt'], optional: ['references'], output: 'imageUrl', unit: 'image' },
  video: {
    required: ['prompt'],
    optional: ['firstFrame', 'lastFrame', 'subjects'],
    output: 'videoUrl',
    unit: 'second',
  },
  tts: { required: ['text', 'voice'], optional: ['emotion'], output: 'audioUrl', unit: '1000chars' },
  lipsync: { required: ['image', 'audio'], optional: ['video'], output: 'videoUrl', unit: 'second' },
};
const permissions = ['network', 'providerCredential', 'sendMedia', 'localCompute'] as const;
const coverage = ['contract', 'offline', 'integration', 'paid'] as const;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
function options(v: unknown, allowed: readonly string[]): v is string[] {
  return (
    Array.isArray(v) &&
    v.length <= allowed.length &&
    new Set(v).size === v.length &&
    v.every((s) => typeof s === 'string' && allowed.includes(s))
  );
}
export function inspectPlugin(text: string, kind: PluginKind) {
  if (
    !Object.hasOwn(io, kind) ||
    text.length > manifestLimit ||
    new TextEncoder().encode(text).length > manifestLimit
  )
    return { ok: false, reason: 'size' } as const;
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'json' } as const;
  }
  if (
    !record(m) ||
    m.version !== 1 ||
    m.kind !== kind ||
    Object.keys(m).sort().join(',') !== 'id,inputs,kind,output,permissions,price,tests,version' ||
    typeof m.id !== 'string' ||
    !/^[a-z][a-z0-9_-]{0,63}$/.test(m.id)
  )
    return { ok: false, reason: 'schema' } as const;
  const contract = io[kind],
    { inputs, output, price, tests } = m;
  if (
    !options(inputs, [...contract.required, ...contract.optional]) ||
    !contract.required.every((v) => inputs.includes(v)) ||
    output !== contract.output
  )
    return { ok: false, reason: 'io' } as const;
  if (!options(m.permissions, permissions) || !m.permissions.length)
    return { ok: false, reason: 'permissions' } as const;
  const network = m.permissions.includes('network');
  if (
    (!network && !m.permissions.includes('localCompute')) ||
    (!network && (m.permissions.includes('providerCredential') || m.permissions.includes('sendMedia'))) ||
    (network &&
      inputs.some((v) =>
        ['image', 'audio', 'video', 'references', 'firstFrame', 'lastFrame', 'subjects'].includes(v),
      ) &&
      !m.permissions.includes('sendMedia'))
  )
    return { ok: false, reason: 'permissions' } as const;
  if (
    !record(price) ||
    Object.keys(price).length !== 3 ||
    price.unit !== contract.unit ||
    typeof price.currency !== 'string' ||
    !['USD', 'CNY'].includes(price.currency) ||
    typeof price.amount !== 'number' ||
    !Number.isFinite(price.amount) ||
    price.amount < 0 ||
    price.amount > 1000000
  )
    return { ok: false, reason: 'price' } as const;
  if (!options(tests, coverage) || !tests.includes('contract'))
    return { ok: false, reason: 'tests' } as const;
  return {
    ok: true,
    kind,
    id: m.id,
    inputs,
    output: contract.output,
    permissions: m.permissions,
    price: { amount: price.amount, currency: price.currency, unit: contract.unit },
    tests,
  } as const;
}
export type PluginReport = ReturnType<typeof inspectPlugin>;
export function providerShape(kind: PluginKind, p: unknown, report?: PluginReport) {
  try {
    if (
      !record(p) ||
      typeof p.id !== 'string' ||
      !p.id.trim() ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      !Number.isFinite(p.priority) ||
      typeof p.available !== 'function' ||
      typeof p.generate !== 'function'
    )
      return false;
    if (report && (!report.ok || report.kind !== kind || report.id !== p.id)) return false;
    const flags = (...keys: string[]) => keys.every((key) => typeof p[key] === 'boolean');
    const positive = (v: unknown) => typeof v === 'number' && v > 0 && Number.isFinite(v);
    const matches = (input: string, flag: unknown) =>
      !report || (report.ok && report.inputs.includes(input) === flag);
    switch (kind) {
      case 'image': {
        const min = p.minRefImages ?? 0,
          max = p.maxRefImages;
        return (
          flags('supportsRefs') &&
          typeof min === 'number' &&
          typeof max === 'number' &&
          Number.isSafeInteger(min) &&
          Number.isSafeInteger(max) &&
          min >= 0 &&
          max >= min &&
          (p.supportsRefs === false ? max === 0 : max > 0) &&
          matches('references', p.supportsRefs)
        );
      }
      case 'video':
        return (
          flags(
            'supportsImage2Video',
            'supportsText2Video',
            'supportsLastFrame',
            'supportsSubjectReference',
          ) &&
          positive(p.maxDurationSec) &&
          !!(p.supportsImage2Video || p.supportsText2Video || p.supportsSubjectReference) &&
          matches('firstFrame', p.supportsImage2Video) &&
          matches('lastFrame', p.supportsLastFrame) &&
          matches('subjects', p.supportsSubjectReference)
        );
      case 'tts':
        return (
          flags('supportsEmotion', 'supportsCloning', 'supportsStreaming') &&
          positive(p.maxTextLen) &&
          Array.isArray(p.supportedLanguages) &&
          p.supportedLanguages.every((v) => typeof v === 'string' && v.length > 0) &&
          matches('emotion', p.supportsEmotion)
        );
      case 'lipsync':
        return flags('supportsVideoDriver') && matches('video', p.supportsVideoDriver);
      default:
        return false;
    }
  } catch {
    return false;
  }
}
export function readyForChain(kind: PluginKind, p: { available: () => boolean }) {
  try {
    if (!providerShape(kind, p)) return false;
    const result: unknown = p.available();
    if (result instanceof Promise) void result.catch(() => {});
    return result === true;
  } catch {
    return false;
  }
}
