// Local trial policy. Never send library IDs, images or names to the provider.
export const trialLimit = 3;
export const maxFrameBytes = 6 * 1024 * 1024;
export type CastMember = { id: string; name: string };
export type RoleBinding = CastMember & { elementId: string; action: string };
export type RolePlan = { mode: 'elements' | 'frame'; scene: string; roles: RoleBinding[] };
export type ElementContent = { type: 'element'; id: string; element_id: string };

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

function words(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[@\u0000]/.test(value);
}

const warnings = {
  scene: ['请填写镜头描述，不要手写 @ 引用。', 'Describe the shot without typing @ references.'],
  mode: ['请选择已注册主体或仅首帧，不能混入其他参考。', 'Select registered elements or only the first frame. Other references are unsupported.'],
  count: ['本次试拍支持 1 至 3 个已注册主体。', 'This trial supports one to three registered elements.'],
  role: ['请为每个角色选择本人角色库中的条目。', 'Choose a character from your library for each role.'],
  element: ['请填写已注册主体 ID，不能填图片网址。', 'Enter a registered element ID instead of a URL.'],
  action: ['请为每个角色写明位置和动作，不要手写 @ 引用。', 'Describe each position and action without typing @ references.'],
  duplicate: ['同一角色或主体不能重复使用。', 'Select a different character and element for each role.'],
} as const;

export function validatePlan(value: unknown, zh: boolean): string {
  const warn = (key: keyof typeof warnings) => warnings[key][zh ? 0 : 1];
  if (!fields(value, ['mode', 'scene', 'roles']) || !Array.isArray(value.roles)) return warn('mode');
  if (!words(value.scene, 2000)) return warn('scene');
  if (value.mode === 'frame') return value.roles.length === 0 ? '' : warn('mode');
  if (value.mode !== 'elements') return warn('mode');
  if (!value.roles.length || value.roles.length > trialLimit) return warn('count');
  const actors = new Set<string>(), elements = new Set<string>();
  for (const role of value.roles) {
    if (!fields(role, ['id', 'name', 'action', 'elementId'])) return warn('mode');
    if (typeof role.id !== 'string' || !role.id || role.id.length > 128 ||
        typeof role.name !== 'string' || !role.name.trim() || role.name.length > 256) return warn('role');
    if (typeof role.elementId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(role.elementId)) return warn('element');
    if (!words(role.action, 300)) return warn('action');
    if (actors.has(role.id) || elements.has(role.elementId)) return warn('duplicate');
    actors.add(role.id);
    elements.add(role.elementId);
  }
  return '';
}

export function trialInputs(plan: RolePlan) {
  const issue = validatePlan(plan, true);
  if (issue) throw new Error(issue);
  const elements: ElementContent[] = plan.roles.map(({ elementId }, i) => ({
    type: 'element', id: 'actor_' + (i + 1), element_id: elementId,
  }));
  const prompt = [plan.scene.trim(), ...elements.map((e, i) =>
    '@' + e.id + ' — preserve this character’s appearance. ' + plan.roles[i].action.trim(),
  )].join('\n');
  return { prompt, elements };
}
