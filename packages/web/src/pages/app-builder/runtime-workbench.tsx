import { createElement } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Banner, Button, Empty, Modal, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import { RefreshCw } from 'lucide-react';
import {
  APP_BUILDER_WORKBENCH_AGGREGATION_LABELS,
  type AppBuilderPage,
  type AppBuilderRuntime,
  type AppBuilderWorkbenchChartData,
  type AppBuilderWorkbenchMetricData,
  type AppBuilderWorkbenchTodoItem,
  type AppBuilderWorkbenchTodosData,
  type AppBuilderWorkbenchWidget,
} from '@zenith/shared/app-builder';
import {
  BarChart,
  ChartCard,
  PieChart,
  chartOptions,
  makeBarSpec,
  makePieSpec,
  useChartPalette,
} from '@/components/charts';
import { StatCard } from '@/components/charts/StatCard';
import { ExclusiveHotkeyScope } from '@/components/ExclusiveHotkeyScope';
import { useAppBuilderWorkbench, useDecideAppBuilderChange } from '@/hooks/queries/app-builder';
import { confirmDanger } from '@/utils/confirm';
import { formatWorkbenchMetricValue, resolveLedgerRecordTarget } from './runtime-workbench-utils';
import type { RuntimeOpenPage } from './runtime-navigation';

export interface RuntimeWorkbenchProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly page: AppBuilderPage;
  readonly preview: boolean;
  readonly onOpenPage: RuntimeOpenPage;
}

function workbenchWidgetKey(widget: AppBuilderWorkbenchWidget): string {
  return widget.key;
}

function previewWidgets(page: AppBuilderPage): AppBuilderWorkbenchWidget[] {
  return page.workbench?.widgets ?? [];
}

function MetricWidget({ data }: Readonly<{ data: AppBuilderWorkbenchMetricData }>) {
  const sub = data.fieldLabel
    ? `${APP_BUILDER_WORKBENCH_AGGREGATION_LABELS[data.aggregation]} · ${data.fieldLabel}`
    : APP_BUILDER_WORKBENCH_AGGREGATION_LABELS[data.aggregation];
  return (
    <div className="app-builder-workbench-metric">
      <StatCard title={data.title} value={formatWorkbenchMetricValue(data.value)} sub={sub} />
    </div>
  );
}

function ChartWidget({ data }: Readonly<{ data: AppBuilderWorkbenchChartData }>) {
  const palette = useChartPalette();
  const chartData = data.items.map((item) => ({ category: item.label, value: item.value }));
  const metricLabel = data.fieldLabel
    ? `${APP_BUILDER_WORKBENCH_AGGREGATION_LABELS[data.aggregation]} ${data.fieldLabel}`
    : `${APP_BUILDER_WORKBENCH_AGGREGATION_LABELS[data.aggregation]}（${data.groupByLabel}）`;
  const barSpec = makeBarSpec({
    data: chartData,
    xField: 'category',
    series: [{ field: 'value', name: metricLabel }],
    palette,
  });
  const pieSpec = makePieSpec({
    data: chartData,
    categoryField: 'category',
    valueField: 'value',
    palette,
    valueFormatter: (value) => formatWorkbenchMetricValue(value),
  });
  return (
    <ChartCard
      title={data.title}
      extra={
        <Typography.Text type="tertiary" size="small">
          按 {data.groupByLabel} · {metricLabel}
        </Typography.Text>
      }
      empty={data.items.length === 0 ? '暂无统计数据' : null}
    >
      {data.chartType === 'pie' ? (
        <PieChart {...pieSpec} options={chartOptions} height={240} />
      ) : (
        <BarChart {...barSpec} options={chartOptions} height={240} />
      )}
    </ChartCard>
  );
}

function TodoWidget({
  appId,
  runtime,
  title,
  data,
  preview,
  onOpenPage,
  onRefetch,
  refreshing,
}: Readonly<{
  appId: number;
  runtime: AppBuilderRuntime;
  title: string;
  data?: AppBuilderWorkbenchTodosData;
  preview: boolean;
  onOpenPage: RuntimeOpenPage;
  onRefetch: () => void;
  refreshing: boolean;
}>) {
  const navigate = useNavigate();
  const decide = useDecideAppBuilderChange();

  const openTodo = (item: AppBuilderWorkbenchTodoItem) => {
    if (item.kind === 'workflow' && item.workflowInstanceId) {
      void navigate({ to: '/workflow/instance/$id', params: { id: String(item.workflowInstanceId) } });
      return;
    }
    const target = resolveLedgerRecordTarget(runtime, item.model);
    if (!target) {
      Toast.info('当前角色没有可打开的记录页面');
      return;
    }
    if (target.fallback) Toast.info('应用未配置该模型的详情页，已打开列表页内置记录视图');
    onOpenPage(target.pageKey, { recordId: item.recordId });
  };

  const runDecision = (item: AppBuilderWorkbenchTodoItem, decision: 'approve' | 'reject') => {
    const submit = async () => {
      const result = await decide.mutateAsync({
        params: { id: appId, changeId: item.changeId },
        body: { decision, expectedRevision: item.revision },
      });
      if (result.change.status === 'conflict') {
        Toast.warning('变更发生冲突，业务记录未更新');
      } else {
        Toast.success(decision === 'approve' ? '已通过变更' : '已驳回变更');
      }
    };
    if (decision === 'approve') {
      Modal.confirm({
        title: '通过变更',
        content: createElement(
          ExclusiveHotkeyScope,
          null,
          `确认通过 ${item.modelLabel || item.model} #${item.recordId} 的「${item.actionLabel || item.action}」变更？`,
        ),
        onOk: submit,
      });
      return;
    }
    confirmDanger({
      title: '驳回变更',
      content: `${item.modelLabel || item.model} #${item.recordId} 的「${item.actionLabel || item.action}」变更将被驳回`,
      okText: '驳回',
      onOk: submit,
    });
  };

  return (
    <section className="zx-panel app-builder-workbench-panel">
      <div className="app-builder-section-head">
        <h3 className="app-builder-section-title">
          {title}
          {!preview && data && <Tag size="small">{data.items.length}</Tag>}
        </h3>
        {!preview && (
          <Button
            size="small"
            theme="borderless"
            icon={<RefreshCw size={14} />}
            loading={refreshing}
            onClick={onRefetch}
          >
            刷新
          </Button>
        )}
      </div>
      {preview ? (
        <Typography.Text type="tertiary" size="small">
          预览模式不加载待办与业务数据。
        </Typography.Text>
      ) : !data || data.items.length === 0 ? (
        <Empty description="暂无待办" />
      ) : (
        <ul className="app-builder-todo-list">
          {data.items.map((item) => {
            const deciding = decide.isPending && decide.variables?.params.changeId === item.changeId;
            return (
              <li key={item.id} className="app-builder-todo-item">
                <div className="app-builder-todo-item__main">
                  <Button theme="borderless" className="app-builder-todo-item__title" onClick={() => openTodo(item)}>
                    {item.title}
                  </Button>
                  <div className="app-builder-todo-item__meta">
                    <Tag size="small" color={item.kind === 'ledger' ? 'blue' : 'purple'}>
                      {item.kind === 'ledger' ? '台账审批' : '流程审批'}
                    </Tag>
                    {item.kind === 'workflow' && item.subtitle && <span>{item.subtitle}</span>}
                    <span>{item.createdAt}</span>
                  </div>
                </div>
                <div className="app-builder-todo-item__actions">
                  {item.kind === 'ledger' && (
                    <>
                      <Button
                        size="small"
                        loading={deciding}
                        disabled={deciding}
                        onClick={() => runDecision(item, 'approve')}
                      >
                        通过
                      </Button>
                      <Button
                        size="small"
                        type="danger"
                        disabled={deciding}
                        onClick={() => runDecision(item, 'reject')}
                      >
                        驳回
                      </Button>
                    </>
                  )}
                  <Button size="small" theme="light" onClick={() => openTodo(item)}>
                    {item.kind === 'workflow' ? '去办理' : '查看'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function RuntimeWorkbench({
  appId,
  runtime,
  page,
  preview,
  onOpenPage,
}: Readonly<RuntimeWorkbenchProps>) {
  const query = useAppBuilderWorkbench(appId, page.key, !preview);
  const widgets = previewWidgets(page);
  if (!widgets.length) return <Empty description="当前工作台没有可用的组件" />;

  if (preview) {
    return (
      <div className="app-builder-workbench-grid">
        {widgets.map((widget) => (
          <div
            key={workbenchWidgetKey(widget)}
            className={`app-builder-workbench-widget app-builder-workbench-widget--${widget.width ?? (widget.kind === 'todos' ? 'full' : 'half')}`}
          >
            {widget.kind === 'metric' ? (
              <div className="zx-panel app-builder-workbench-panel">
                <StatCard title={widget.title} value="—" sub="预览模式不加载业务数据" />
              </div>
            ) : widget.kind === 'chart' ? (
              <ChartCard title={widget.title} empty="预览模式不加载业务数据">
                <div />
              </ChartCard>
            ) : (
              <TodoWidget
                appId={appId}
                runtime={runtime}
                title={widget.title}
                preview
                onOpenPage={onOpenPage}
                onRefetch={() => undefined}
                refreshing={false}
              />
            )}
          </div>
        ))}
      </div>
    );
  }

  if (query.isLoading && !query.data) {
    return (
      <div className="zx-panel app-builder-workbench-panel">
        <Typography.Text type="tertiary">正在加载工作台数据…</Typography.Text>
      </div>
    );
  }
  if (query.isError && !query.data) {
    return <Banner type="danger" closeIcon={null} description="工作台数据加载失败，请稍后重试" />;
  }
  const dataWidgets = query.data?.widgets ?? [];
  if (dataWidgets.length === 0) return <Empty description="当前角色没有可查看的工作台组件" />;
  return (
    <div className="app-builder-workbench-grid">
      {dataWidgets.map((data) => (
        <div key={data.key} className={`app-builder-workbench-widget app-builder-workbench-widget--${data.width}`}>
          {data.kind === 'metric' ? (
            <div className="zx-panel app-builder-workbench-panel">
              <MetricWidget data={data} />
            </div>
          ) : data.kind === 'chart' ? (
            <ChartWidget data={data} />
          ) : (
            <TodoWidget
              appId={appId}
              runtime={runtime}
              title={data.title}
              data={data}
              preview={false}
              onOpenPage={onOpenPage}
              onRefetch={() => void query.refetch()}
              refreshing={query.isFetching}
            />
          )}
        </div>
      ))}
    </div>
  );
}
