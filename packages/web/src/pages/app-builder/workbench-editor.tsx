import { Button, Empty, Input, Select, Tag, Typography } from '@douyinfe/semi-ui';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import {
  APP_BUILDER_WORKBENCH_AGGREGATION_LABELS,
  APP_BUILDER_WORKBENCH_CHART_TYPE_LABELS,
  APP_BUILDER_WORKBENCH_GROUPABLE_FIELD_TYPES,
  APP_BUILDER_WORKBENCH_TODO_SOURCE_LABELS,
  APP_BUILDER_WORKBENCH_WIDTH_LABELS,
  type AppBuilderDefinition,
  type AppBuilderModel,
  type AppBuilderPage,
  type AppBuilderWorkbenchChartAggregation,
  type AppBuilderWorkbenchChartType,
  type AppBuilderWorkbenchWidget,
  type AppBuilderWorkbenchWidgetKind,
} from '@zenith/shared/app-builder';
import { nextUniqueKey } from './definition-utils';
import { EditorField, EditorRemoveButton, confirmRemove } from './editor-shared';

const WIDGET_KIND_LABELS: Record<AppBuilderWorkbenchWidgetKind, string> = {
  metric: '统计指标',
  chart: '图表',
  todos: '待办',
};

const AGGREGATION_OPTIONS = Object.entries(APP_BUILDER_WORKBENCH_AGGREGATION_LABELS).map(([value, label]) => ({
  value,
  label,
}));
const CHART_AGGREGATION_OPTIONS = AGGREGATION_OPTIONS.filter((item) => ['count', 'sum', 'avg'].includes(item.value));
const CHART_TYPE_OPTIONS = Object.entries(APP_BUILDER_WORKBENCH_CHART_TYPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));
const WIDTH_OPTIONS = Object.entries(APP_BUILDER_WORKBENCH_WIDTH_LABELS).map(([value, label]) => ({ value, label }));
const TODO_SOURCE_OPTIONS = Object.entries(APP_BUILDER_WORKBENCH_TODO_SOURCE_LABELS).map(([value, label]) => ({
  value,
  label,
}));

function modelOptions(definition: AppBuilderDefinition) {
  return definition.models.map((model) => ({ value: model.key, label: `${model.label || model.key}（${model.key}）` }));
}

function viewOptions(model: AppBuilderModel | undefined) {
  return (model?.views ?? []).map((view) => ({ value: view.key, label: `${view.label || view.key}（${view.key}）` }));
}

function numericFieldOptions(model: AppBuilderModel | undefined) {
  return (model?.fields ?? [])
    .filter((field) => field.type === 'integer' || field.type === 'decimal')
    .map((field) => ({ value: field.key, label: `${field.label || field.key}（${field.key}）` }));
}

function groupFieldOptions(model: AppBuilderModel | undefined) {
  return (model?.fields ?? [])
    .filter((field) => (APP_BUILDER_WORKBENCH_GROUPABLE_FIELD_TYPES as readonly string[]).includes(field.type))
    .map((field) => ({ value: field.key, label: `${field.label || field.key}（${field.key}）` }));
}

function nextWidgetKey(widgets: readonly AppBuilderWorkbenchWidget[], kind: AppBuilderWorkbenchWidgetKind): string {
  return nextUniqueKey(
    `${kind}_${widgets.length + 1}`,
    widgets.map((widget) => widget.key),
  );
}

function createWidget(
  definition: AppBuilderDefinition,
  widgets: readonly AppBuilderWorkbenchWidget[],
  kind: AppBuilderWorkbenchWidgetKind,
): AppBuilderWorkbenchWidget {
  const key = nextWidgetKey(widgets, kind);
  if (kind === 'todos') {
    return {
      key,
      title: '待办',
      kind: 'todos',
      width: 'full',
      source: 'all',
    };
  }
  const model = definition.models[0];
  const base = {
    key,
    title: kind === 'metric' ? `指标 ${widgets.length + 1}` : `图表 ${widgets.length + 1}`,
    width: 'half' as const,
    model: model?.key ?? '',
    ...(model?.views[0] ? { viewKey: model.views[0].key } : {}),
  };
  if (kind === 'metric') {
    return { ...base, kind: 'metric', aggregation: 'count' };
  }
  const groupField =
    model?.fields.find((field) =>
      (APP_BUILDER_WORKBENCH_GROUPABLE_FIELD_TYPES as readonly string[]).includes(field.type),
    ) ?? model?.fields[0];
  return {
    ...base,
    kind: 'chart',
    chartType: 'bar',
    groupBy: groupField?.key ?? '',
    aggregation: 'count',
  };
}

export function WorkbenchEditor({
  definition,
  page,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  page: AppBuilderPage;
  onChange: (nextPage: AppBuilderPage) => void;
}>) {
  const widgets = page.workbench?.widgets ?? [];
  const updateWidgets = (next: AppBuilderWorkbenchWidget[]) => onChange({ ...page, workbench: { widgets: next } });
  const updateAt = (index: number, updater: (current: AppBuilderWorkbenchWidget) => AppBuilderWorkbenchWidget) =>
    updateWidgets(widgets.map((widget, itemIndex) => (itemIndex === index ? updater(widget) : widget)));
  const move = (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= widgets.length) return;
    const next = [...widgets];
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(target, 0, item);
    updateWidgets(next);
  };

  return (
    <div className="app-builder-editor">
      <div className="app-builder-section-head">
        <h4 className="app-builder-section-title">
          工作台组件
          <Typography.Text type="tertiary" size="small">
            {widgets.length}
          </Typography.Text>
        </h4>
        <div className="app-builder-inline-actions">
          {(['metric', 'chart', 'todos'] as const).map((kind) => (
            <Button
              key={kind}
              size="small"
              theme="light"
              icon={<Plus size={14} />}
              onClick={() => updateWidgets([...widgets, createWidget(definition, widgets, kind)])}
            >
              {WIDGET_KIND_LABELS[kind]}
            </Button>
          ))}
        </div>
      </div>
      <Typography.Text type="tertiary" size="small">
        组件按上方到下方顺序排列；统计数据与图表在运行端按当前角色可读模型、字段与行权限计算，预览不读取真实业务数据。
      </Typography.Text>
      {widgets.length === 0 ? (
        <Empty description="还没有工作台组件，点击「统计指标」「图表」或「待办」添加" />
      ) : (
        widgets.map((widget, index) => {
          const model =
            widget.kind === 'todos' ? undefined : definition.models.find((item) => item.key === widget.model);
          const remove = () =>
            confirmRemove('删除工作台组件', `删除组件「${widget.title || widget.key}」？`, () =>
              updateWidgets(widgets.filter((_, itemIndex) => itemIndex !== index)),
            );
          return (
            <section key={widget.key} className="zx-panel app-builder-editor-section">
              <div className="app-builder-section-head">
                <h5 className="app-builder-section-title">
                  {widget.title || widget.key}
                  <Tag size="small">{WIDGET_KIND_LABELS[widget.kind]}</Tag>
                  <Typography.Text type="tertiary" size="small">
                    {widget.key}
                  </Typography.Text>
                </h5>
                <div className="app-builder-inline-actions">
                  <Button
                    size="small"
                    theme="borderless"
                    icon={<ArrowUp size={14} />}
                    aria-label="上移组件"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <Button
                    size="small"
                    theme="borderless"
                    icon={<ArrowDown size={14} />}
                    aria-label="下移组件"
                    disabled={index === widgets.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <EditorRemoveButton label="删除工作台组件" onClick={remove} />
                </div>
              </div>
              <div className="app-builder-edit-grid app-builder-edit-grid--pages">
                <EditorField label="组件标题">
                  {(labelId) => (
                    <Input
                      aria-labelledby={labelId}
                      value={widget.title}
                      placeholder="展示给业务用户的标题"
                      onChange={(value) => updateAt(index, (current) => ({ ...current, title: value }))}
                    />
                  )}
                </EditorField>
                <EditorField label="组件宽度">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      value={widget.width ?? (widget.kind === 'todos' ? 'full' : 'half')}
                      optionList={WIDTH_OPTIONS}
                      onChange={(value) => {
                        if (value === 'half' || value === 'full') {
                          updateAt(index, (current) => ({ ...current, width: value }));
                        }
                      }}
                    />
                  )}
                </EditorField>
                {widget.kind !== 'todos' && (
                  <>
                    <EditorField label="数据模型">
                      {(labelId) => (
                        <Select
                          aria-labelledby={labelId}
                          filter
                          value={widget.model || undefined}
                          placeholder="选择模型"
                          optionList={modelOptions(definition)}
                          onChange={(value) => {
                            if (typeof value !== 'string') return;
                            const nextModel = definition.models.find((item) => item.key === value);
                            updateAt(index, (current) => {
                              if (current.kind === 'todos') return current;
                              const firstNumeric = nextModel?.fields.find(
                                (field) => field.type === 'integer' || field.type === 'decimal',
                              );
                              const firstGroup = nextModel?.fields.find((field) =>
                                (APP_BUILDER_WORKBENCH_GROUPABLE_FIELD_TYPES as readonly string[]).includes(field.type),
                              );
                              return {
                                ...current,
                                model: value,
                                viewKey: nextModel?.views[0]?.key,
                                ...(current.kind === 'chart'
                                  ? { groupBy: firstGroup?.key ?? '' }
                                  : current.aggregation !== 'count'
                                    ? { field: firstNumeric?.key }
                                    : {}),
                              };
                            });
                          }}
                        />
                      )}
                    </EditorField>
                    <EditorField label="数据视图">
                      {(labelId) => (
                        <Select
                          aria-labelledby={labelId}
                          showClear
                          value={widget.viewKey || undefined}
                          placeholder="不限定视图"
                          optionList={viewOptions(model)}
                          onChange={(value) =>
                            updateAt(index, (current) =>
                              current.kind === 'todos'
                                ? current
                                : { ...current, viewKey: typeof value === 'string' ? value : undefined },
                            )
                          }
                        />
                      )}
                    </EditorField>
                    <EditorField label="聚合方式">
                      {(labelId) => (
                        <Select
                          aria-labelledby={labelId}
                          value={widget.aggregation}
                          optionList={widget.kind === 'chart' ? CHART_AGGREGATION_OPTIONS : AGGREGATION_OPTIONS}
                          onChange={(value) => {
                            if (typeof value !== 'string') return;
                            updateAt(index, (current) => {
                              if (current.kind === 'todos') return current;
                              if (current.kind === 'chart') {
                                if (value !== 'count' && value !== 'sum' && value !== 'avg') return current;
                                const aggregation: AppBuilderWorkbenchChartAggregation = value;
                                const firstNumeric = model?.fields.find(
                                  (field) => field.type === 'integer' || field.type === 'decimal',
                                );
                                return {
                                  ...current,
                                  aggregation,
                                  ...(aggregation === 'count'
                                    ? { field: undefined }
                                    : current.field
                                      ? {}
                                      : { field: firstNumeric?.key }),
                                };
                              }
                              return { ...current, aggregation: value as typeof current.aggregation };
                            });
                          }}
                        />
                      )}
                    </EditorField>
                    {widget.aggregation !== 'count' && (
                      <EditorField label="数值字段">
                        {(labelId) => (
                          <Select
                            aria-labelledby={labelId}
                            showClear
                            value={widget.field || undefined}
                            placeholder="选择整数字段或小数字段"
                            optionList={numericFieldOptions(model)}
                            onChange={(value) =>
                              updateAt(index, (current) =>
                                current.kind === 'todos'
                                  ? current
                                  : { ...current, field: typeof value === 'string' ? value : undefined },
                              )
                            }
                          />
                        )}
                      </EditorField>
                    )}
                  </>
                )}
                {widget.kind === 'chart' && (
                  <>
                    <EditorField label="图表类型">
                      {(labelId) => (
                        <Select
                          aria-labelledby={labelId}
                          value={widget.chartType}
                          optionList={CHART_TYPE_OPTIONS}
                          onChange={(value) => {
                            if (value === 'bar' || value === 'pie') {
                              const chartType: AppBuilderWorkbenchChartType = value;
                              updateAt(index, (current) => ({ ...current, chartType }));
                            }
                          }}
                        />
                      )}
                    </EditorField>
                    <EditorField label="分组字段">
                      {(labelId) => (
                        <Select
                          aria-labelledby={labelId}
                          value={widget.groupBy || undefined}
                          placeholder="选择分组字段"
                          optionList={groupFieldOptions(model)}
                          onChange={(value) =>
                            updateAt(index, (current) =>
                              current.kind === 'chart'
                                ? { ...current, groupBy: typeof value === 'string' ? value : '' }
                                : current,
                            )
                          }
                        />
                      )}
                    </EditorField>
                  </>
                )}
                {widget.kind === 'todos' && (
                  <EditorField label="待办来源">
                    {(labelId) => (
                      <Select
                        aria-labelledby={labelId}
                        value={widget.source ?? 'all'}
                        optionList={TODO_SOURCE_OPTIONS}
                        onChange={(value) =>
                          updateAt(index, (current) => {
                            if (current.kind !== 'todos' || typeof value !== 'string') return current;
                            if (value !== 'all' && value !== 'ledger' && value !== 'workflow') return current;
                            return { ...current, source: value };
                          })
                        }
                      />
                    )}
                  </EditorField>
                )}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
