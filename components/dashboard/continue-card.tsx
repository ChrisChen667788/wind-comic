'use client';

import { useWorkbenchLocale, useWorkbenchText } from '@/hooks/use-workbench-text';
import { dashboardLabels, dashboardStatus } from '@/lib/dashboard-labels';

/**
 * ContinueCard (v10.5.4) — dashboard「继续创作」卡(留存面)。
 * 取项目列表 → pickContinueProject 挑最该继续的一部 → 按状态给下一步建议。
 * 空项目态整卡不渲染(验收条款);加载失败静默(留存增强非关键路径)。
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api-client';
import { pickContinueProject, suggestNextStep, type ProjectLike } from '@/lib/next-step';
import { projectStatusMeta } from '@/lib/project-status';
import { useRecentShots, RecentShots } from './recent-shots';
import { ArrowRight, FilmSlate } from '@phosphor-icons/react';

export function ContinueCard() {
  const uiText = useWorkbenchText();
  const locale = useWorkbenchLocale();
  const label = dashboardLabels(locale);
  const recent=useRecentShots();
  const [project, setProject] = useState<(ProjectLike & { covers?: string[] }) | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const d = await api.projects();
        if (alive && Array.isArray(d)) {
          setProject(pickContinueProject(d as ProjectLike[]) as typeof project);
        }
      } catch { /* 留存增强非关键路径,失败静默 */ }
    })();
    return () => { alive = false; };
  }, []);

  if (recent.length) return <RecentShots items={recent} />;
  if (!project) return null; // 空项目态不显示
  const step = suggestNextStep(project);
  const cover = project.covers?.[0];

  return (
    <Link
      href={`/projects/${encodeURIComponent(project.id)}`}
      className="group mb-4 flex items-center gap-4 rounded-[18px] border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 hover:border-[#E8C547]/45 transition-colors animate-fade-up"
      data-testid="continue-card"
    >
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" loading="lazy" decoding="async" className="w-16 h-10 rounded-lg object-cover shrink-0 border border-white/10" />
      ) : (
        <span className="w-16 h-10 rounded-lg grid place-items-center bg-[#E8C547]/10 shrink-0">
          <FilmSlate className="w-4 h-4 text-[#E8C547]" weight="duotone" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-mono tracking-[0.22em] uppercase text-[#E8C547]/75 mb-0.5">
          {uiText("继续创作 ·")} {dashboardStatus(projectStatusMeta(project.status), label)}
        </span>
        <span className="block text-sm font-semibold text-white truncate">{project.title || project.id}</span>
        <span className="block text-xs text-[var(--muted)] truncate">{label(step.hint)}</span>
      </span>
      <span className="max-w-[47%] inline-flex items-center justify-end text-right gap-1.5 text-xs font-semibold text-[#E8C547]">
        {label(step.label)}
        <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}
