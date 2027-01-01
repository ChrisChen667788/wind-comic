'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { LocaleSwitcher } from '@/components/locale-switcher';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth-provider';
// v8.3 P1: lucide → Phosphor (ultra-thin Light weight, Taste Skill 推荐, 摆脱 AI 默认观感)
import {
  List, X, SquaresFour, Kanban, Sparkle, BookOpen, User,
  SignOut, CaretLeft, CaretRight, Package, PenNib, MagicWand, FilmReel, CreditCard, Scroll, Palette, UsersThree, Pulse, Lightning, ChartLineUp, Stack, Queue, FilmSlate,
  Storefront, FlowArrow, Brain, UserCircle, MusicNotes, GridFour, ChatText,
} from '@phosphor-icons/react';
import { useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';

const navItems = [
  { href: '/dashboard', label: '创作总览', icon: SquaresFour },
  { href: '/dashboard/projects', label: '我的项目', icon: Kanban },
  { href: '/dashboard/create', label: '创作工坊', icon: Sparkle },
  // v7.6: 15s 短视频极速分镜台 (对标 CineSpark) — 三幕结构化分镜 + 运镜词库
  { href: '/dashboard/short-video', label: '极速分镜台', icon: Lightning },
  // v6.2.1: 长篇小说/剧本 → 自动分集 + 叙事模式 → 逐集送入创作
  { href: '/dashboard/story-intake', label: '长篇拆解', icon: Scroll },
  // 阶段二十六: 系列剧 — 跨集一致 + 一键批量出片
  { href: '/dashboard/series', label: '我的系列', icon: FilmSlate },
  // v2.11: 独立剧本润色工具 — 不走完整 Agent 管线, 纯文本润色
  { href: '/dashboard/polish', label: '剧本润色', icon: MagicWand },
  // v2.12 Sprint C.1: 单图变视频(I2V)独立工具
  { href: '/dashboard/u2v', label: '单图变视频', icon: FilmReel },
  // v12.250: 三个新创作模式的前端入口(骨架)—— MV 卡点规划 / 漫转视频分格 / 对话式编辑
  { href: '/dashboard/mv', label: 'MV 卡点', icon: MusicNotes },
  { href: '/dashboard/comic', label: '漫转视频', icon: GridFour },
  { href: '/dashboard/edit-chat', label: '对话式编辑', icon: ChatText },
  // v8.3 P5: 角色库并入「素材库」(角色子类), 不再独立模块; 素材库统一管理角色/场景/视频/音乐/字幕/模板
  { href: '/dashboard/assets', label: '素材库', icon: Package },
  { href: '/dashboard/characters', label: '角色库', icon: UserCircle },
  { href: '/cameo-market', label: 'IP 市场', icon: Storefront },
  { href: '/workflow-studio', label: '工作流', icon: FlowArrow },
  { href: '/dashboard/master-prompt', label: 'MasterPrompt', icon: Brain },
  // v6.3: 风格模板画廊
  { href: '/dashboard/styles', label: '风格画廊', icon: Palette },
  { href: '/dashboard/cases', label: '灵感库', icon: BookOpen },
  // v9.6.8 (阶段十六 T2): 模板市场 — 把出片好的项目沉淀成可复用模板, 一键起片
  { href: '/dashboard/templates', label: '模板市场', icon: Stack },
  { href: '/dashboard/profile', label: '账户', icon: User },
  // v6.5: 团队工作区 — 主账号按成员分配积分额度
  { href: '/dashboard/team', label: '团队', icon: UsersThree },
  // v6.7: API 健康仪表盘 — 一眼看各网关欠费/掉线
  { href: '/dashboard/health', label: 'API 健康', icon: Pulse },
  // v9.3.2: 用量与成本可观测 — 引擎花费 / 每日趋势 / 预算环 / 配额告警
  { href: '/dashboard/usage', label: '用量成本', icon: ChartLineUp },
  // v10.4.2: 流水线任务队列 — 进度/死信可见,失败任务一键重投(续跑不重复计费)
  { href: '/dashboard/jobs', label: '任务队列', icon: Queue },
  // v2.12 Sprint C.2: Stripe 4 档订阅管理
  { href: '/dashboard/billing', label: '订阅 / 计费', icon: CreditCard },
] as const;

// Match Tailwind's lg breakpoint. Keep just one navigation tree mounted,
// so resizing a modal to desktop also releases the focus trap and scroll lock.
const wideNavigation = '(min-width: 64rem)';
function subscribeToWidth(notify: () => void) {
  const query = window.matchMedia(wideNavigation);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

export function Sidebar() {
  const wide = useSyncExternalStore(subscribeToWidth,
    () => window.matchMedia(wideNavigation).matches, () => true);
  return wide ? <SidebarContent /> : <MobileNavigation />;
}

function MobileNavigation() {
  const [open, setOpen] = useState(false);
  const uiText = useWorkbenchText();
  const expand = uiText('展开侧边栏');
  const collapse = uiText('收起侧边栏');
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="absolute left-4 top-3 z-30 grid size-11 place-items-center rounded-lg border border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface)]"
        aria-label={expand}>
        <List size={21} aria-hidden />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/60" />
        <Dialog.Content className="fixed inset-y-0 left-0 z-[81] w-72 max-w-[calc(100vw-3rem)] overflow-y-auto overscroll-contain bg-[var(--background)] shadow-xl"
          aria-describedby={undefined}>
          <Dialog.Title className="sr-only">{expand}</Dialog.Title>
          <Dialog.Close className="absolute top-2 right-2 z-10 grid size-11 place-items-center rounded-lg text-[var(--text)] hover:bg-[var(--surface)]"
            aria-label={collapse}>
            <X size={18} aria-hidden />
          </Dialog.Close>
          <SidebarContent close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SidebarContent({ close }: { close?: () => void }) {
  const uiText = useWorkbenchText();
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);

  const handleLogout = () => {
    logout();
    router.push('/');
  };

  return (
    <aside
      className={`relative lg:z-20 flex flex-col min-h-screen shrink-0 border-r border-[var(--border)] transition-all duration-300 ${
        close ? 'w-full' : collapsed ? 'w-[64px]' : 'w-[220px]'
      }`}
      style={{ background: 'rgba(10,10,11,0.95)', backdropFilter: 'blur(48px) saturate(1.2)' }}
    >
      {/* Brand — 金色墨水笔 icon (整块包 Link, 折叠时仍可点 icon 回首页) */}
      <Link
        href="/"
        onClick={close}
        title={uiText("返回首页")}
        className={`flex items-center gap-3 pt-5 pb-3 transition-opacity hover:opacity-80 ${collapsed ? 'justify-center px-3' : 'px-5'}`}
      >
        <div className="w-7 h-7 rounded-md grid place-items-center shrink-0 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-[#E8C547] to-[#D4A830]" />
          <PenNib size={14} weight="duotone" className="text-[#0C0C0C] relative z-10" />
        </div>
        {!collapsed && (
          <span className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-bold tracking-tight text-[var(--text)]">{uiText("青枫漫剧")}</span>
            <span className="text-[10px] text-[var(--soft)] font-medium tracking-[0.15em] uppercase">Studio</span>
          </span>
        )}
      </Link>

      {/* Collapse toggle */}
      {!close && <button
        onClick={() => setCollapsed(!collapsed)}
        aria-label={collapsed ? uiText("展开侧边栏") : uiText("收起侧边栏")}
        title={collapsed ? uiText("展开侧边栏") : uiText("收起侧边栏")}
        className="absolute -right-3.5 top-[56px] size-7 rounded-full bg-[var(--background-elevated)] border border-[var(--border)] grid place-items-center text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--border-hover)] transition-all z-10"
      >
        {collapsed ? <CaretRight size={10} weight="bold" /> : <CaretLeft size={10} weight="bold" />}
      </button>}

      <div className="flex justify-center mb-2"><LocaleSwitcher compact={collapsed} /></div>

      {/* Thin divider */}
      <div className="mx-4 h-px bg-[var(--border)] mb-1" />

      {/* Navigation */}
      <nav className="flex flex-col gap-1 px-2.5 py-3 flex-1">
        {navItems.map((item) => {
          const isActive = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href));
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={close}
              aria-current={isActive ? 'page' : undefined}
              className={`sidebar-nav-item ${isActive ? 'active' : ''} ${collapsed ? 'justify-center px-0' : ''}`}
              title={collapsed ? uiText(item.label) : undefined}
            >
              <Icon size={17} weight={isActive ? 'duotone' : 'light'} className={`shrink-0 transition-colors ${isActive ? 'text-[#E8C547]' : ''}`} />
              {!collapsed && <span>{uiText(item.label)}</span>}
            </Link>
          );
        })}
      </nav>

      {/* User section */}
      <div className={`px-2.5 pb-3 ${collapsed ? 'flex flex-col items-center gap-2' : 'flex flex-col gap-2'}`}>
        {user && !collapsed && (
          <div className="flex gap-2.5 items-center p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
            <img loading="lazy" decoding="async" src={user.avatarUrl} alt={user.name} className="w-8 h-8 rounded-full object-cover ring-1 ring-[var(--border)]" />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[12px] truncate text-[var(--text)]">{user.name}</div>
              <div className="text-[10px] text-[var(--soft)] truncate">{user.email}</div>
            </div>
          </div>
        )}
        {user && collapsed && (
          <div className="p-1" title={user.name}>
            <img loading="lazy" decoding="async" src={user.avatarUrl} alt={user.name} className="w-7 h-7 rounded-full object-cover ring-1 ring-[var(--border)]" />
          </div>
        )}
        <button
          onClick={handleLogout}
          className={`flex items-center gap-2 text-[12px] text-[var(--soft)] hover:text-[var(--muted)] transition-colors rounded-md hover:bg-[var(--surface)] ${
            collapsed ? 'p-2 justify-center' : 'px-3 py-1.5'
          }`}
          title={collapsed ? uiText("退出") : undefined}
        >
          <SignOut size={14} weight="light" />
          {!collapsed && <span>{uiText("退出")}</span>}
        </button>
      </div>
    </aside>
  );
}
