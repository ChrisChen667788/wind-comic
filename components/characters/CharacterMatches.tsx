'use client';
import type { CharacterMatch } from '@/lib/character-matches';
export function CharacterMatches({
  matches,
  show,
}: {
  matches: CharacterMatch[];
  show: (id: string) => void;
}) {
  if (!matches.length) return null;
  return (
    <section className="rounded-xl border border-amber-300/30 bg-amber-200/5 p-3" aria-label="相近角色">
      <h4 className="text-sm font-medium text-amber-100">已有相近角色</h4>
      <p className="mb-2 mt-1 text-xs leading-5 text-gray-300">
        请核对是否为同一个人。同名也能分别保存，现有角色不会被改写。
      </p>
      <ul className="space-y-2">
        {matches.map((match) => (
          <li
            key={JSON.stringify([match.source, match.id, match.name])}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-black/20 p-2 text-xs"
          >
            <div className="min-w-0">
              <p className="break-all text-sm">{match.name}</p>
              <p className="text-gray-400">
                {match.source === 'locked' ? '已锁定角色' : '角色库'} · {match.reasons.join('、')}
              </p>
            </div>
            {match.source === 'library' ? (
              <button
                type="button"
                className="rounded-md bg-amber-200 px-2 py-1.5 text-zinc-950"
                onClick={() => show(match.id)}
              >
                查看已有角色
              </button>
            ) : (
              <a
                className="text-amber-200 underline"
                target="_blank"
                rel="noopener noreferrer"
                href={'/projects/' + encodeURIComponent(match.id)}
              >
                在项目中核对
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
