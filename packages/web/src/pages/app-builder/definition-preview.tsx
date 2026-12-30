import { Banner, Empty, Tag, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import ConfigurableTable from '@/components/ConfigurableTable';
import type { AppBuilderDefinition, AppBuilderDefinitionIssue, AppBuilderModel } from '@zenith/shared/app-builder';
import {
  ACTION_KIND_LABELS,
  FIELD_TYPE_LABELS,
  POLICY_OPERATION_LABELS,
  POLICY_SCOPE_LABELS,
  definitionSummary,
  fieldTypeLabel,
} from './definition-utils';

interface PermissionPreviewRow {
  key: string;
  modelKey: string;
  modelLabel: string;
  role: string;
  scope: string;
  operations: string[];
  readFields: string[];
  writeFields: string[];
}

function permissionRows(definition: AppBuilderDefinition): PermissionPreviewRow[] {
  return definition.models.flatMap((model) =>
    model.policies.map((policy, index) => ({
      key: `${model.key}:${policy.role}:${index}`,
      modelKey: model.key,
      modelLabel: model.label,
      role: policy.role,
      scope: policy.scope,
      operations: policy.operations,
      readFields: policy.readFields,
      writeFields: policy.writeFields,
    })),
  );
}

function ModelStructureCard({ model }: Readonly<{ model: AppBuilderModel }>) {
  return (
    <div className="app-builder-panel">
      <div className="app-builder-panel__title">
        <span>
          {model.label || '未命名模型'}{' '}
          <Typography.Text type="tertiary" size="small">
            {model.key}
          </Typography.Text>
        </span>
        <Tag size="small">{model.fields.length} 字段</Tag>
      </div>
      <div className="app-builder-panel__body">
        <div className="app-builder-inline-actions">
          {model.fields.map((field) => (
            <Tag key={field.key} size="small" color={field.type === 'relation' ? 'blue' : 'grey'}>
              {field.label || field.key} · {fieldTypeLabel(field.type)}
              {field.type === 'relation' && field.targetModel ? ` → ${field.targetModel}` : ''}
            </Tag>
          ))}
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            视图：
          </Typography.Text>
          <Typography.Text size="small">
            {model.views.length
              ? model.views
                  .map(
                    (view) =>
                      `${view.label || view.key}（列 ${view.columns.length || 0}，筛选 ${view.filters.length || 0}${
                        view.sort ? `，排序 ${view.sort.field} ${view.sort.direction}` : ''
                      }）`,
                  )
                  .join('；')
              : '未配置视图'}
          </Typography.Text>
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            动作：
          </Typography.Text>
          <Typography.Text size="small">
            {model.actions.length
              ? model.actions
                  .map(
                    (action) =>
                      `${action.label || action.key}（${ACTION_KIND_LABELS[action.kind]}${
                        action.approval ? '，需审批' : ''
                      }）`,
                  )
                  .join('；')
              : '未配置动作'}
          </Typography.Text>
        </div>
      </div>
    </div>
  );
}

function IssueList({ issues, title }: Readonly<{ issues: readonly AppBuilderDefinitionIssue[]; title: string }>) {
  if (issues.length === 0) return null;
  return (
    <div className="app-builder-panel__body">
      <Typography.Text strong type="danger">
        {title}（{issues.length}）
      </Typography.Text>
      <ul className="app-builder-issue-list">
        {issues.map((issue, index) => (
          <li key={`${issue.path}:${issue.code}:${index}`} className="app-builder-issue">
            <span>{issue.message}</span>
            <span className="app-builder-issue__path">{issue.path}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface DefinitionPreviewProps {
  readonly definition: AppBuilderDefinition;
  readonly localIssues: readonly AppBuilderDefinitionIssue[];
  readonly serverIssues?: readonly AppBuilderDefinitionIssue[];
  readonly serverValidated?: boolean;
}

export default function DefinitionPreview({
  definition,
  localIssues,
  serverIssues,
  serverValidated,
}: DefinitionPreviewProps) {
  const summary = definitionSummary(definition);
  const rows = permissionRows(definition);
  const columns: ColumnProps<PermissionPreviewRow>[] = [
    {
      title: '模型',
      dataIndex: 'modelLabel',
      minWidth: 150,
      render: (_value, record) => (
        <span>
          {record.modelLabel || record.modelKey}{' '}
          <Typography.Text type="tertiary" size="small">
            {record.modelKey}
          </Typography.Text>
        </span>
      ),
    },
    { title: '角色', dataIndex: 'role', width: 110 },
    {
      title: '数据范围',
      dataIndex: 'scope',
      width: 100,
      render: (value: string) => POLICY_SCOPE_LABELS[value as keyof typeof POLICY_SCOPE_LABELS] ?? value,
    },
    {
      title: '允许操作',
      dataIndex: 'operations',
      width: 240,
      render: (value: string[]) => (
        <div className="app-builder-inline-actions">
          {value.map((operation) => (
            <Tag key={operation} size="small">
              {POLICY_OPERATION_LABELS[operation as keyof typeof POLICY_OPERATION_LABELS] ?? operation}
            </Tag>
          ))}
        </div>
      ),
    },
    {
      title: '可读字段',
      dataIndex: 'readFields',
      width: 220,
      render: (value: string[]) => (value.length ? value.join(', ') : '—'),
    },
    {
      title: '可写字段',
      dataIndex: 'writeFields',
      width: 220,
      render: (value: string[]) => (value.length ? value.join(', ') : '—'),
    },
  ];

  return (
    <div className="app-builder-model-section">
      <div className="app-builder-preview-grid">
        <div className="app-builder-panel">
          <div className="app-builder-panel__title">结构预览</div>
          <div className="app-builder-panel__body">
            <div className="app-builder-inline-actions">
              <Tag color="blue">模型 {summary.models}</Tag>
              <Tag>字段 {summary.fields}</Tag>
              <Tag>关联 {summary.relations}</Tag>
              <Tag>视图 {summary.views}</Tag>
              <Tag>策略 {summary.policies}</Tag>
              <Tag>动作 {summary.actions}</Tag>
            </div>
            <Typography.Text size="small" type="tertiary">
              共 {definition.models.length} 个模型；字段类型覆盖{' '}
              {[...new Set(definition.models.flatMap((model) => model.fields.map((field) => field.type)))]
                .map((type) => FIELD_TYPE_LABELS[type] ?? type)
                .join('、') || '—'}
              。
            </Typography.Text>
          </div>
        </div>
        <div className="app-builder-panel">
          <div className="app-builder-panel__title">预检结果</div>
          <div className="app-builder-panel__body">
            {localIssues.length === 0 ? (
              <Banner type="success" description="本地结构校验通过，可以保存草稿或发布版本。" closeIcon={null} />
            ) : (
              <IssueList issues={localIssues} title="结构校验未通过" />
            )}
            {serverValidated &&
              (serverIssues && serverIssues.length > 0 ? (
                <IssueList issues={serverIssues} title="服务端预检未通过" />
              ) : (
                <Banner type="success" description="服务端预检通过。" closeIcon={null} />
              ))}
          </div>
        </div>
      </div>

      {definition.models.length === 0 ? (
        <Empty description="暂无模型结构" />
      ) : (
        <div className="app-builder-preview-grid">
          {definition.models.map((model) => (
            <ModelStructureCard key={model.key} model={model} />
          ))}
        </div>
      )}

      <div className="app-builder-panel">
        <div className="app-builder-panel__title">权限预览</div>
        <ConfigurableTable<PermissionPreviewRow>
          columns={columns}
          dataSource={rows}
          rowKey="key"
          pagination={false}
          empty={<Empty description="尚未配置权限策略" />}
        />
      </div>
    </div>
  );
}
