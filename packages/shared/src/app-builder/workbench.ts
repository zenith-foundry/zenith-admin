import * as z from 'zod';
import {
  APP_BUILDER_WORKBENCH_AGGREGATIONS,
  APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS,
  APP_BUILDER_WORKBENCH_CHART_TYPES,
  APP_BUILDER_WORKBENCH_WIDGET_WIDTHS,
} from './constants';
import { appBuilderKeySchema } from './definition';

/** 工作台单个聚合结果的值；空数据集时可为 null。 */
export const appBuilderWorkbenchMetricDataSchema = z
  .object({
    kind: z.literal('metric'),
    key: appBuilderKeySchema,
    title: z.string(),
    width: z.enum(APP_BUILDER_WORKBENCH_WIDGET_WIDTHS),
    aggregation: z.enum(APP_BUILDER_WORKBENCH_AGGREGATIONS),
    fieldLabel: z.string().nullable(),
    value: z.number().nullable(),
  })
  .meta({ id: 'AppBuilderWorkbenchMetricData' });
export type AppBuilderWorkbenchMetricData = z.infer<typeof appBuilderWorkbenchMetricDataSchema>;

export const appBuilderWorkbenchChartItemSchema = z
  .object({
    label: z.string(),
    value: z.number(),
  })
  .meta({ id: 'AppBuilderWorkbenchChartItem' });
export type AppBuilderWorkbenchChartItem = z.infer<typeof appBuilderWorkbenchChartItemSchema>;

export const appBuilderWorkbenchChartDataSchema = z
  .object({
    kind: z.literal('chart'),
    key: appBuilderKeySchema,
    title: z.string(),
    width: z.enum(APP_BUILDER_WORKBENCH_WIDGET_WIDTHS),
    chartType: z.enum(APP_BUILDER_WORKBENCH_CHART_TYPES),
    aggregation: z.enum(APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS),
    groupByLabel: z.string(),
    fieldLabel: z.string().nullable(),
    items: z.array(appBuilderWorkbenchChartItemSchema),
  })
  .meta({ id: 'AppBuilderWorkbenchChartData' });
export type AppBuilderWorkbenchChartData = z.infer<typeof appBuilderWorkbenchChartDataSchema>;

export const appBuilderWorkbenchTodoItemSchema = z
  .object({
    kind: z.enum(['ledger', 'workflow']),
    id: z.string(),
    title: z.string(),
    subtitle: z.string().optional(),
    changeId: z.int(),
    model: appBuilderKeySchema,
    modelLabel: z.string().optional(),
    recordId: z.int(),
    action: appBuilderKeySchema,
    actionLabel: z.string().optional(),
    revision: z.int(),
    workflowInstanceId: z.int().nullable().optional(),
    workflowTaskId: z.int().nullable().optional(),
    createdAt: z.string(),
  })
  .meta({ id: 'AppBuilderWorkbenchTodoItem' });
export type AppBuilderWorkbenchTodoItem = z.infer<typeof appBuilderWorkbenchTodoItemSchema>;

export const appBuilderWorkbenchTodosDataSchema = z
  .object({
    kind: z.literal('todos'),
    key: appBuilderKeySchema,
    title: z.string(),
    width: z.enum(APP_BUILDER_WORKBENCH_WIDGET_WIDTHS),
    items: z.array(appBuilderWorkbenchTodoItemSchema),
  })
  .meta({ id: 'AppBuilderWorkbenchTodosData' });
export type AppBuilderWorkbenchTodosData = z.infer<typeof appBuilderWorkbenchTodosDataSchema>;

export const appBuilderWorkbenchWidgetDataSchema = z
  .union([appBuilderWorkbenchMetricDataSchema, appBuilderWorkbenchChartDataSchema, appBuilderWorkbenchTodosDataSchema])
  .meta({ id: 'AppBuilderWorkbenchWidgetData' });
export type AppBuilderWorkbenchWidgetData = z.infer<typeof appBuilderWorkbenchWidgetDataSchema>;

export const appBuilderWorkbenchDataSchema = z
  .object({
    appId: z.int(),
    version: z.int().nonnegative(),
    pageKey: appBuilderKeySchema,
    widgets: z.array(appBuilderWorkbenchWidgetDataSchema),
  })
  .meta({ id: 'AppBuilderWorkbenchData' });
export type AppBuilderWorkbenchData = z.infer<typeof appBuilderWorkbenchDataSchema>;
