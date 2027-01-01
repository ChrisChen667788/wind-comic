import type { Locale } from './i18n';

export interface PricingTier {
  id: 'free' | 'creator' | 'pro' | 'enterprise';
  name: string;
  nameEn: string;
  price: number;        // Monthly price in CNY, 0 for free
  priceUnit: string;
  features: string[];
  limits: {
    projectsPerMonth: number;   // -1 means unlimited
    characterLibrary: number;   // -1 means unlimited
    videoResolution: string;
    watermark: boolean;
    apiAccess: boolean;
    priorityQueue: boolean;
    /** Legacy plan flag returned by /api/usage. It cannot determine rights to generated media. */
    commercialLicense: boolean;
    // v12.223 用量护栏:各档**月度真实生成成本上限(¥)**。-1=不设上限(企业定制)。
    // 病根(🔴-6):Pro ¥298/月原本无用量上限,单个 4K 重度用户月成本可超订阅价数倍。
    // 上限按「订阅价留毛利」定:超额触发降级/提示充值(见 lib/usage-quota)。
    monthlyCostCeilingCny: number;
  };
  recommended?: boolean;
  color: string;
}

type TierDefinition = Omit<PricingTier, 'features' | 'name' | 'priceUnit'>;

const tiers: TierDefinition[] = [
  {
    id: 'free',
    nameEn: 'Free',
    price: 0,
    color: '#6B7280',
    limits: {
      projectsPerMonth: 3,
      characterLibrary: 5,
      videoResolution: '720p',
      watermark: true,
      apiAccess: false,
      priorityQueue: false,
      commercialLicense: false,
      monthlyCostCeilingCny: 5,     // 免费档:轻量试用,约 5 元算力
    },
  },
  {
    id: 'creator',
    nameEn: 'Creator',
    price: 98,
    color: '#4A7EBB',
    limits: {
      projectsPerMonth: -1,
      characterLibrary: 50,
      videoResolution: '1080p',
      watermark: false,
      apiAccess: false,
      priorityQueue: false,
      commercialLicense: false,
      monthlyCostCeilingCny: 60,    // 创作版 ¥98/月:留毛利上限 ¥60
    },
  },
  {
    id: 'pro',
    nameEn: 'Pro',
    price: 298,
    color: '#E8C547',
    recommended: true,
    limits: {
      projectsPerMonth: -1,
      characterLibrary: -1,
      videoResolution: '4K',
      watermark: false,
      apiAccess: true,
      priorityQueue: true,
      commercialLicense: true,
      monthlyCostCeilingCny: 200,   // 专业版 ¥298/月:留毛利上限 ¥200(堵 4K 重度亏损)
    },
  },
  {
    id: 'enterprise',
    nameEn: 'Enterprise',
    price: -1,    // -1 means custom / contact us
    color: '#A78BFA',
    limits: {
      projectsPerMonth: -1,
      characterLibrary: -1,
      videoResolution: '4K+',
      watermark: false,
      apiAccess: true,
      priorityQueue: true,
      commercialLicense: true,
      monthlyCostCeilingCny: -1,    // 企业定制:不设固定上限(私有化/合约计费)
    },
  },
];

type TierLabels = {
  names: Record<PricingTier['id'], string>;
  priceUnit: string;
  projects: string;
  characters: string;
  resolution: string;
  budget: string;
  byAgreement: string;
  deployment: string;
  support: string;
  watermark: string;
  apiAccess: string;
  priorityQueue: string;
};

const tierLabels: Record<Locale, TierLabels> = {
  'zh-CN': {
    names: { free: '免费版', creator: '创作版', pro: '专业版', enterprise: '企业版' },
    priceUnit: '元/月', projects: '每月项目数', characters: '角色库名额', resolution: '导出分辨率',
    budget: '月度生成成本上限', byAgreement: '用量按协议约定', deployment: '可协商部署方式', support: '可协商运维支持',
    watermark: '含平台水印', apiAccess: 'API 访问', priorityQueue: '优先队列',
  },
  'zh-TW': {
    names: { free: '免費版', creator: '創作版', pro: '專業版', enterprise: '企業版' },
    priceUnit: '元/月', projects: '每月專案數', characters: '角色庫名額', resolution: '匯出解析度',
    budget: '每月生成成本上限', byAgreement: '用量依合約約定', deployment: '可討論部署方式', support: '可討論維運支援',
    watermark: '含平台浮水印', apiAccess: 'API 存取', priorityQueue: '優先佇列',
  },
  en: {
    names: { free: 'Free', creator: 'Creator', pro: 'Pro', enterprise: 'Enterprise' },
    priceUnit: 'CNY/month', projects: 'Projects per month', characters: 'Character slots', resolution: 'Export resolution',
    budget: 'Monthly generation cost limit', byAgreement: 'Usage limits by agreement', deployment: 'Discuss deployment options', support: 'Discuss operational support',
    watermark: 'Platform watermark', apiAccess: 'API access', priorityQueue: 'Priority queue',
  },
  ja: {
    names: { free: '無料', creator: 'クリエイター', pro: 'プロ', enterprise: '法人' },
    priceUnit: '人民元/月', projects: '月間プロジェクト数', characters: 'キャラクター登録枠', resolution: '書き出し解像度',
    budget: '月間生成コスト上限', byAgreement: '利用枠は個別契約', deployment: '導入方法を相談可能', support: '運用サポートを相談可能',
    watermark: 'プラットフォームの透かし付き', apiAccess: 'API 利用', priorityQueue: '優先キュー',
  },
  ko: {
    names: { free: '무료', creator: '크리에이터', pro: '프로', enterprise: '기업' },
    priceUnit: '위안/월', projects: '월간 프로젝트 수', characters: '캐릭터 등록 수', resolution: '내보내기 해상도',
    budget: '월간 생성 비용 한도', byAgreement: '계약에 따른 사용 한도', deployment: '배포 방식 협의 가능', support: '운영 지원 협의 가능',
    watermark: '플랫폼 워터마크 포함', apiAccess: 'API 이용', priorityQueue: '우선 대기열',
  },
  ru: {
    names: { free: 'Бесплатный', creator: 'Авторский', pro: 'Профессиональный', enterprise: 'Корпоративный' },
    priceUnit: 'CNY/мес.', projects: 'Проектов в месяц', characters: 'Мест для персонажей', resolution: 'Разрешение экспорта',
    budget: 'Лимит расходов на генерацию в месяц', byAgreement: 'Лимиты по договору', deployment: 'Обсуждение вариантов размещения', support: 'Согласование поддержки',
    watermark: 'Водяной знак платформы', apiAccess: 'Доступ к API', priorityQueue: 'Приоритетная очередь',
  },
};

/** Both pricing surfaces use the same numeric limits. Never translate amounts or infer media rights. */
export function localizeTier(tier: TierDefinition, locale: Locale): PricingTier {
  const labels = tierLabels[locale];
  const limits = tier.limits;
  const features = tier.id === 'enterprise'
    ? [labels.byAgreement, labels.deployment, labels.support]
    : [
        ...(limits.projectsPerMonth < 0 ? [] : [`${labels.projects} · ${limits.projectsPerMonth}`]),
        ...(limits.characterLibrary < 0 ? [] : [`${labels.characters} · ${limits.characterLibrary}`]),
        `${labels.resolution} · ${limits.videoResolution}`,
        `${labels.budget} · ${limits.monthlyCostCeilingCny} CNY`,
        ...(limits.watermark ? [labels.watermark] : []),
        ...(limits.apiAccess ? [labels.apiAccess] : []),
        ...(limits.priorityQueue ? [labels.priorityQueue] : []),
      ];
  return { ...tier, name: labels.names[tier.id], priceUnit: labels.priceUnit, features };
}

export const PRICING_TIERS: PricingTier[] = tiers.map(tier => localizeTier(tier, 'zh-CN'));

export function getTierById(id: string): PricingTier | undefined {
  return PRICING_TIERS.find((t) => t.id === id);
}

export function getTierLabel(id: string, locale: Locale = 'zh-CN'): string {
  return tierLabels[locale].names[getTierById(id)?.id ?? 'free'];
}
