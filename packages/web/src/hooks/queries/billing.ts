import { keepPreviousData, type QueryClient } from '@tanstack/react-query';
import type { QueryOf } from '@zenith/shared/core';
import {
  billingInvoiceContract,
  billingPlanContract,
  billingPublicContract,
  billingSelfContract,
  billingSubscriptionContract,
} from '@zenith/shared/billing';
import { contractKey, useApiMutation, useApiQuery } from '@/lib/contract-query';
import { invalidateCurrentUserAccess } from './menus';

// ─── 平台端：套餐 ────────────────────────────────────────────────────────────

export const billingPlanKeys = {
  lists: contractKey(billingPlanContract.list),
  list: (params: BillingPlanListQuery) => contractKey(billingPlanContract.list, { query: params }),
  details: contractKey(billingPlanContract.detail),
  detail: (id: number | undefined) => contractKey(billingPlanContract.detail, { params: { id: id ?? 0 } }),
};

export type BillingPlanListQuery = QueryOf<typeof billingPlanContract.list>;
export type BillingSubscriptionListQuery = QueryOf<typeof billingSubscriptionContract.list>;
export type BillingInvoiceListQuery = QueryOf<typeof billingInvoiceContract.list>;
export type BillingSelfInvoiceListQuery = QueryOf<typeof billingSelfContract.invoices>;

function invalidatePlans(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: billingPlanKeys.lists });
  void qc.invalidateQueries({ queryKey: billingPlanKeys.details });
  void qc.invalidateQueries({ queryKey: contractKey(billingPublicContract.plans) });
}

export function useBillingPlanList(params: BillingPlanListQuery) {
  return useApiQuery(billingPlanContract.list, { query: params }, { placeholderData: keepPreviousData });
}

export function useBillingPlanDetail(id: number | undefined, enabled = true) {
  return useApiQuery(billingPlanContract.detail, { params: { id: id ?? 0 } }, { enabled: enabled && id !== undefined });
}

export function useCreateBillingPlan() {
  return useApiMutation(billingPlanContract.create, { invalidate: invalidatePlans });
}

export function useUpdateBillingPlan() {
  return useApiMutation(billingPlanContract.update, { invalidate: invalidatePlans });
}

export function usePublishBillingPlanVersion() {
  return useApiMutation(billingPlanContract.publishVersion, {
    invalidate: (qc) => {
      invalidatePlans(qc);
      void invalidateCurrentUserAccess(qc, true);
    },
  });
}

export function useDeleteBillingPlan() {
  return useApiMutation(billingPlanContract.remove, { invalidate: invalidatePlans });
}

// ─── 平台端：订阅 ────────────────────────────────────────────────────────────

export const billingSubscriptionKeys = {
  lists: contractKey(billingSubscriptionContract.list),
  list: (params: BillingSubscriptionListQuery) => contractKey(billingSubscriptionContract.list, { query: params }),
  details: contractKey(billingSubscriptionContract.detail),
  detail: (id: number | undefined) => contractKey(billingSubscriptionContract.detail, { params: { id: id ?? 0 } }),
};

function invalidateSubscriptions(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: billingSubscriptionKeys.lists });
  void qc.invalidateQueries({ queryKey: billingSubscriptionKeys.details });
  void qc.invalidateQueries({ queryKey: billingInvoiceKeys.lists });
  void qc.invalidateQueries({ queryKey: billingSelfKeys.all });
  void qc.invalidateQueries({ queryKey: contractKey(billingPlanContract.list) });
  void invalidateCurrentUserAccess(qc, true);
}

export function useBillingSubscriptionList(params: BillingSubscriptionListQuery) {
  return useApiQuery(billingSubscriptionContract.list, { query: params }, { placeholderData: keepPreviousData });
}

export function useBillingSubscriptionDetail(id: number | undefined, enabled = true) {
  return useApiQuery(
    billingSubscriptionContract.detail,
    { params: { id: id ?? 0 } },
    { enabled: enabled && id !== undefined },
  );
}

export function useCreateBillingSubscription() {
  return useApiMutation(billingSubscriptionContract.create, { invalidate: invalidateSubscriptions });
}

export function useExtendBillingSubscription() {
  return useApiMutation(billingSubscriptionContract.extend, { invalidate: invalidateSubscriptions });
}

export function useCancelBillingSubscription() {
  return useApiMutation(billingSubscriptionContract.cancel, { invalidate: invalidateSubscriptions });
}

export function useReactivateBillingSubscription() {
  return useApiMutation(billingSubscriptionContract.reactivate, { invalidate: invalidateSubscriptions });
}

export function useSetBillingSubscriptionStatus() {
  return useApiMutation(billingSubscriptionContract.setStatus, { invalidate: invalidateSubscriptions });
}

// ─── 平台端：账单 ────────────────────────────────────────────────────────────

export const billingInvoiceKeys = {
  lists: contractKey(billingInvoiceContract.list),
  list: (params: BillingInvoiceListQuery) => contractKey(billingInvoiceContract.list, { query: params }),
  details: contractKey(billingInvoiceContract.detail),
  detail: (id: number | undefined) => contractKey(billingInvoiceContract.detail, { params: { id: id ?? 0 } }),
};

function invalidateInvoices(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: billingInvoiceKeys.lists });
  void qc.invalidateQueries({ queryKey: billingInvoiceKeys.details });
  void qc.invalidateQueries({ queryKey: billingSelfKeys.all });
  void qc.invalidateQueries({ queryKey: billingSubscriptionKeys.lists });
  void invalidateCurrentUserAccess(qc, true);
}

export function useBillingInvoiceList(params: BillingInvoiceListQuery) {
  return useApiQuery(billingInvoiceContract.list, { query: params }, { placeholderData: keepPreviousData });
}

export function useBillingInvoiceDetail(id: number | undefined, enabled = true) {
  return useApiQuery(
    billingInvoiceContract.detail,
    { params: { id: id ?? 0 } },
    { enabled: enabled && id !== undefined },
  );
}

export function useMarkBillingInvoiceOfflinePaid() {
  return useApiMutation(billingInvoiceContract.markOfflinePaid, { invalidate: invalidateInvoices });
}

export function useVoidBillingInvoice() {
  return useApiMutation(billingInvoiceContract.void, { invalidate: invalidateInvoices });
}

// ─── 租户自助 ────────────────────────────────────────────────────────────────

export const billingSelfKeys = {
  all: contractKey(billingSelfContract.overview),
  overview: contractKey(billingSelfContract.overview),
  changePreview: (query: { planVersionId: number; interval?: 'month' | 'year'; seats?: number }) =>
    contractKey(billingSelfContract.changePreview, { query }),
  invoices: contractKey(billingSelfContract.invoices),
  invoiceList: (params: BillingSelfInvoiceListQuery) => contractKey(billingSelfContract.invoices, { query: params }),
  invoiceDetail: (id: number | undefined) =>
    contractKey(billingSelfContract.invoiceDetail, { params: { id: id ?? 0 } }),
};

function invalidateSelf(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: billingSelfKeys.all });
  void qc.invalidateQueries({ queryKey: billingSelfKeys.invoices });
  void qc.invalidateQueries({ queryKey: billingSubscriptionKeys.lists });
  void qc.invalidateQueries({ queryKey: billingInvoiceKeys.lists });
  void invalidateCurrentUserAccess(qc, true);
}

export function usePublicBillingPlans() {
  return useApiQuery(billingPublicContract.plans, undefined, { staleTime: 60_000 });
}

export function useBillingSelfOverview() {
  return useApiQuery(billingSelfContract.overview);
}

export function useBillingSelfChangePreview(
  query: { planVersionId: number; interval?: 'month' | 'year'; seats?: number },
  enabled = true,
) {
  return useApiQuery(billingSelfContract.changePreview, { query }, { enabled });
}

export function useBillingSelfInvoices(params: BillingSelfInvoiceListQuery) {
  return useApiQuery(billingSelfContract.invoices, { query: params }, { placeholderData: keepPreviousData });
}

export function useBillingSelfChangePlan() {
  return useApiMutation(billingSelfContract.changePlan, { invalidate: invalidateSelf });
}

export function useBillingSelfCancel() {
  return useApiMutation(billingSelfContract.cancel, { invalidate: invalidateSelf });
}

export function useBillingSelfResume() {
  return useApiMutation(billingSelfContract.resume, { invalidate: invalidateSelf });
}

export function useBillingSelfPayInvoice() {
  return useApiMutation(billingSelfContract.payInvoice, { invalidate: invalidateSelf });
}
