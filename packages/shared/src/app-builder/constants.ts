export const APP_BUILDER_KEY_MAX_LENGTH = 32;
export const APP_BUILDER_LABEL_MAX_LENGTH = 100;
export const APP_BUILDER_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const APP_BUILDER_DEFINITION_VERSION = 2 as const;

export const APP_BUILDER_FIELD_TYPES = ['text', 'integer', 'decimal', 'boolean', 'date', 'enum', 'relation'] as const;
export type AppBuilderFieldType = (typeof APP_BUILDER_FIELD_TYPES)[number];

export const APP_BUILDER_VIEW_SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type AppBuilderViewSortDirection = (typeof APP_BUILDER_VIEW_SORT_DIRECTIONS)[number];

export const APP_BUILDER_POLICY_SCOPES = ['all', 'own', 'department'] as const;
export type AppBuilderPolicyScope = (typeof APP_BUILDER_POLICY_SCOPES)[number];

export const APP_BUILDER_POLICY_OPERATIONS = ['read', 'create', 'update', 'archive', 'export', 'approve'] as const;
export type AppBuilderPolicyOperation = (typeof APP_BUILDER_POLICY_OPERATIONS)[number];

export const APP_BUILDER_ACTION_MODES = ['immediate', 'ledger', 'workflow'] as const;
export type AppBuilderActionMode = (typeof APP_BUILDER_ACTION_MODES)[number];

export const APP_BUILDER_ACTION_INPUT_TYPES = [
  'text',
  'integer',
  'decimal',
  'boolean',
  'date',
  'enum',
  'record',
] as const;
export type AppBuilderActionInputType = (typeof APP_BUILDER_ACTION_INPUT_TYPES)[number];

export const APP_BUILDER_ACTION_STEP_KINDS = ['create', 'update', 'archive', 'relate'] as const;
export type AppBuilderActionStepKind = (typeof APP_BUILDER_ACTION_STEP_KINDS)[number];

export const APP_BUILDER_ACTION_CONDITION_SOURCES = ['input', 'main_field'] as const;
export type AppBuilderActionConditionSource = (typeof APP_BUILDER_ACTION_CONDITION_SOURCES)[number];

export const APP_BUILDER_ACTION_CONDITION_OPERATORS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'not_in',
  'contains',
  'is_empty',
  'is_not_empty',
] as const;
export type AppBuilderActionConditionOperator = (typeof APP_BUILDER_ACTION_CONDITION_OPERATORS)[number];

export const APP_BUILDER_ACTION_VALUE_KINDS = ['literal', 'input', 'main_field'] as const;
export type AppBuilderActionValueKind = (typeof APP_BUILDER_ACTION_VALUE_KINDS)[number];

export const APP_BUILDER_ACTION_RECORD_REF_KINDS = ['main', 'input', 'step'] as const;
export type AppBuilderActionRecordRefKind = (typeof APP_BUILDER_ACTION_RECORD_REF_KINDS)[number];

export const APP_BUILDER_FORM_OPERATIONS = ['create', 'edit', 'action'] as const;
export type AppBuilderFormOperation = (typeof APP_BUILDER_FORM_OPERATIONS)[number];

export const APP_BUILDER_PAGE_COMPONENTS = ['list', 'detail', 'form', 'workbench'] as const;
export type AppBuilderPageComponent = (typeof APP_BUILDER_PAGE_COMPONENTS)[number];

export const APP_BUILDER_PAGE_PARAM_TYPES = [
  'text',
  'integer',
  'decimal',
  'boolean',
  'date',
  'enum',
  'record',
] as const;
export type AppBuilderPageParamType = (typeof APP_BUILDER_PAGE_PARAM_TYPES)[number];

export const APP_BUILDER_RELATED_CREATE_SUCCESS_MODES = ['refresh', 'detail'] as const;
export type AppBuilderRelatedCreateSuccessMode = (typeof APP_BUILDER_RELATED_CREATE_SUCCESS_MODES)[number];

export const APP_BUILDER_WORKBENCH_WIDGET_KINDS = ['metric', 'chart', 'todos'] as const;
export type AppBuilderWorkbenchWidgetKind = (typeof APP_BUILDER_WORKBENCH_WIDGET_KINDS)[number];

export const APP_BUILDER_WORKBENCH_AGGREGATIONS = ['count', 'sum', 'avg', 'min', 'max'] as const;
export type AppBuilderWorkbenchAggregation = (typeof APP_BUILDER_WORKBENCH_AGGREGATIONS)[number];

export const APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS = ['count', 'sum', 'avg'] as const;
export type AppBuilderWorkbenchChartAggregation = (typeof APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS)[number];

export const APP_BUILDER_WORKBENCH_CHART_TYPES = ['bar', 'pie'] as const;
export type AppBuilderWorkbenchChartType = (typeof APP_BUILDER_WORKBENCH_CHART_TYPES)[number];

export const APP_BUILDER_WORKBENCH_WIDGET_WIDTHS = ['half', 'full'] as const;
export type AppBuilderWorkbenchWidgetWidth = (typeof APP_BUILDER_WORKBENCH_WIDGET_WIDTHS)[number];

export const APP_BUILDER_WORKBENCH_TODO_SOURCES = ['all', 'ledger', 'workflow'] as const;
export type AppBuilderWorkbenchTodoSource = (typeof APP_BUILDER_WORKBENCH_TODO_SOURCES)[number];

export const APP_BUILDER_WORKBENCH_GROUPABLE_FIELD_TYPES = ['text', 'enum', 'boolean', 'date', 'integer'] as const;

export const APP_BUILDER_WORKBENCH_AGGREGATION_LABELS: Record<AppBuilderWorkbenchAggregation, string> = {
  count: '记录数',
  sum: '求和',
  avg: '平均值',
  min: '最小值',
  max: '最大值',
};

export const APP_BUILDER_WORKBENCH_CHART_TYPE_LABELS: Record<AppBuilderWorkbenchChartType, string> = {
  bar: '柱状图',
  pie: '饼图',
};

export const APP_BUILDER_WORKBENCH_WIDTH_LABELS: Record<AppBuilderWorkbenchWidgetWidth, string> = {
  half: '半宽',
  full: '整行',
};

export const APP_BUILDER_WORKBENCH_TODO_SOURCE_LABELS: Record<AppBuilderWorkbenchTodoSource, string> = {
  all: '全部待办',
  ledger: '仅台账审批',
  workflow: '仅流程任务',
};

export const APP_BUILDER_CHANGE_STATUSES = ['pending', 'applied', 'rejected', 'cancelled', 'conflict'] as const;
export const APP_BUILDER_WORKFLOW_VIEW = 'app-builder/AppBuilderApprovalView';
export const APP_BUILDER_WORKFLOW_BUSINESS_TYPE = 'app_builder.change';
export type AppBuilderChangeStatus = (typeof APP_BUILDER_CHANGE_STATUSES)[number];

export const APP_BUILDER_CHANGE_DECISIONS = ['approve', 'reject'] as const;
export type AppBuilderChangeDecision = (typeof APP_BUILDER_CHANGE_DECISIONS)[number];

export const APP_BUILDER_PACKAGE_FORMAT = 'zenith-app-builder' as const;
export const APP_BUILDER_PACKAGE_VERSION = 2 as const;

export const APP_BUILDER_LIMITS = {
  models: 50,
  fieldsPerModel: 100,
  viewsPerModel: 50,
  policiesPerModel: 100,
  actionsPerModel: 50,
  forms: 100,
  formFields: 100,
  pages: 100,
  navigation: 100,
  roleEntries: 100,
  workbenchWidgets: 24,
  pageActionForms: 20,
  pageParams: 20,
  pageParamBindings: 20,
  relatedLists: 20,
  enumOptions: 64,
  optionLength: 64,
  viewColumns: 100,
  viewFilters: 100,
  policyOperations: APP_BUILDER_POLICY_OPERATIONS.length,
  policyFields: 100,
  actionInputs: 30,
  actionSteps: 30,
  actionConditions: 12,
  actionValues: 100,
  searchLength: 200,
  filtersLength: 8_000,
  exportRecords: 5_000,
  workbenchChartGroups: 12,
  workbenchTodos: 50,
} as const;
export const APP_BUILDER_PUBLICATION_TASK = 'app-builder-publication';
