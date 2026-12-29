import type { RetentionPolicyDefinition } from './types';

export const BILLING_POLICIES: readonly RetentionPolicyDefinition[] = [
  {
    key: 'billing_usage_events',
    title: '计费用量事件',
    module: '计费中心',
    tableName: 'billing_usage_events',
    timeColumn: 'occurred_at',
    defaultDays: 365,
    description: '租户计费用量明细事件（append-only），用于账期用量核对与超量计费追溯；历史账期归档后可回收。',
  },
];
