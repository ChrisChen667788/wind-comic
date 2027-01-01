'use client';

/**
 * /dashboard/billing · Sprint C.2 — 订阅管理页
 *
 * 4 卡:Free / Creator / Pro / Enterprise. 当前 tier 高亮.
 * 点"升级到 X" → POST /api/stripe/checkout → 重定向到 Stripe Checkout.
 * Stripe 跳回时带 ?status=success 或 ?status=canceled, 显示回执信息.
 *
 * 不直接做"降级 / 取消" — 那走 Stripe 的 Customer Portal (Stripe 自己的页面).
 * 仅配置 NEXT_PUBLIC_STRIPE_PORTAL_LINK 时显示订阅管理入口。
 */

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CircleNotch as Loader2, Check, Star, ArrowSquareOut as ExternalLink } from '@phosphor-icons/react';
import { useAuth } from '@/components/auth-provider';
import { PRICING_TIERS, localizeTier, getTierById, getTierLabel } from '@/lib/pricing';
import { useToast } from '@/components/ui/toast-provider';
import { useLocale } from '@/hooks/use-locale';
import { LocaleSwitcher } from '@/components/locale-switcher';

export default function BillingPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { t, locale } = useLocale();
  const params = useSearchParams();
  // undefined while loading, null on failure. A failed request cannot identify the plan.
  const [currentTier, setCurrentTier] = useState<string | null>();
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  // 从 /api/auth/me 拿 subscription_tier(/api/auth/me 已经返回, 见下方注释)
  useEffect(() => {
    let active = true;
    setCurrentTier(undefined);
    const fetchPlan = async () => {
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('qfmj-token') : null;
        const res = await fetch('/api/auth/me', {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        const data = res.ok ? await res.json() : null;
        if (active) setCurrentTier(getTierById(data?.subscriptionTier)?.id ?? null);
      } catch {
        if (active) setCurrentTier(null);
      }
    };
    fetchPlan();
    return () => { active = false; };
  }, [user, reload]);

  // Browser return parameters cannot establish payment or subscription status.
  const returnStatus = params.get('status');

  const startCheckout = async (tier: string) => {
    if (tier === 'free' || !currentTier) return;
    setBusy(tier);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('qfmj-token') : null;
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ tier }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast({ title: res.status === 422 ? t.pricing.alertPayment : t.billing.checkoutFailed, type: 'error' });
        return;
      }
      // 跳到 Stripe Checkout 页
      window.location.href = data.url;
    } catch {
      showToast({ title: t.billing.checkoutFailed, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto py-6">
      <div className="mb-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">{t.billing.title}</h1>
          <LocaleSwitcher compact />
        </div>
        <p className="text-sm text-[var(--soft)] mt-1">
          {t.billing.currentTier}
          <span className="text-[#E8C547] font-semibold">
            {currentTier ? getTierLabel(currentTier, locale) : currentTier === null ? t.usagePage.loadFailed : t.common.loading}
          </span>
          {currentTier === null && (
            <button type="button" className="ml-2 underline" onClick={() => setReload(n => n + 1)}>
              {t.usagePage.refreshTitle}
            </button>
          )}
          <span className="text-white/30 mx-2">·</span>
          {t.billing.paymentNote}
        </p>
      </div>

      {(returnStatus === 'success' || returnStatus === 'canceled') && (
        <p role="status" className="mb-4 text-sm text-[var(--muted)]">
          {returnStatus === 'success' ? t.billing.upgradedPrefix + t.billing.upgradedSuffix : t.billing.paymentCanceled}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {PRICING_TIERS.map(definition => {
          const tier = localizeTier(definition, locale);
          const isCurrent = tier.id === currentTier;
          const isFree = tier.id === 'free';
          const isCustom = tier.price === -1;
          return (
            <div
              key={tier.id}
              className={`relative rounded-2xl border p-5 flex flex-col ${
                isCurrent
                  ? 'border-[#E8C547] bg-[#E8C547]/5'
                  : tier.recommended
                    ? 'border-[#E8C547]/40 bg-white/[0.03]'
                    : 'border-white/10 bg-white/[0.02]'
              }`}
            >
              {tier.recommended && !isCurrent && (
                <div className="absolute -top-2.5 right-4 px-2 py-0.5 rounded-full bg-[#E8C547] text-black text-[10px] font-bold flex items-center gap-1">
                  <Star className="w-2.5 h-2.5 fill-current" />
                  {t.billing.recommended}
                </div>
              )}
              {isCurrent && (
                <div className="absolute -top-2.5 left-4 px-2 py-0.5 rounded-full bg-emerald-500 text-emerald-950 text-[10px] font-bold">
                  {t.billing.currentBadge}
                </div>
              )}
              <div className="mb-3">
                {tier.name !== tier.nameEn && <div className="text-xs text-[var(--soft)] uppercase tracking-wider">{tier.nameEn}</div>}
                <div className="text-xl font-bold mt-0.5 [overflow-wrap:anywhere]" style={{ color: tier.color }}>
                  {tier.name}
                </div>
              </div>
              <div className="mb-4">
                {isCustom ? (
                  <div className="text-2xl font-bold">{t.billing.contactUs}</div>
                ) : (
                  <>
                    <span className="text-3xl font-bold tabular-nums">CNY {tier.price}</span>
                    <span className="text-sm text-[var(--soft)] ml-1">{t.billing.perMonth}</span>
                  </>
                )}
              </div>
              <ul className="text-xs text-white/70 space-y-1.5 mb-5 flex-1">
                {tier.features.map((f, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <Check className="w-3 h-3 text-emerald-400 mt-0.5 flex-shrink-0" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <button
                onClick={() => startCheckout(tier.id)}
                disabled={isCurrent || isFree || !currentTier || busy !== null}
                className={`w-full px-3 py-2 rounded-lg text-sm font-semibold transition disabled:cursor-not-allowed ${
                  isCurrent
                    ? 'bg-emerald-500/20 text-emerald-300 cursor-default'
                    : isFree
                      ? 'bg-white/5 text-white/40 cursor-not-allowed'
                      : 'bg-[#E8C547] hover:bg-[#E8C547]/90 text-black'
                }`}
              >
                {isCurrent ? (
                  <>✓ {t.billing.alreadyThis}</>
                ) : isFree ? (
                  <>{t.billing.freeNoPurchase}</>
                ) : busy === tier.id ? (
                  <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                ) : isCustom ? (
                  <>{t.billing.businessTalk}</>
                ) : (
                  <>{t.billing.upgradeTo} {tier.name}</>
                )}
              </button>
            </div>
          );
        })}
      </div>

      <p className="mt-5 text-sm text-[var(--soft)]">{t.pricing.footnote}</p>

      <div className="mt-8 p-4 bg-white/5 border border-white/10 rounded-xl">
        <h2 className="text-sm font-semibold mb-2">{t.billing.title}</h2>
        <p className="text-xs text-[var(--soft)] leading-relaxed">
          {t.billing.portalNote}
        </p>
        {process.env.NEXT_PUBLIC_STRIPE_PORTAL_LINK && (
          <a
            href={process.env.NEXT_PUBLIC_STRIPE_PORTAL_LINK}
            target="_blank"
            rel="noopener"
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs"
          >
            <ExternalLink className="w-3 h-3" />
            {t.billing.openPortal}
          </a>
        )}
      </div>
    </div>
  );
}
