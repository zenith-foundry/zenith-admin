import { definePermissions } from '../core/permissions';

export const BILLING_PERMISSIONS = definePermissions({
  'billing:plan:list': {
    label: '查看计费套餐',
    menu: 'SystemBillingPlans',
    riskLevel: 'low',
    selfRequestable: false,
  },
  'billing:plan:create': {
    label: '创建计费套餐',
    menu: 'SystemBillingPlans',
    riskLevel: 'high',
  },
  'billing:plan:update': {
    label: '编辑计费套餐',
    menu: 'SystemBillingPlans',
    riskLevel: 'high',
  },
  'billing:plan:publish': {
    label: '发布套餐版本',
    menu: 'SystemBillingPlans',
    riskLevel: 'high',
  },
  'billing:plan:delete': {
    label: '删除计费套餐',
    menu: 'SystemBillingPlans',
    riskLevel: 'high',
  },
  'billing:subscription:list': {
    label: '查看租户订阅',
    menu: 'SystemBillingSubscriptions',
    riskLevel: 'low',
  },
  'billing:subscription:manage': {
    label: '管理租户订阅',
    menu: 'SystemBillingSubscriptions',
    riskLevel: 'critical',
  },
  'billing:invoice:list': {
    label: '查看计费账单',
    menu: 'SystemBillingInvoices',
    riskLevel: 'low',
  },
  'billing:invoice:manage': {
    label: '管理计费账单',
    menu: 'SystemBillingInvoices',
    riskLevel: 'critical',
  },
  'billing:self:view': {
    label: '查看租户订阅与账单',
    menu: ['BillingOverview', 'BillingPlans', 'BillingInvoices'],
    riskLevel: 'low',
  },
  'billing:self:manage': {
    label: '管理租户订阅与账单',
    menu: ['BillingOverview', 'BillingPlans', 'BillingInvoices'],
    riskLevel: 'high',
  },
});
