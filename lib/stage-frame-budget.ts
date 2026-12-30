/**
 * Count work inside rendered frames only. Demand-mode pauses between frames
 * are not evidence of a slow device. Require sustained improvement to recover.
 */
export function frameBudget() {
  let reduced = false;
  let samples = 0;
  let slow = 0;
  let fast = 0;
  return (ms:number) => {
    if (!Number.isFinite(ms) || ms < 0) return reduced;
    if (reduced) {
      fast = ms < 14 ? fast + 1 : 0;
      if (fast >= 36) {
        reduced = false;
        fast = 0;
      }
    } else {
      if (ms >= 32) slow++;
      if (++samples === 12) {
        reduced = slow >= 8;
        samples = slow = 0;
      }
    }
    return reduced;
  };
}

export function onContextLoss(canvas: HTMLCanvasElement, fallback: () => void) {
  const lost = (e: Event) => {
    e.preventDefault();
    fallback();
  };
  canvas.addEventListener('webglcontextlost', lost, {once:true});
  return () => canvas.removeEventListener('webglcontextlost', lost);
}
