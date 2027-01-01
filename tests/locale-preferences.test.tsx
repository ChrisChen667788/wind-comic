import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { ToastProvider } from '@/components/ui/toast-provider';
import { useLocale } from '@/hooks/use-locale';
import { LOCALES, LOCALE_LABELS, getTranslations } from '@/lib/i18n';
import { PRICING_TIERS, localizeTier } from '@/lib/pricing';
import Settings from '@/app/settings/page';
import Pricing from '@/app/pricing/page';
import Billing from '@/app/dashboard/billing/page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('status=success&tier=enterprise'),
}));
vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({user: null}) }));

function Consumer() {
  const { locale, t } = useLocale();
  return <output lang={locale}>{t.common.save}</output>;
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = 'zh-CN';
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: null })); });
});

describe('Interface language', () => {
  it('hydrates the static locale and synchronizes the preferred language after mounting', () => {
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('ja-JP');
    localStorage.setItem('qfmj-locale', 'ru');
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Consumer />);
    expect(container.querySelector('output')).toHaveAttribute('lang', 'zh-CN');
    const error = vi.spyOn(console, 'error');
    render(<Consumer />, {container, hydrate: true});
    expect(container.textContent).toBe('Сохранить');
    expect(document.documentElement.lang).toBe('ru');
    expect(error).not.toHaveBeenCalled();
    localStorage.removeItem('qfmj-locale');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'qfmj-locale' })); });
    expect(document.documentElement.lang).toBe('ja');
  });

  it('provides all six languages in Settings and updates other mounted components', () => {
    localStorage.setItem('qfmj-locale', 'en');
    render(<ToastProvider><Settings /><Consumer /></ToastProvider>);
    const select = screen.getByRole('combobox', {name: 'Interface language'});
    expect(within(select).getAllByRole('option')).toHaveLength(6);
    for (const locale of LOCALES) {
      fireEvent.change(select, {target: {value: locale}});
      expect(select).toHaveValue(locale);
      expect(screen.getByRole('status')).toHaveTextContent(getTranslations(locale).common.save);
      expect(localStorage.getItem('qfmj-locale')).toBe(locale);
      expect(document.documentElement.lang).toBe(locale);
    }
  });

  it('keeps language switching functional if storage is unavailable', () => {
    const denied = () => { throw new DOMException('Storage unavailable', 'SecurityError'); };
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(denied);
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(denied);
    const { unmount } = render(<><LocaleSwitcher compact /><Consumer /></>);
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(screen.getByRole('button', {name: LOCALE_LABELS.ko}));
    expect(screen.getByRole('status')).toHaveTextContent('저장');
    unmount();
    render(<Consumer />);
    expect(document.documentElement.lang).toBe('ko');
    expect(screen.getByRole('status')).toHaveTextContent('저장');
  });

  it('supports keyboard dismissal without changing the user selection', () => {
    localStorage.setItem('qfmj-locale', 'ru');
    render(<LocaleSwitcher compact />);
    const button = screen.getByRole('button');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const option = screen.getByRole('button', {name: LOCALE_LABELS.ko});
    fireEvent.keyDown(option, {key: 'Escape'});
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem('qfmj-locale')).toBe('ru');
  });
});

describe('Pricing locale and plan amounts', () => {
  it.each(LOCALES)('shows local names and configured costs for %s', (locale) => {
    localStorage.setItem('qfmj-locale', locale);
    const {container} = render(<Pricing />);
    expect(screen.getByText(getTranslations(locale).pricing.faq[2].a)).toBeInTheDocument();
    for (const definition of PRICING_TIERS) {
      const tier = localizeTier(definition, locale);
      expect(screen.getByRole('heading', {name: tier.name})).toBeInTheDocument();
      expect(tier.limits).toEqual(definition.limits);
      for (const line of tier.features) expect(container.textContent).toContain(line);
      if (tier.price >= 0) expect(container.textContent).toContain(tier.limits.monthlyCostCeilingCny + ' CNY');
    }
    if (locale === 'en' || locale === 'ko' || locale === 'ru') expect(container.textContent).not.toMatch(/[一-龥]/);
  });

  it('reports the server plan instead of trusting a checkout URL and localizes a disabled checkout', async () => {
    localStorage.setItem('qfmj-locale', 'ko');
    const request = vi.fn().mockResolvedValueOnce(Response.json({subscriptionTier: 'creator'}))
      .mockResolvedValueOnce(Response.json({error: 'configuration detail'}, {status: 422}));
    vi.stubGlobal('fetch', request);
    const {container} = render(<ToastProvider><Billing /></ToastProvider>);
    const { billing, pricing } = getTranslations('ko');
    expect(screen.getByRole('status')).toHaveTextContent(billing.upgradedPrefix + billing.upgradedSuffix);
    const badge = await screen.findByText(billing.currentBadge);
    expect(badge.parentElement).toHaveTextContent('크리에이터');
    expect(container).not.toHaveTextContent('企业版');
    fireEvent.click(screen.getByRole('button', {name: billing.upgradeTo + ' 프로'}));
    expect(await screen.findByText(pricing.alertPayment)).toBeInTheDocument();
    expect(container).not.toHaveTextContent('configuration detail');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not label a failed account lookup as the free tier', async () => {
    localStorage.setItem('qfmj-locale', 'en');
    const request = vi.fn().mockResolvedValueOnce(Response.json({}, {status: 503}))
      .mockResolvedValueOnce(Response.json({subscriptionTier: 'pro'}));
    vi.stubGlobal('fetch', request);
    await act(async () => { render(<ToastProvider><Billing /></ToastProvider>); });
    expect(screen.queryByText(getTranslations('en').billing.currentBadge)).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Upgrade to Pro'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: 'Refresh'}));
    const badge = await screen.findByText(getTranslations('en').billing.currentBadge);
    expect(badge.parentElement).toHaveTextContent('Pro');
  });
});
