import { expect, it, vi } from 'vitest';
import { frameBudget, onContextLoss } from '@/lib/stage-frame-budget';

it('lowers precision for sustained cost, not a one-off delay, and waits to recover', () => {
  const sample = frameBudget();
  const batch = (n:number,ms:number) => Array.from({length:n},()=>sample(ms));
  expect(sample(600)).toBe(false);
  expect(batch(11,10)).toEqual(Array(11).fill(false));
  expect(batch(7,33)).toEqual(Array(7).fill(false));
  expect(batch(4,8)).toEqual(Array(4).fill(false));
  expect(sample(32)).toBe(true);
  expect(batch(35,8)).toEqual(Array(35).fill(true));
  expect(sample(15)).toBe(true);
  expect(batch(35,8)).toEqual(Array(35).fill(true));
  expect(sample(13)).toBe(false);
  expect(batch(12,32).at(-1)).toBe(true);
});
it('ignores invalid measurements and isolates viewport budgets', () => {
  const a = frameBudget(), b = frameBudget();
  for (let i=0;i<11;i++) { a(35); expect(b(7)).toBe(false); }
  for (const invalid of [NaN,-1,Infinity]) expect(a(invalid)).toBe(false);
  expect(a(35)).toBe(true);
  expect(b(35)).toBe(false);
});
it('handles loss once, cancels the native default and drops listeners on unmount', () => {
  const canvas = document.createElement('canvas');
  const fallback = vi.fn();
  const lose = () => canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
  const stop = onContextLoss(canvas,fallback);
  expect(lose()).toBe(false);
  expect(lose()).toBe(true);
  expect(fallback).toHaveBeenCalledOnce();
  stop();
  onContextLoss(canvas,fallback)();
  expect(lose()).toBe(true);
  expect(fallback).toHaveBeenCalledOnce();
});
