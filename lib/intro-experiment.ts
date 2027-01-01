export const motions = { hold: '静置', rise: '上移就位', fade: '淡入' } as const;
export type Intro = { title: string; motion: keyof typeof motions };
export type BaseProof = { stamp: string; digest: string; tail: boolean; pending: number };
export const codes = ['A', 'B', 'C'] as const;
export const introSeconds = 2;
