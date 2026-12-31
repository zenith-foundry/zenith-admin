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

export const APP_BUILDER_ACTION_KINDS = ['update', 'archive'] as const;
export type AppBuilderActionKind = (typeof APP_BUILDER_ACTION_KINDS)[number];

export const APP_BUILDER_FORM_OPERATIONS = ['create', 'edit', 'action'] as const;
export type AppBuilderFormOperation = (typeof APP_BUILDER_FORM_OPERATIONS)[number];

export const APP_BUILDER_PAGE_COMPONENTS = ['list', 'detail', 'form'] as const;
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

export const APP_BUILDER_CHANGE_STATUSES = ['pending', 'applied', 'rejected', 'cancelled', 'conflict'] as const;
export const APP_BUILDER_WORKFLOW_VIEW = 'app-builder/AppBuilderApprovalView';
export const APP_BUILDER_WORKFLOW_BUSINESS_TYPE = 'app_builder.change';
export type AppBuilderChangeStatus = (typeof APP_BUILDER_CHANGE_STATUSES)[number];

export const APP_BUILDER_CHANGE_DECISIONS = ['approve', 'reject'] as const;
export type AppBuilderChangeDecision = (typeof APP_BUILDER_CHANGE_DECISIONS)[number];

export const APP_BUILDER_PACKAGE_FORMAT = 'zenith-app-builder' as const;
export const APP_BUILDER_PACKAGE_VERSION = 1 as const;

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
  actionFields: 100,
  searchLength: 200,
  filtersLength: 8_000,
  exportRecords: 5_000,
} as const;
export const APP_BUILDER_PUBLICATION_TASK = 'app-builder-publication';
