import type { BillingInterval, BillingPlanVisibility } from '../billing/constants';
import { LICENSE_FEATURES } from '../licensing/constants';

export interface SeedBillingPrice {
  interval: BillingInterval;
  amount: number;
  includedSeats: number;
  seatUnitAmount: number;
}

export interface SeedBillingPlan {
  id: number;
  code: string;
  name: string;
  description: string;
  tier: number;
  visibility: BillingPlanVisibility;
  trialDays: number;
  features: readonly string[];
  quotas: {
    maxUsers?: number | null;
    storageBytes?: number | null;
    aiTokensMonthly?: number | null;
    apiRequestsMonthly?: number | null;
  };
  prices: readonly SeedBillingPrice[];
}

export const SEED_BILLING_PLANS: SeedBillingPlan[] = [
  {
    id: 1,
    code: 'starter',
    name: '基础版',
    description: '适合小团队的起步套餐：工作流、知识中心与会话中心',
    tier: 1,
    visibility: 'public',
    trialDays: 14,
    features: ['workflow', 'wiki', 'chat'],
    quotas: {
      maxUsers: 20,
      storageBytes: 1 * 1024 * 1024 * 1024,
      aiTokensMonthly: 0,
      apiRequestsMonthly: 10_000,
    },
    prices: [
      { interval: 'month', amount: 9900, includedSeats: 20, seatUnitAmount: 5000 },
      { interval: 'year', amount: 99000, includedSeats: 20, seatUnitAmount: 50000 },
    ],
  },
  {
    id: 2,
    code: 'professional',
    name: '专业版',
    description: '面向成长型团队：含数据分析、报表、CMS、AI 与支付能力',
    tier: 2,
    visibility: 'public',
    trialDays: 14,
    features: ['workflow', 'wiki', 'chat', 'analytics', 'report', 'cms', 'ai', 'payment', 'member', 'ops'],
    quotas: {
      maxUsers: 100,
      storageBytes: 20 * 1024 * 1024 * 1024,
      aiTokensMonthly: 1_000_000,
      apiRequestsMonthly: 200_000,
    },
    prices: [
      { interval: 'month', amount: 29900, includedSeats: 100, seatUnitAmount: 3000 },
      { interval: 'year', amount: 299000, includedSeats: 100, seatUnitAmount: 30000 },
    ],
  },
  {
    id: 3,
    code: 'enterprise',
    name: '企业版',
    description: '全功能企业套餐，包含全部可授权模块与更高配额',
    tier: 3,
    visibility: 'public',
    trialDays: 30,
    features: LICENSE_FEATURES,
    quotas: {
      maxUsers: 1000,
      storageBytes: 500 * 1024 * 1024 * 1024,
      aiTokensMonthly: 10_000_000,
      apiRequestsMonthly: 5_000_000,
    },
    prices: [
      { interval: 'month', amount: 99900, includedSeats: 500, seatUnitAmount: 2000 },
      { interval: 'year', amount: 999000, includedSeats: 500, seatUnitAmount: 20000 },
    ],
  },
];

/** 演示租户初始订阅：套餐编码 + 周期 */
export const SEED_TENANT_SUBSCRIPTIONS: ReadonlyArray<{
  tenantId: number;
  planCode: string;
  interval: BillingInterval;
}> = [
  { tenantId: 1, planCode: 'professional', interval: 'month' },
  { tenantId: 2, planCode: 'starter', interval: 'month' },
];
