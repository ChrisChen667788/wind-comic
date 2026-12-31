import { useState } from 'react';

// These looks ship with the gallery, not with the original gold icon set.
const gallery = new Set(['american-comic', 'mihoyo-game', 'wushan-ink', 'haitang-ethereal']);

export function bundledPreview(id: string) {
  return `/${gallery.has(id) ? 'styles' : 'look-icons'}/${id}.jpg`;
}

/** A custom preview can fail independently of the bundled artwork. */
export function CreationStylePreview({ id, label, icon, preferred }: {
  id: string; label: string; icon: string; preferred?: string;
}) {
  const local = bundledPreview(id);
  const [failed, setFailed] = useState<string[]>([]);
  const src = [preferred, local].find(url => url && !failed.includes(url));
  return (
    <div className="absolute inset-0 grid place-items-center text-3xl bg-[var(--cinema-surface-2)]">
      <span aria-hidden>{icon}</span>
      {src && (
        <img key={src} loading="lazy" decoding="async" src={src} alt={label}
          className="absolute inset-0 w-full h-full object-cover"
          onError={() => setFailed(previous => [...previous, src])} />
      )}
    </div>
  );
}
