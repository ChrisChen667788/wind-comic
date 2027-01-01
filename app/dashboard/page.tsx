'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api-client';
import { GlassCard } from '@/components/ui/glass-card';
import { BezelCard } from '@/components/ui/bezel-card';
// v8.3 P1: lucide → Phosphor (ultra-thin Light, weight per usage)
import { Sparkle, Kanban, Lightning, BookOpen, ArrowRight, Clock, FilmReel, TrendUp } from '@phosphor-icons/react';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { useLocale } from '@/hooks/use-locale';
import { formatMetric, metricSubLabel, emptyStateLabel, type MetricState } from '@/lib/metric-display';
import { ContinueCard } from '@/components/dashboard/continue-card';
import { dashboardLabels, dashboardTimeAgo } from '@/lib/dashboard-labels';
import { timeAgoZh } from '@/lib/relative-time';

export default function DashboardPage() {
  const uiText = useWorkbenchText();
  const { t, locale } = useLocale();
  const dash = dashboardLabels(locale);
  const [metrics, setMetrics] = useState({ projects: 0, generations: 0, cases: 0, uptime: 0 });
  const [generations, setGenerations] = useState<any[]>([]);
  /**
   * v12.432:统计卡以前初值全 0 + `.catch(() => {})`,接口一挂就稳稳显示
   * 「0 个项目 / 0 次生成 / 0 个案例」,旁边「系统在线」的绿点照常闪 ——
   * 和「这个账号真的什么都没有」在界面上一模一样。用户会以为数据丢了。
   * 所以三态分开:没读完是「—」,读挂了是「—」+ 明说没读到,读到 0 才写 0。
   */
  const [metricsState, setMetricsState] = useState<MetricState>('loading');
  // 「最近动态」同病同治 —— 只修数字不修列表,同一页里就会出现
  // 「统计说没读到」和「动态说你还没创作过」并排的荒唐场面。
  const [generationsState, setGenerationsState] = useState<MetricState>('loading');

  useEffect(() => {
    api.metrics()
      .then((d: any) => { setMetrics(d); setMetricsState('ok'); })
      .catch(() => setMetricsState('failed'));
    api.generations()
      .then((d: any) => { setGenerations(d.slice(0, 4)); setGenerationsState('ok'); })
      .catch(() => setGenerationsState('failed'));
  }, []);

  const stat = (v: number) => formatMetric(metricsState, v);
  const statSub = (label: string) => dash(metricSubLabel(metricsState, label));

  /**
   * v12.301:最近动态改为**该用户的真实生成记录**。
   * generations 接口本身按 user_id 过滤,所以这里不会串用户。
   * 状态色沿用原来的三色语义:成功=绿、进行中=黄、失败=红。
   */
  const activity = generations.map((g: any, i: number) => {
    const st = String(g?.status || '');
    const ok = st === 'completed' || st === 'success';
    const failed = st === 'failed' || st === 'error';
    const label = String(g?.style || g?.prompt || dash('生成任务')).slice(0, 18);
    return {
      key: String(g?.id ?? i),
      text: `${label} · ${dash(failed ? '生成失败' : ok ? '生成完成' : '进行中')}`,
      time: locale === 'zh-CN' ? timeAgoZh(g?.createdAt) : dashboardTimeAgo(locale, g?.createdAt),
      dot: failed ? 'bg-red-400' : ok ? 'bg-emerald-400' : 'bg-[#E8C547]',
    };
  });

  return (
    <div className="max-w-7xl mx-auto">
      {/* Hero Header */}
      <div className="mb-7 animate-fade-up">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              {/* v12.432:这个绿点以前是写死的 —— 接口全挂时它照样闪着「系统在线」,
                  旁边三张卡还写着 0。**一个永远说在线的在线指示灯,不是指示灯,是装饰。**
                  现在跟统计接口同一个状态:读到了才绿,挂了就说挂了。 */}
              <div className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                metricsState === 'failed' ? 'bg-amber-400' : metricsState === 'loading' ? 'bg-white/40' : 'bg-emerald-400'
              }`} />
              <span className={`text-xs font-medium tracking-wide ${
                metricsState === 'failed' ? 'text-amber-400' : metricsState === 'loading' ? 'text-white/50' : 'text-emerald-400'
              }`}>
                {metricsState === 'failed' ? uiText("接口没响应") : metricsState === 'loading' ? uiText("连接中…") : t.dashboard.systemOnline}
              </span>
            </div>
            <h1 className="text-[2rem] font-extrabold text-white mb-1.5 tracking-tight leading-none">{uiText("创作总览")}</h1>
            <p className="text-sm text-[var(--muted)]">{t.dashboard.subtitle}</p>
          </div>
          {/* v5.0: 语言切换 */}
          <LocaleSwitcher />
        </div>
      </div>

      {/* v10.5.4 留存面:继续创作卡 — 最近项目 + 下一步建议;空项目态不渲染 */}
      <ContinueCard />

      {/* v8.3 P4: Asymmetric Bento — 12 列, 打破"三等宽卡片"的 AI 标志布局.
          create hero 占 7×2 主导左上, 统计卡在右栏不等高堆叠, 内容/活动 7/5 收尾. */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 auto-rows-min stagger">

        {/* ① Create hero — 主导卡, 跨 2 行 */}
        <Link
          href="/dashboard/create"
          className="group relative overflow-hidden rounded-[20px] p-7 flex flex-col justify-between min-h-[244px] lg:col-span-7 lg:row-span-2
                     border border-[#E8C547]/20 hover:border-[#E8C547]/45 transition-colors duration-300"
        >
          {/* 暖金径向光晕 + 噪点叠层背景 */}
          <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(120%_140%_at_15%_0%,rgba(232,197,71,0.16),transparent_55%),radial-gradient(120%_120%_at_100%_100%,rgba(74,126,187,0.10),transparent_50%)]" />
          <div aria-hidden className="absolute -right-10 -top-10 w-56 h-56 rounded-full bg-[#E8C547]/10 blur-3xl group-hover:bg-[#E8C547]/16 transition-colors duration-500" />
          <div className="flex items-center gap-3.5">
            <div className="w-14 h-14 rounded-[16px] bg-gradient-to-br from-[#E8C547] to-[#D4A830] grid place-items-center shadow-[0_8px_24px_-6px_rgba(232,197,71,0.5)] shrink-0">
              <Sparkle size={26} weight="duotone" className="text-[#0A0A0B]" />
            </div>
            <span className="text-[10px] font-mono tracking-[0.25em] uppercase text-[#E8C547]/70">{uiText("创作工坊")} · {dash('一个创意 → 一部成片')}</span>
          </div>
          <div>
            <h2 className="text-2xl lg:text-[1.75rem] font-extrabold text-white tracking-tight leading-tight mb-2 text-balance">{t.dashboard.quickStartTitle}</h2>
            <p className="text-sm text-[var(--muted)] max-w-md leading-relaxed mb-5">{t.dashboard.quickStartSubtitle}</p>
            {/* nested CTA 岛屿 */}
            <span className="cta cta--gold !text-[13px]">
              {t.dashboard.quickStartTitle}
              <span className="cta__island"><ArrowRight size={16} weight="bold" /></span>
            </span>
          </div>
        </Link>

        {/* ② 主统计 — projects, 占右栏第 1 行 */}
        <div className="lg:col-span-5 rounded-[20px] border border-[#E8C547]/14 bg-gradient-to-br from-[#E8C547]/12 to-transparent p-5 flex flex-col justify-between min-h-[114px]
                        hover:-translate-y-0.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-[var(--muted)] font-medium">{t.dashboard.statProjects}</span>
            <div className="w-9 h-9 rounded-xl bg-[#E8C547]/15 text-[#E8C547] grid place-items-center"><Kanban size={16} weight="duotone" /></div>
          </div>
          <div className="flex items-baseline gap-2">
            <strong className="text-[2.25rem] font-extrabold text-white tabular-nums leading-none">{stat(metrics.projects)}</strong>
            <small className="text-[var(--soft)] text-xs">{statSub(t.dashboard.statProjectsSub)}</small>
          </div>
        </div>

        {/* ③ 次级统计 2-up — generations + cases, 占右栏第 2 行 */}
        <div className="lg:col-span-5 grid grid-cols-2 gap-4">
          <div className="rounded-[20px] border border-pink-500/12 bg-gradient-to-br from-pink-500/12 to-transparent p-5 flex flex-col justify-between
                          hover:-translate-y-0.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]">
            <div className="w-9 h-9 rounded-xl bg-pink-500/15 text-pink-400 grid place-items-center mb-3"><Lightning size={16} weight="duotone" /></div>
            <strong className="text-[1.75rem] font-extrabold text-white tabular-nums leading-none">{stat(metrics.generations)}</strong>
            <small className="text-[var(--soft)] text-[11px] mt-1">{statSub(t.dashboard.statGenerations)}</small>
          </div>
          <div className="rounded-[20px] border border-cyan-500/12 bg-gradient-to-br from-cyan-500/14 to-transparent p-5 flex flex-col justify-between
                          hover:-translate-y-0.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-400 grid place-items-center mb-3"><BookOpen size={16} weight="duotone" /></div>
            <strong className="text-[1.75rem] font-extrabold text-white tabular-nums leading-none">{stat(metrics.cases)}</strong>
            <small className="text-[var(--soft)] text-[11px] mt-1">{statSub(t.dashboard.statCases)}</small>
          </div>
        </div>

        {/* ④ Recent Generations — col-span-7, 真 Double-Bezel */}
        <div className="lg:col-span-7">
          <BezelCard>
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <FilmReel size={16} weight="duotone" className="text-[#E8C547]" />
                <h3 className="font-semibold text-white">{t.dashboard.recentCreations}</h3>
              </div>
              <Link href="/dashboard/projects" className="text-xs text-[var(--muted)] hover:text-white transition-colors flex items-center gap-1">
                {t.common.viewAll} <ArrowRight size={12} weight="light" />
              </Link>
            </div>
            <div className="space-y-3 stagger">
              {generations.length > 0 ? generations.map((item) => (
                <div key={item.id} className="flex gap-3 items-center bg-[var(--surface)] hover:bg-[var(--surface-strong)] rounded-xl p-3 transition-all group cursor-pointer">
                  <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-black/20">
                    {item.resultUrls?.[0] ? (
                      <img loading="lazy" decoding="async" src={item.resultUrls[0]} alt={item.prompt} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                    ) : (
                      <div className="w-full h-full grid place-items-center text-[var(--soft)]"><FilmReel size={20} weight="light" /></div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="font-medium text-sm text-white truncate">{item.style || item.prompt?.slice(0, 20)}</h4>
                    <p className="text-xs text-[var(--muted)] mt-0.5 line-clamp-1">{item.prompt}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-medium ${
                        item.status === 'completed' ? 'badge-completed' : item.status === 'active' ? 'badge-active' : 'badge-draft'
                      }`}>{item.status === 'completed' ? t.dashboard.statusCompleted : item.status === 'active' ? t.dashboard.statusCreating : t.dashboard.statusDraft}</span>
                    </div>
                  </div>
                </div>
              )) : (
                <div className="text-center py-10 text-[var(--soft)]">
                  <Sparkle size={32} weight="light" className="mx-auto mb-2 opacity-30" />
                  <p className="text-sm">{dash(emptyStateLabel(generationsState, t.dashboard.noRecords))}</p>
                  {generationsState === 'ok' && <Link href="/dashboard/create" className="text-xs text-[#E8C547] hover:text-[#D4A830] mt-1 inline-block">{t.dashboard.startFirst}</Link>}
                </div>
              )}
            </div>
          </BezelCard>
        </div>

        {/* ⑤ Activity & Status — col-span-5 收尾右栏 */}
        <div className="lg:col-span-5 space-y-4">
          <GlassCard>
            <div className="flex items-center gap-2 mb-4">
              <TrendUp size={16} weight="duotone" className="text-emerald-400" />
              <h3 className="font-semibold text-white text-sm">{t.dashboard.systemStatus}</h3>
            </div>
            <div className="space-y-3">
              {[
                { label: 'AI 引擎', status: 'Claude 4 Opus + Veo 3.1', color: 'emerald' },
                { label: '图像生成', status: 'Midjourney v6.1 / Minimax', color: 'rose' },
                { label: '视频生成', status: 'Google Veo 3.1', color: 'pink' },
              ].map((s) => (
                <div key={s.label} className="flex items-center justify-between py-2 border-b border-[var(--border)] last:border-0">
                  <span className="text-xs text-[var(--muted)]">{dash(s.label)}</span>
                  <div className="flex items-center gap-1.5">
                    <div className={`w-1.5 h-1.5 rounded-full bg-${s.color}-400`} />
                    <span className="text-xs text-white font-medium">{s.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard>
            <div className="flex items-center gap-2 mb-4">
              <Clock size={16} weight="duotone" className="text-amber-400" />
              <h3 className="font-semibold text-white text-sm">{t.dashboard.recentActivity}</h3>
            </div>
            <div className="space-y-2">
              {/*
                v12.301:此前这里是**三条写死的假事件**(「剧本智能拆解完成 5 分钟前」等)——
                所有用户、包括刚注册还没跑过任何任务的新用户,看到的都是同一份,
                严重破坏产品可信度。现改为读该用户真实的生成记录(generations 按 user_id 过滤)。
                没有记录时给诚实空态,而不是编三条。
              */}
              {activity.length > 0 ? activity.map((a) => (
                <div key={a.key} className="flex items-start gap-3 py-2">
                  <div className={`w-2 h-2 rounded-full ${a.dot} mt-1.5 shrink-0`} />
                  <div className="flex-1">
                    <span className="text-[13px] text-white">{a.text}</span>
                    <div className="text-[11px] text-[var(--soft)] mt-0.5">{a.time}</div>
                  </div>
                </div>
              )) : (
                <div className={`py-4 text-center text-[12px] ${generationsState === 'failed' ? 'text-amber-400/80' : 'text-[var(--soft)]'}`}>
                  {dash(emptyStateLabel(generationsState, '还没有动态 —— 创建第一个项目后,这里会显示你的真实进度'))}
                </div>
              )}
            </div>
          </GlassCard>
        </div>
      </div>
    </div>
  );
}
