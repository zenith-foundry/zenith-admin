import { useState } from 'react';
import { Banner, Button, Empty, Modal, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import {
  useActivateAppBuilderRelease,
  useAppBuilderRecoveryPreview,
  useAppBuilderReleaseDetail,
  useAppBuilderReleases,
  useSubmitAppBuilderPublication,
} from '@/hooks/queries/app-builder';
import ConfigurableTable from '@/components/ConfigurableTable';
import AppModal from '@/components/AppModal';
import { ModalFooter } from '@/components/ModalFooter';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { copyTextWithToast } from '@/utils/clipboard';
import { downloadBlob } from '@/utils/download';
import { dateTimeColumn } from '@/utils/table-columns';
import type { AppBuilderApp, AppBuilderReleaseSummary } from '@zenith/shared/app-builder';
import { RELEASE_KIND_LABELS } from './definition-utils';
import { MigrationSteps } from './migration-editor';

export default function ReleasesPanel({ app, dirty }: Readonly<{ app: AppBuilderApp; dirty?: boolean }>) {
  const releasesQuery = useAppBuilderReleases(app.id);
  const activateRelease = useActivateAppBuilderRelease();
  const [viewingVersion, setViewingVersion] = useState<number | null>(null);
  const [recoveryVersion, setRecoveryVersion] = useState<number>();
  const releaseDetailQuery = useAppBuilderReleaseDetail(app.id, viewingVersion ?? undefined);
  const viewing = releaseDetailQuery.data;
  const recovery = useAppBuilderRecoveryPreview(app.id, recoveryVersion);
  const restore = useSubmitAppBuilderPublication();
  const releases = releasesQuery.data ?? [];

  const columns: ColumnProps<AppBuilderReleaseSummary>[] = [
    {
      title: '版本',
      dataIndex: 'version',
      minWidth: 130,
      render: (value: number, record) => (
        <span className="app-builder-inline-actions">
          <Tag color="blue">
            v{value}
            {value === app.activeVersion ? ' · 生效中' : ''}
            {record.restoredFrom ? ` · 由 v${record.restoredFrom} 恢复` : ''}
          </Tag>
          <Tag color={record.kind === 'structure' ? 'orange' : 'green'} size="small">
            {RELEASE_KIND_LABELS[record.kind]}
          </Tag>
        </span>
      ),
    },
    { title: '修订号', dataIndex: 'revision', width: 90 },
    dateTimeColumn<AppBuilderReleaseSummary>('发布时间', 'publishedAt'),
    { title: '模型数', dataIndex: 'modelCount', width: 90 },
    { title: '字段数', dataIndex: 'fieldCount', width: 90 },
    {
      title: '发布人',
      dataIndex: 'publishedBy',
      width: 100,
      render: (value: number | null) => (value == null ? '—' : `#${value}`),
    },
    createOperationColumn<AppBuilderReleaseSummary>({
      width: 160,
      actions: (record) => [
        {
          key: 'restore',
          label: '恢复数据',
          hidden: !record.recoverable || app.activeVersion !== record.version,
          disabled: dirty,
          disabledReason: '请先处理设计器未保存的修改',
          onClick: () => setRecoveryVersion(record.version),
        },
        {
          key: 'view',
          label: '查看',
          onClick: () => setViewingVersion(record.version),
        },
        {
          key: 'activate',
          label: '激活',
          hidden: record.version === app.activeVersion,
          onClick: () => {
            Modal.confirm({
              title: `激活 v${record.version}`,
              content: '切换当前运行定义，草稿和业务记录会保留。',
              okText: '激活',
              onOk: async () => {
                await activateRelease.mutateAsync({
                  params: { id: app.id, version: record.version },
                  body: { expectedRevision: app.revision },
                });
                Toast.success('版本已激活');
              },
            });
          },
        },
      ],
    }),
  ];

  const releaseJson = viewing ? JSON.stringify(viewing.definition, null, 2) : '';

  return (
    <div className="app-builder-model-section">
      {releasesQuery.isError ? <Banner type="danger" description="发布历史加载失败" closeIcon={null} /> : null}
      <ConfigurableTable<AppBuilderReleaseSummary>
        columns={columns}
        dataSource={releases}
        rowKey="version"
        loading={releasesQuery.isFetching}
        onRefresh={() => void releasesQuery.refetch()}
        refreshLoading={releasesQuery.isFetching}
        pagination={false}
        empty={<Empty description="尚未发布任何版本" />}
      />
      <AppModal
        title={`版本 v${viewing?.version ?? viewingVersion ?? ''} 定义`}
        visible={viewingVersion !== null}
        onCancel={() => setViewingVersion(null)}
        closeOnEsc
        footer={
          <ModalFooter
            onCancel={() => setViewingVersion(null)}
            disabled={!viewing || releaseDetailQuery.isFetching}
            onOk={() => {
              if (viewing) {
                downloadBlob(
                  new Blob([releaseJson], { type: 'application/json' }),
                  `${viewing.version}-definition.json`,
                );
              }
            }}
            okText="下载 JSON"
            extra={
              <Button disabled={!viewing} onClick={() => void copyTextWithToast(releaseJson)}>
                复制 JSON
              </Button>
            }
          />
        }
      >
        {viewing ? (
          <>
            <Typography.Text type="tertiary" size="small">
              发布版本 v{viewing.version} 的完整定义快照
              {` · ${RELEASE_KIND_LABELS[viewing.kind]}`}
            </Typography.Text>
            <pre className="app-builder-json-preview" style={{ marginTop: 8 }}>
              {releaseJson}
            </pre>
            {viewing.migration && <MigrationSteps plan={viewing.migration} />}
            {viewing.delivery && (
              <Typography.Paragraph>
                来源 {viewing.delivery.sourceKey}
                {viewing.delivery.sourceVersion ? ` v${viewing.delivery.sourceVersion}` : ''}{' '}
                <Typography.Text code>{viewing.delivery.checksum}</Typography.Text>
              </Typography.Paragraph>
            )}
          </>
        ) : (
          <Typography.Text type="tertiary" size="small">
            {releaseDetailQuery.isError ? releaseDetailQuery.error.message : '正在加载版本定义…'}
          </Typography.Text>
        )}
      </AppModal>
      <AppModal
        title={`恢复 v${recoveryVersion ?? ''} 的迁移数据`}
        visible={recoveryVersion !== undefined}
        onCancel={() => setRecoveryVersion(undefined)}
        closeOnEsc
        footer={
          <ModalFooter
            onCancel={() => setRecoveryVersion(undefined)}
            okText="确认恢复并发布"
            disabled={!recovery.data || recovery.isFetching || recovery.isError || restore.isPending}
            loading={restore.isPending}
            onOk={async () => {
              if (!recoveryVersion || !recovery.data) return;
              try {
                await restore.mutateAsync({
                  params: { id: app.id },
                  body: {
                    kind: 'restore',
                    version: recoveryVersion,
                    expectedRevision: app.revision,
                    fingerprint: recovery.data.fingerprint,
                  },
                });
                setRecoveryVersion(undefined);
                Toast.success('恢复任务已提交，可在发布任务中查看进度');
              } catch {
                void recovery.refetch();
              }
            }}
          />
        }
      >
        <Typography.Paragraph>
          恢复会发布一个新版本。发布后新增的记录及当前字段值会保留；同名历史字段恢复为独立列。
        </Typography.Paragraph>
        {recovery.isError ? <Banner type="danger" description={recovery.error.message} closeIcon={null} /> : null}
        {recovery.data && (
          <ul>
            {recovery.data.steps.map((step) => (
              <li key={`${step.model}.${step.destination ?? ''}`}>
                {step.model}
                {step.field ? ` / ${step.field} → ${step.destination}` : ''}，恢复 {step.restoredRows} 条，保留后续新增{' '}
                {step.preservedRows} 条
              </li>
            ))}
          </ul>
        )}
      </AppModal>
    </div>
  );
}
