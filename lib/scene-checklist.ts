import type { Breakdown } from './script-intent';
type Source = Extract<Breakdown, { ok: true }>;
export interface ScenePlan {
  scene: number;
  location: string;
  line: number;
  first: number;
  count: number;
  roles: string[];
  narrations: number;
  actions: number;
  voices: number;
  stamp: string;
}
export interface SceneReview {
  extras: string;
  empty: boolean;
  materials: string;
  question: string;
  approved: boolean;
}
export const freshReview: SceneReview = {
  extras: '',
  empty: false,
  materials: '',
  question: '',
  approved: false,
};

// Keep repeated locations separate. A revision changes only the decisions tied to the changed source.
export function planScenes(draft: Source): ScenePlan[] {
  const scenes = new Map<number, Source['shots']>();
  for (const shot of draft.shots) {
    const group = scenes.get(shot.scene) ?? [];
    group.push(shot);
    scenes.set(shot.scene, group);
  }
  return [...scenes.values()].map((group) => {
    const start = group[0];
    const spoken = group.filter((shot) => !!shot.dialogue);
    const speakers = spoken.flatMap((shot) => shot.characters);
    return {
      scene: start.scene,
      location: start.sceneDescription,
      line: start.line,
      first: start.shotNumber,
      count: group.length,
      roles: [...new Set(speakers.filter((x) => x && x !== '旁白'))],
      narrations: speakers.filter((x) => x === '旁白').length,
      actions: group.length - spoken.length,
      voices: spoken.length,
      stamp: JSON.stringify(
        group.map((x) => [
          x.scene,
          x.line,
          x.shotNumber,
          x.sceneDescription,
          x.characters,
          x.action,
          x.dialogue,
          x.place.page,
        ]),
      ),
    };
  });
}
export function sceneStatus(scene: ScenePlan, review: SceneReview) {
  const roles = [
    ...new Set([
      ...scene.roles,
      ...review.extras
        .split(/[、,，\n]/u)
        .map((s) => s.trim())
        .filter(Boolean),
    ]),
  ];
  const roleMissing = !roles.length && !review.empty;
  const open = !!review.question.trim();
  return { roles, roleMissing, open, approved: review.approved && !roleMissing && !open };
}
export type Reviews = Map<number, { stamp: string; review: SceneReview }>;
export function readScene(scene: ScenePlan, reviews: Reviews) {
  const snapshot = reviews.get(scene.scene);
  return snapshot?.stamp === scene.stamp ? snapshot.review : freshReview;
}
// The count sheet is deliberately free of source text, people, locations, paths and comments.
export function countSheet(scenes: ScenePlan[], reviews: Reviews) {
  return scenes.map((scene) => {
    const review = readScene(scene, reviews);
    const status = sceneStatus(scene, review);
    return {
      scene: scene.scene,
      firstShot: scene.first,
      shots: scene.count,
      roles: status.roles.length,
      voiceLines: scene.voices,
      narrationLines: scene.narrations,
      actionShots: scene.actions,
      hasMaterialNotes: !!review.materials.trim(),
      missingRole: status.roleMissing,
      openQuestion: status.open,
      approved: status.approved,
    };
  });
}
