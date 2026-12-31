import { keepPreviousData } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { QueryOf } from '@zenith/shared/core';
import { appBuilderContract, type CreateAppBuilderAppInput } from '@zenith/shared/app-builder';
import { api, contractKey, useApiMutation, useApiQuery, type ApiClient } from '@/lib/contract-query';
import { isAsyncTaskTerminal } from '@zenith/shared/tasks';

export const appBuilderKeys = {
  lists: contractKey(appBuilderContract.list),
  list: (query: QueryOf<typeof appBuilderContract.list>) => contractKey(appBuilderContract.list, { query }),
  detail: (id: number) => contractKey(appBuilderContract.get, { params: { id } }),
  detailPrefix: contractKey(appBuilderContract.get),
  releases: (id: number) => contractKey(appBuilderContract.releases, { params: { id } }),
  releasesPrefix: contractKey(appBuilderContract.releases),
  releaseDetail: (id: number, version: number) =>
    contractKey(appBuilderContract.releaseDetail, { params: { id, version } }),
  releaseDetailPrefix: contractKey(appBuilderContract.releaseDetail),
  publications: (id: number) => contractKey(appBuilderContract.publicationTasks, { params: { id } }),
  runtimeApps: contractKey(appBuilderContract.runtimeApps),
  runtime: (id: number) => contractKey(appBuilderContract.runtime, { params: { id } }),
  runtimePrefix: contractKey(appBuilderContract.runtime),
  previewRuntime: (id: number) => contractKey(appBuilderContract.previewRuntime, { params: { id } }),
  previewRuntimeQuery: (id: number, role?: string) =>
    contractKey(appBuilderContract.previewRuntime, {
      params: { id },
      query: role ? { role } : {},
    }),
  previewRuntimePrefix: contractKey(appBuilderContract.previewRuntime),
  workbenchPrefix: contractKey(appBuilderContract.workbench),
  workbench: (id: number, pageKey?: string) =>
    contractKey(appBuilderContract.workbench, {
      params: { id },
      query: pageKey ? { pageKey } : {},
    }),
  roleOptions: contractKey(appBuilderContract.roleOptions),
  recordsPrefix: contractKey(appBuilderContract.listRecords),
  recordsForApp: (id: number) => [...contractKey(appBuilderContract.listRecords), { params: { id } }],
  records: (id: number, model: string) => contractKey(appBuilderContract.listRecords, { params: { id, model } }),
  recordsQuery: (id: number, model: string, query: QueryOf<typeof appBuilderContract.listRecords>) =>
    contractKey(appBuilderContract.listRecords, { params: { id, model }, query }),
  record: (id: number, model: string, recordId: number) =>
    contractKey(appBuilderContract.getRecord, { params: { id, model, recordId } }),
  recordPrefix: contractKey(appBuilderContract.getRecord),
  detailsForApp: (id: number) => [...contractKey(appBuilderContract.getRecord), { params: { id } }],
  relatedRecordsPrefix: contractKey(appBuilderContract.listRelatedRecords),
  relatedRecordsForApp: (id: number) => [...contractKey(appBuilderContract.listRelatedRecords), { params: { id } }],
  relatedRecords: (id: number, pageKey: string, relatedListKey: string, parentRecordId: number) =>
    contractKey(appBuilderContract.listRelatedRecords, {
      params: { id, pageKey, relatedListKey, parentRecordId },
    }),
  changesPrefix: contractKey(appBuilderContract.listChanges),
  changes: (id: number) => contractKey(appBuilderContract.listChanges, { params: { id } }),
  changesQuery: (id: number, query: QueryOf<typeof appBuilderContract.listChanges>) =>
    contractKey(appBuilderContract.listChanges, { params: { id }, query }),
  auditPrefix: contractKey(appBuilderContract.audit),
  audit: (id: number) => contractKey(appBuilderContract.audit, { params: { id } }),
  auditQuery: (id: number, query: QueryOf<typeof appBuilderContract.audit>) =>
    contractKey(appBuilderContract.audit, { params: { id }, query }),
};

/** 应用列表：关键字检索按应用键或名称匹配 */
export function useAppBuilderApps(params: QueryOf<typeof appBuilderContract.list>, enabled = true) {
  return useApiQuery(appBuilderContract.list, { query: params }, { enabled, placeholderData: keepPreviousData });
}

export function useAppBuilderApp(id: number | undefined) {
  return useApiQuery(appBuilderContract.get, { params: { id: id ?? 0 } }, { enabled: id !== undefined && id > 0 });
}

export function useCreateAppBuilderApp() {
  return useApiMutation(appBuilderContract.create, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: appBuilderKeys.lists });
    },
  });
}

export function useImportAppBuilderPackage() {
  return useApiMutation(appBuilderContract.importPackage, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: appBuilderKeys.lists });
    },
  });
}

export function usePreviewAppBuilderPackageUpgrade() {
  return useApiMutation(appBuilderContract.previewPackageUpgrade);
}

export function useStageAppBuilderPackageUpgrade() {
  return useApiMutation(appBuilderContract.stagePackageUpgrade, {
    invalidate: (qc, _app, { params }) => invalidateAfterAppBuilderAppChange(qc, params.id),
  });
}

export function invalidateAfterAppBuilderAppChange(qc: QueryClient, id: number): void {
  void qc.invalidateQueries({ queryKey: appBuilderKeys.detail(id) });
  void qc.invalidateQueries({ queryKey: appBuilderKeys.lists });
  void qc.invalidateQueries({ queryKey: appBuilderKeys.previewRuntime(id) });
}

export function invalidateAfterAppBuilderWorkbenchChange(qc: QueryClient, appId: number): void {
  void qc.invalidateQueries({ queryKey: appBuilderKeys.workbench(appId) });
}

/** 保存草稿只改变应用实体（草稿 / revision / updatedAt）与列表摘要 */
export function useSaveAppBuilderDraft() {
  return useApiMutation(appBuilderContract.saveDraft, {
    invalidate: (qc, _saved, { params }) => {
      invalidateAfterAppBuilderAppChange(qc, params.id);
    },
  });
}

/** 预检是只读校验，不改动任何服务端数据 */
export function useValidateAppBuilderApp() {
  return useApiMutation(appBuilderContract.validate);
}

export function useAppBuilderWorkflowOptions() {
  return useApiQuery(appBuilderContract.workflowOptions, undefined);
}

export function useAppBuilderRoleOptions() {
  return useApiQuery(appBuilderContract.roleOptions, undefined);
}

export function useAppBuilderWorkflowChange(changeId: number, instanceId: number, client?: ApiClient) {
  return useApiQuery(
    appBuilderContract.workflowChange,
    { params: { changeId, instanceId } },
    {
      enabled: Number.isSafeInteger(changeId) && changeId > 0 && instanceId > 0,
      requestOptions: { client, silent: true },
    },
  );
}

/** 发布会更新应用 activeVersion、列表摘要、版本历史与运行时视图 */
export function useSubmitAppBuilderPublication() {
  return useApiMutation(appBuilderContract.submitPublication, {
    invalidate: (qc, _saved, { params }) => {
      void qc.invalidateQueries({ queryKey: appBuilderKeys.publications(params.id) });
    },
  });
}

export function useAppBuilderPublicationTasks(id: number) {
  return useApiQuery(
    appBuilderContract.publicationTasks,
    { params: { id }, query: { page: 1, pageSize: 20 } },
    {
      refetchInterval: (query) =>
        query.state.data?.list.some((task) => !isAsyncTaskTerminal(task.status)) ? 1500 : false,
    },
  );
}

export function useActivateAppBuilderRelease() {
  return useApiMutation(appBuilderContract.activateRelease, {
    invalidate: (qc, _saved, { params }) => {
      invalidateAfterAppBuilderAppChange(qc, params.id);
      invalidateRuntimeAfterRelease(qc, params.id);
    },
  });
}

export function useAppBuilderRecoveryPreview(id: number, version: number | undefined) {
  return useApiQuery(
    appBuilderContract.previewRecovery,
    { params: { id, version: version ?? 0 } },
    { enabled: version !== undefined, retry: false, requestOptions: { silent: true } },
  );
}

export function invalidateRuntimeAfterRelease(qc: QueryClient, appId: number): void {
  // A cached definition must never render new-version data with obsolete fields or grants.
  for (const queryKey of [
    appBuilderKeys.runtime(appId),
    appBuilderKeys.recordsForApp(appId),
    appBuilderKeys.detailsForApp(appId),
    appBuilderKeys.relatedRecordsForApp(appId),
    appBuilderKeys.workbench(appId),
  ]) {
    void qc.resetQueries({ queryKey });
  }
  for (const queryKey of [
    appBuilderKeys.runtimeApps,
    appBuilderKeys.changes(appId),
    appBuilderKeys.audit(appId),
    appBuilderKeys.previewRuntime(appId),
    appBuilderKeys.releases(appId),
    appBuilderKeys.releaseDetailPrefix,
  ]) {
    void qc.invalidateQueries({ queryKey });
  }
}

export function useAppBuilderReleases(id: number | undefined) {
  return useApiQuery(appBuilderContract.releases, { params: { id: id ?? 0 } }, { enabled: id !== undefined && id > 0 });
}

export function useAppBuilderReleaseDetail(id: number | undefined, version: number | undefined) {
  return useApiQuery(
    appBuilderContract.releaseDetail,
    { params: { id: id ?? 0, version: version ?? 0 } },
    { enabled: id !== undefined && id > 0 && version !== undefined && version > 0 },
  );
}

export function fetchAppBuilderPackage(id: number) {
  return api(appBuilderContract.exportPackage, { params: { id } });
}

export function useAppBuilderRuntimeApps() {
  return useApiQuery(appBuilderContract.runtimeApps, undefined);
}

export function useAppBuilderRuntime(id: number | undefined) {
  return useApiQuery(appBuilderContract.runtime, { params: { id: id ?? 0 } }, { enabled: id !== undefined && id > 0 });
}

export function useAppBuilderPreviewRuntime(id: number | undefined, role?: string) {
  return useApiQuery(
    appBuilderContract.previewRuntime,
    { params: { id: id ?? 0 }, query: role ? { role } : {} },
    { enabled: id !== undefined && id > 0 },
  );
}

export function useAppBuilderWorkbench(appId: number | undefined, pageKey?: string, enabled = true) {
  return useApiQuery(
    appBuilderContract.workbench,
    { params: { id: appId ?? 0 }, query: pageKey ? { pageKey } : {} },
    {
      enabled: enabled && appId !== undefined && appId > 0,
      refetchInterval: 15_000,
      refetchIntervalInBackground: false,
    },
  );
}

type RecordListQuery = QueryOf<typeof appBuilderContract.listRecords>;
type ExportRecordsQuery = QueryOf<typeof appBuilderContract.exportRecords>;

export function useAppBuilderRecords(appId: number, model: string, query: RecordListQuery, enabled = true) {
  return useApiQuery(
    appBuilderContract.listRecords,
    { params: { id: appId, model }, query },
    { enabled: enabled && appId > 0 && model !== '', placeholderData: keepPreviousData },
  );
}

export function useAppBuilderRecord(appId: number, model: string, recordId: number | undefined) {
  return useApiQuery(
    appBuilderContract.getRecord,
    { params: { id: appId, model, recordId: recordId ?? 0 } },
    { enabled: appId > 0 && model !== '' && recordId !== undefined && recordId > 0 },
  );
}

export function useAppBuilderRelatedRecords(
  appId: number,
  pageKey: string,
  relatedListKey: string,
  parentRecordId: number,
  query: RecordListQuery,
  enabled = true,
) {
  return useApiQuery(
    appBuilderContract.listRelatedRecords,
    { params: { id: appId, pageKey, relatedListKey, parentRecordId }, query },
    {
      enabled: enabled && appId > 0 && pageKey !== '' && relatedListKey !== '' && parentRecordId > 0,
      placeholderData: keepPreviousData,
    },
  );
}

export function fetchAppBuilderRecordsExport(appId: number, model: string, query: ExportRecordsQuery) {
  return api(appBuilderContract.exportRecords, { params: { id: appId, model }, query });
}

function invalidateAfterRecordChange(qc: QueryClient, appId: number, model: string, recordId?: number): void {
  void qc.invalidateQueries({ queryKey: appBuilderKeys.records(appId, model) });
  if (recordId !== undefined) {
    void qc.invalidateQueries({ queryKey: appBuilderKeys.record(appId, model, recordId) });
  }
  void qc.invalidateQueries({ queryKey: appBuilderKeys.audit(appId) });
  invalidateAfterAppBuilderWorkbenchChange(qc, appId);
}

export function useCreateAppBuilderRecord() {
  return useApiMutation(appBuilderContract.createRecord, {
    invalidate: (qc, _record, { params }) => {
      invalidateAfterRecordChange(qc, params.id, params.model);
    },
  });
}

export function useUpdateAppBuilderRecord() {
  return useApiMutation(appBuilderContract.updateRecord, {
    invalidate: (qc, _record, { params }) => {
      invalidateAfterRecordChange(qc, params.id, params.model, params.recordId);
    },
  });
}

export function invalidateAfterAppBuilderAction(qc: QueryClient, appId: number): void {
  // 跨模型动作可能写入任意目标模型，按应用失效全部记录、详情、关联列表与审批 / 审计缓存。
  void qc.invalidateQueries({ queryKey: appBuilderKeys.recordsForApp(appId) });
  void qc.invalidateQueries({ queryKey: appBuilderKeys.detailsForApp(appId) });
  void qc.invalidateQueries({ queryKey: appBuilderKeys.relatedRecordsForApp(appId) });
  void qc.invalidateQueries({ queryKey: appBuilderKeys.changes(appId) });
  void qc.invalidateQueries({ queryKey: appBuilderKeys.audit(appId) });
  invalidateAfterAppBuilderWorkbenchChange(qc, appId);
}

export function useExecuteAppBuilderAction() {
  return useApiMutation(appBuilderContract.executeAction, {
    invalidate: (qc, _outcome, { params }) => {
      invalidateAfterAppBuilderAction(qc, params.id);
    },
  });
}

export function useSubmitAppBuilderForm() {
  return useApiMutation(appBuilderContract.submitForm, {
    invalidate: (qc, _outcome, { params }) => {
      void qc.invalidateQueries({ queryKey: appBuilderKeys.recordsForApp(params.id) });
      void qc.invalidateQueries({ queryKey: appBuilderKeys.detailsForApp(params.id) });
      void qc.invalidateQueries({ queryKey: appBuilderKeys.relatedRecordsForApp(params.id) });
      void qc.invalidateQueries({ queryKey: appBuilderKeys.changes(params.id) });
      void qc.invalidateQueries({ queryKey: appBuilderKeys.audit(params.id) });
      invalidateAfterAppBuilderWorkbenchChange(qc, params.id);
    },
  });
}

export function useAppBuilderChanges(
  appId: number | undefined,
  query: QueryOf<typeof appBuilderContract.listChanges>,
  enabled = true,
) {
  return useApiQuery(
    appBuilderContract.listChanges,
    { params: { id: appId ?? 0 }, query },
    { enabled: enabled && appId !== undefined && appId > 0, placeholderData: keepPreviousData },
  );
}

export function useDecideAppBuilderChange() {
  return useApiMutation(appBuilderContract.decideChange, {
    invalidate: (qc, _result, { params }) => {
      invalidateAfterAppBuilderAction(qc, params.id);
    },
  });
}

export function useAppBuilderAudit(
  appId: number | undefined,
  query: QueryOf<typeof appBuilderContract.audit>,
  enabled = true,
) {
  return useApiQuery(
    appBuilderContract.audit,
    { params: { id: appId ?? 0 }, query },
    { enabled: enabled && appId !== undefined && appId > 0, placeholderData: keepPreviousData },
  );
}

/** 供页面在创建应用后以强类型载荷调用；避免在页面里散写契约输入拼装 */
export function createAppBody(values: CreateAppBuilderAppInput): CreateAppBuilderAppInput {
  return {
    key: values.key.trim(),
    name: values.name.trim(),
    ...(values.draft === undefined ? {} : { draft: values.draft }),
  };
}
