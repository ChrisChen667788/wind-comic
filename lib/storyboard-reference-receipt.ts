import { createHmac, randomBytes } from 'node:crypto';
import { SINGLE_SHOT_SUBJECT_LIMIT, subjectsForShot, type Cast } from './character-refs';
import { toEngineRef, toEngineRefs, type RefSet } from './engine-refs';
import { collectValidRefs, isInlineImage } from './image-router';
import { countUsableRefs, hasInlineRefs } from './image-providers/refs';
import { mergeSketchIntoRefs } from './storyboard-sketch';

export interface StoryboardReceipt {
  mode: 'demo' | 'plugin' | 'fallback' | 'legacy';
  revision: string;
  textFallback: boolean;
  glyph?: import('./storyboard-text-purpose').FrameChoice;
  orderedEdits?: ('h3' | 'gemini')[];
  unique: number;
  inline: number;
  remote: number;
  characters: number;
  style: number;
  upload: number;
  missing: number;
  missingCast: number;
  overLimit: number;
  layout: 'off' | 'missing' | 'separate';
  layoutDropped: number;
}

// Both calls use the same route. A development restart invalidates outstanding reviews.
const localKey = randomBytes(32);

// The browser sees counts and an opaque revision, never the provider IDs or prepared images.
export async function inspectStoryboardRefs(
  input: RefSet,
  options: {
    projectId: string;
    shotNumber: number;
    weight?: number;
    cast?: Cast;
    names?: string[];
    uploaded?: string;
    style?: string;
    sketchLock?: boolean;
    sketch?: string;
  },
) {
  const { refs, lost } = await toEngineRefs(input, { fresh: true });
  const unique = collectValidRefs({ ...refs, allowInline: true });
  const subjects = options.cast ? subjectsForShot(options.names, options.cast, Infinity) : [];
  const characters = new Set(
    [input.cref, ...subjects.slice(0, SINGLE_SHOT_SUBJECT_LIMIT).map((p) => p.imageUrl)].filter(
      (u): u is string => !!u && !lost.includes(u),
    ),
  );
  const inline = unique.filter(isInlineImage).length;
  const layout = options.sketchLock ? await toEngineRef(options.sketch, true) : null;
  const merged = layout
    ? collectValidRefs({
        ...refs,
        referenceImages: mergeSketchIntoRefs(layout, refs.referenceImages),
        allowInline: true,
      })
    : [];
  let primary: string[] = [];
  let textOnly: string[] = [];
  let mode: StoryboardReceipt['mode'] = 'legacy';
  if (process.env.MOCK_ENGINES === '1') mode = 'demo';
  else {
    await import('./image-providers/builtins');
    const { selectProviders, selectTextFallbacks, autoDiscoverProviders } =
      await import('./image-providers/registry');
    if (process.env.IMAGE_PROVIDERS_DIR) await autoDiscoverProviders(process.env.IMAGE_PROVIDERS_DIR);
    const { imagePluginMode } = await import('./plugin-chain-router');
    if ((await imagePluginMode({ prompt: '', ...refs })) === 'primary') {
      const selection = {
        refCount: countUsableRefs(refs),
        inlineRefs: hasInlineRefs(refs),
        refsRequired: !!refs.cref,
      };
      const chain = selectProviders(selection, refs);
      primary = chain.map((p) => p.id);
      textOnly = selectTextFallbacks(selection, chain).map((p) => p.id);
      mode = chain.length ? 'plugin' : 'fallback';
    }
  }
  // Same-sized replacements must also invalidate the receipt. Stream each value instead of
  // copying every inline image into one large JSON string. Remote URLs remain unrequested.
  const revision = createHmac('sha256', process.env.JWT_SECRET || localKey);
  revision.update(
    JSON.stringify([
      'wind:storyboard:v1',
      options.projectId,
      options.shotNumber,
      options.weight,
      options.names,
      primary,
      textOnly,
    ]),
  );
  for (const value of [refs.cref, refs.sref, layout, ...(refs.referenceImages || [])]) {
    const part = value || '';
    revision.update(String(Buffer.byteLength(part)) + ':').update(part);
  }
  const receipt: StoryboardReceipt = {
    revision: revision.digest('base64url'),
    textFallback: textOnly.length > 0,
    ...(unique.length > 1 && mode !== 'demo' ? {
      orderedEdits: primary.flatMap<'h3' | 'gemini'>(id =>
        id === 'minimax-h3-edit' ? ['h3'] : id === 'gemini-image' ? ['gemini'] : []),
    } : {}),
    mode,
    unique: unique.length,
    inline,
    remote: unique.length - inline,
    characters: characters.size,
    style: Number(!!options.style && !lost.includes(options.style)),
    upload: Number(!!options.uploaded && !lost.includes(options.uploaded)),
    missing: lost.length,
    missingCast: options.cast
      ? Math.max(0, new Set(options.names).size - Math.max(subjects.length, Number(!!input.cref)))
      : 0,
    overLimit: Math.max(0, subjects.length - SINGLE_SHOT_SUBJECT_LIMIT),
    layout: options.sketchLock ? (layout ? 'separate' : 'missing') : 'off',
    layoutDropped: layout ? unique.filter((url) => !merged.includes(url)).length : 0,
  };
  return { receipt, refs, layout: layout || undefined };
}
