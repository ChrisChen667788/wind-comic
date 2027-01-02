'use client';
import { useEffect, useRef, useState } from 'react';

type Props = { src: string; alt: string; className: string; draggable?: boolean };

// One observer for all grids. Never put an offscreen URL in markup where
// the preload scanner could fetch it before React has hydrated.
let observer: IntersectionObserver | undefined;
const waiting = new Map<Element, () => void>();
const nearby = new Set<Element>();
let timer: ReturnType<typeof setTimeout> | undefined;

// Smooth jumps can cross hundreds of cards. Load the final region after
// scrolling settles. Explicit keyboard focus bypasses this wait.
function settle() {
  clearTimeout(timer);
  if (nearby.size)
    timer = setTimeout(() => {
      for (const node of nearby) waiting.get(node)?.();
      nearby.clear();
    }, 100);
}
function watch(node: Element, reveal: () => void) {
  if (!observer) {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && waiting.has(entry.target)) nearby.add(entry.target);
          else nearby.delete(entry.target);
        }
        settle();
      },
      { rootMargin: '160px' },
    );
    document.addEventListener('scroll', settle, { capture: true, passive: true });
  }
  waiting.set(node, reveal);
  observer.observe(node);
  return () => {
    waiting.delete(node);
    nearby.delete(node);
    observer?.unobserve(node);
    if (!waiting.size) {
      clearTimeout(timer);
      document.removeEventListener('scroll', settle, true);
      observer?.disconnect();
      observer = undefined;
    }
  };
}

export function ShotThumbnail(props: Props) {
  // Rerenders can replace the source while the card is far outside the viewport.
  return <Thumbnail key={props.src} {...props} />;
}

function Thumbnail({ src, alt, className, draggable }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const [mode, setMode] = useState<'waiting' | 'visible' | 'native'>('waiting');
  useEffect(() => {
    const node = ref.current;
    if (!node || mode !== 'waiting' || !src) return;
    if (typeof IntersectionObserver !== 'function') {
      setMode('native');
      return;
    }
    const control = node.closest('button,a[href],[tabindex]');
    const reveal = () => setMode('visible');
    if (control?.matches(':focus-within')) {
      reveal();
      return;
    }
    const stop = watch(node, reveal);
    control?.addEventListener('focusin', reveal);
    return () => {
      control?.removeEventListener('focusin', reveal);
      stop();
    };
  }, [mode, src]);
  if (mode === 'waiting' || !src)
    return (
      <span
        ref={ref}
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        aria-hidden={!alt || undefined}
        className={'block ' + className}
        data-waiting-thumbnail=""
      />
    );
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      draggable={draggable}
      decoding="async"
      loading={mode === 'native' ? 'lazy' : 'eager'}
    />
  );
}
