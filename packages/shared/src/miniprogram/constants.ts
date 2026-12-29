import { createLabelOptions, createLabelOptionsFromMap } from '../core/enum-options';

// ─── 小程序账号 ───────────────────────────────────────────────────────────────

export const MINIPROGRAM_ENCRYPT_MODES = ['plaintext', 'compatible', 'safe'] as const;

export type MiniprogramEncryptMode = (typeof MINIPROGRAM_ENCRYPT_MODES)[number];

export const MINIPROGRAM_ENCRYPT_MODE_LABELS: Record<MiniprogramEncryptMode, string> = {
  plaintext: '明文模式',
  compatible: '兼容模式',
  safe: '安全模式',
};

export const MINIPROGRAM_ENCRYPT_MODE_OPTIONS: Array<{ value: MiniprogramEncryptMode; label: string }> =
  createLabelOptions(MINIPROGRAM_ENCRYPT_MODES, MINIPROGRAM_ENCRYPT_MODE_LABELS);

// ─── 小程序用户 ───────────────────────────────────────────────────────────────

export const MINIPROGRAM_USER_STATUSES = ['active', 'blacklisted'] as const;

export type MiniprogramUserStatus = (typeof MINIPROGRAM_USER_STATUSES)[number];

export const MINIPROGRAM_USER_STATUS_LABELS: Record<MiniprogramUserStatus, string> = {
  active: '正常',
  blacklisted: '已拉黑',
};

export const MINIPROGRAM_USER_STATUS_OPTIONS: Array<{ value: MiniprogramUserStatus; label: string }> =
  createLabelOptions(MINIPROGRAM_USER_STATUSES, MINIPROGRAM_USER_STATUS_LABELS);

// ─── 小程序码 ─────────────────────────────────────────────────────────────────

export const MINIPROGRAM_QRCODE_ENVS = ['release', 'trial', 'develop'] as const;

export type MiniprogramQrcodeEnv = (typeof MINIPROGRAM_QRCODE_ENVS)[number];

export const MINIPROGRAM_QRCODE_ENV_LABELS: Record<MiniprogramQrcodeEnv, string> = {
  release: '正式版',
  trial: '体验版',
  develop: '开发版',
};

export const MINIPROGRAM_QRCODE_ENV_OPTIONS: Array<{ value: MiniprogramQrcodeEnv; label: string }> = createLabelOptions(
  MINIPROGRAM_QRCODE_ENVS,
  MINIPROGRAM_QRCODE_ENV_LABELS,
);

// ─── 订阅消息 ─────────────────────────────────────────────────────────────────

export const MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES = ['once', 'longterm'] as const;

export type MiniprogramSubscribeTemplateType = (typeof MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES)[number];

export const MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_LABELS: Record<MiniprogramSubscribeTemplateType, string> = {
  once: '一次性订阅',
  longterm: '长期订阅',
};

export const MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_OPTIONS: Array<{
  value: MiniprogramSubscribeTemplateType;
  label: string;
}> = createLabelOptions(MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPES, MINIPROGRAM_SUBSCRIBE_TEMPLATE_TYPE_LABELS);

export const MINIPROGRAM_SUBSCRIBE_SEND_STATUSES = ['success', 'failed', 'pending'] as const;

export type MiniprogramSubscribeSendStatus = (typeof MINIPROGRAM_SUBSCRIBE_SEND_STATUSES)[number];

export const MINIPROGRAM_SUBSCRIBE_SEND_STATUS_LABELS: Record<MiniprogramSubscribeSendStatus, string> = {
  pending: '待确认',
  success: '发送成功',
  failed: '发送失败',
};

export const MINIPROGRAM_SUBSCRIBE_SEND_STATUS_OPTIONS: Array<{
  value: MiniprogramSubscribeSendStatus;
  label: string;
}> = createLabelOptions(MINIPROGRAM_SUBSCRIBE_SEND_STATUSES, MINIPROGRAM_SUBSCRIBE_SEND_STATUS_LABELS);

// ─── 内容安全 ─────────────────────────────────────────────────────────────────

export const MINIPROGRAM_CONTENT_CHECK_TARGET_TYPES = ['text', 'image', 'audio', 'video'] as const;

export type MiniprogramContentCheckTargetType = (typeof MINIPROGRAM_CONTENT_CHECK_TARGET_TYPES)[number];

export const MINIPROGRAM_CONTENT_CHECK_TARGET_LABELS: Record<MiniprogramContentCheckTargetType, string> = {
  text: '文本',
  image: '图片',
  audio: '音频',
  video: '视频',
};

export const MINIPROGRAM_CONTENT_CHECK_TARGET_OPTIONS: Array<{
  value: MiniprogramContentCheckTargetType;
  label: string;
}> = createLabelOptions(MINIPROGRAM_CONTENT_CHECK_TARGET_TYPES, MINIPROGRAM_CONTENT_CHECK_TARGET_LABELS);

export const MINIPROGRAM_CONTENT_CHECK_RESULTS = ['pending', 'pass', 'review', 'risky', 'failed'] as const;

export type MiniprogramContentCheckResult = (typeof MINIPROGRAM_CONTENT_CHECK_RESULTS)[number];

export const MINIPROGRAM_CONTENT_CHECK_RESULT_LABELS: Record<MiniprogramContentCheckResult, string> = {
  pending: '检测中',
  pass: '通过',
  review: '需人工复核',
  risky: '违规',
  failed: '检测失败',
};

export const MINIPROGRAM_CONTENT_CHECK_RESULT_OPTIONS: Array<{
  value: MiniprogramContentCheckResult;
  label: string;
}> = createLabelOptions(MINIPROGRAM_CONTENT_CHECK_RESULTS, MINIPROGRAM_CONTENT_CHECK_RESULT_LABELS);

// ─── 客服会话 ─────────────────────────────────────────────────────────────────

export const MINIPROGRAM_KF_SESSION_STATUSES = ['open', 'closed'] as const;

export type MiniprogramKfSessionStatus = (typeof MINIPROGRAM_KF_SESSION_STATUSES)[number];

export const MINIPROGRAM_KF_SESSION_STATUS_LABELS: Record<MiniprogramKfSessionStatus, string> = {
  open: '进行中',
  closed: '已关闭',
};

export const MINIPROGRAM_KF_SESSION_STATUS_OPTIONS: Array<{ value: MiniprogramKfSessionStatus; label: string }> =
  createLabelOptions(MINIPROGRAM_KF_SESSION_STATUSES, MINIPROGRAM_KF_SESSION_STATUS_LABELS);

export const MINIPROGRAM_MESSAGE_DIRECTIONS = ['in', 'out'] as const;

export type MiniprogramMessageDirection = (typeof MINIPROGRAM_MESSAGE_DIRECTIONS)[number];

export const MINIPROGRAM_MESSAGE_DIRECTION_LABELS: Record<MiniprogramMessageDirection, string> = {
  in: '用户消息',
  out: '客服回复',
};

export const MINIPROGRAM_MESSAGE_TYPES = ['text', 'image', 'event'] as const;

export type MiniprogramMessageType = (typeof MINIPROGRAM_MESSAGE_TYPES)[number];

export const MINIPROGRAM_MESSAGE_TYPE_LABELS: Record<MiniprogramMessageType, string> = {
  text: '文本',
  image: '图片',
  event: '事件',
};

/** 订阅消息跳转的小程序版本（微信 miniprogram_state） */
export const MINIPROGRAM_SUBSCRIBE_STATES = ['developer', 'trial', 'formal'] as const;

export type MiniprogramSubscribeState = (typeof MINIPROGRAM_SUBSCRIBE_STATES)[number];

export const MINIPROGRAM_SUBSCRIBE_STATE_LABELS: Record<MiniprogramSubscribeState, string> = {
  developer: '开发版',
  trial: '体验版',
  formal: '正式版',
};

export const MINIPROGRAM_SUBSCRIBE_STATE_OPTIONS: Array<{ value: MiniprogramSubscribeState; label: string }> =
  createLabelOptions(MINIPROGRAM_SUBSCRIBE_STATES, MINIPROGRAM_SUBSCRIBE_STATE_LABELS);

// ─── 版本管理 ─────────────────────────────────────────────────────────────────

export const MINIPROGRAM_AUDIT_STATUSES = ['none', 'auditing', 'pass', 'reject', 'cancelled'] as const;

export type MiniprogramAuditStatus = (typeof MINIPROGRAM_AUDIT_STATUSES)[number];

export const MINIPROGRAM_AUDIT_STATUS_LABELS: Record<MiniprogramAuditStatus, string> = {
  none: '未提审',
  auditing: '审核中',
  pass: '审核通过',
  reject: '审核驳回',
  cancelled: '已撤回',
};

export const MINIPROGRAM_AUDIT_STATUS_OPTIONS: Array<{ value: MiniprogramAuditStatus; label: string }> =
  createLabelOptions(MINIPROGRAM_AUDIT_STATUSES, MINIPROGRAM_AUDIT_STATUS_LABELS);

export const MINIPROGRAM_RELEASE_STATUSES = ['unreleased', 'released', 'gray', 'rolled_back'] as const;

export type MiniprogramReleaseStatus = (typeof MINIPROGRAM_RELEASE_STATUSES)[number];

export const MINIPROGRAM_RELEASE_STATUS_LABELS: Record<MiniprogramReleaseStatus, string> = {
  unreleased: '未发布',
  released: '已发布',
  gray: '灰度发布中',
  rolled_back: '已回退',
};

export const MINIPROGRAM_RELEASE_STATUS_OPTIONS: Array<{ value: MiniprogramReleaseStatus; label: string }> =
  createLabelOptions(MINIPROGRAM_RELEASE_STATUSES, MINIPROGRAM_RELEASE_STATUS_LABELS);

// 保证从常量模块可派生枚举标签映射（给需要按 label 反查的场景留出口）
export const MINIPROGRAM_LABEL_MAP_HELPERS = createLabelOptionsFromMap;
