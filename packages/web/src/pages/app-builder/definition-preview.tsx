import { Empty, Tag, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import { CheckCircle2 } from 'lucide-react';
import ConfigurableTable from '@/components/ConfigurableTable';
import type { AppBuilderDefinition, AppBuilderDefinitionIssue, AppBuilderModel } from '@zenith/shared/app-builder';
import { ACTION_MODE_LABELS } from './action-utils';
import { POLICY_OPERATION_LABELS, POLICY_SCOPE_LABELS, definitionSummary, fieldTypeLabel } from './definition-utils';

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

function ModelStructureRow({ model }: Readonly<{ model: AppBuilderModel }>) {
  return (
    <article className="app-builder-structure-row">
      <h4 className="app-builder-section-title">
        {model.label || '未命名模型'}
        <Typography.Text type="tertiary" size="small">
          {model.key} · {model.fields.length} 字段
        </Typography.Text>
      </h4>
      <div className="app-builder-preview-details">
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
                      `${action.label || action.key}（${ACTION_MODE_LABELS[action.mode]}，输入 ${
                        action.inputs.length
                      }，步骤 ${action.steps.length}）`,
                  )
                  .join('；')
              : '未配置动作'}
          </Typography.Text>
        </div>
      </div>
    </article>
  );
}

function IssueList({ issues, title }: Readonly<{ issues: readonly AppBuilderDefinitionIssue[]; title: string }>) {
  if (issues.length === 0) return null;
  return (
    <div className="app-builder-preview-details">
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

function ValidationSuccess({ children }: Readonly<{ children: string }>) {
  return (
    <Typography.Text className="app-builder-preview-success" size="small">
      <CheckCircle2 size={14} aria-hidden="true" />
      {children}
    </Typography.Text>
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
  const counts = [
    { label: '模型', value: summary.models },
    { label: '字段', value: summary.fields },
    { label: '关联', value: summary.relations },
    { label: '视图', value: summary.views },
    { label: '策略', value: summary.policies },
    { label: '动作', value: summary.actions },
    { label: '表单', value: summary.forms },
    { label: '页面', value: summary.pages },
    { label: '菜单', value: summary.navigation },
  ];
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
    <>
      <section className="zx-panel app-builder-editor-section">
        <h3 className="app-builder-section-title">预检结果</h3>
        <div className="app-builder-preview-details" aria-live="polite">
          {localIssues.length === 0 ? (
            <ValidationSuccess>本地结构校验通过</ValidationSuccess>
          ) : (
            <IssueList issues={localIssues} title="结构校验未通过" />
          )}
          {serverValidated &&
            (serverIssues && serverIssues.length > 0 ? (
              <IssueList issues={serverIssues} title="服务端预检未通过" />
            ) : (
              <ValidationSuccess>服务端预检通过</ValidationSuccess>
            ))}
        </div>
      </section>

      <section className="zx-panel app-builder-editor-section">
        <h3 className="app-builder-section-title">结构预览</h3>
        <dl className="app-builder-preview-summary">
          {counts.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {definition.models.length === 0 ? (
          <Empty description="暂无模型结构" />
        ) : (
          <div>
            {definition.models.map((model, index) => (
              <ModelStructureRow key={index} model={model} />
            ))}
          </div>
        )}
      </section>

      <section className="zx-panel app-builder-editor-section">
        <h3 className="app-builder-section-title">权限预览</h3>
        <ConfigurableTable<PermissionPreviewRow>
          columns={columns}
          dataSource={rows}
          rowKey="key"
          pagination={false}
          empty={<Empty description="尚未配置权限策略" />}
        />
      </section>
    </>
  );
}
