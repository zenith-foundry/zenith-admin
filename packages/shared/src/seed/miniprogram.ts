import type {
  MiniprogramAccount,
  MiniprogramContentCheck,
  MiniprogramKfSession,
  MiniprogramMessage,
  MiniprogramNotifyBinding,
  MiniprogramPrivacyGuide,
  MiniprogramSubscribeTemplate,
  MiniprogramTester,
  MiniprogramUser,
  MiniprogramVersion,
} from '../miniprogram/contracts';
import { SEED_DATE } from './_base';

// ─── 小程序账号示例（wxdemo 前缀走沙箱，可直接联调） ────────────────────────────

export const SEED_MINIPROGRAM_ACCOUNTS: MiniprogramAccount[] = [
  {
    id: 1,
    name: '演示小程序',
    appId: 'wxdemoapplet0001',
    appSecret: 'DemoMiniProgramSecretReplaceMe',
    originalId: 'gh_demoapplet0001',
    category: 'IT科技-软件服务',
    token: 'zenithminiprogramtoken',
    encodingAesKey: null,
    encryptMode: 'plaintext',
    isDefault: true,
    autoCreateMember: true,
    contentCheckEnabled: true,
    status: 'enabled',
    remark: '初始演示账号，可替换为真实 AppID / AppSecret',
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

// ─── 小程序用户示例 ─────────────────────────────────────────────────────────────

export const SEED_MINIPROGRAM_USERS: MiniprogramUser[] = [
  {
    id: 1,
    accountId: 1,
    openid: 'oDemoMiniUser0000000001',
    unionid: null,
    memberId: null,
    phone: '13800000001',
    nickname: '小程序用户A',
    avatarUrl: null,
    sex: 1,
    city: '深圳',
    province: '广东',
    country: '中国',
    language: 'zh_CN',
    status: 'active',
    remark: null,
    lastLoginAt: SEED_DATE,
    lastActiveAt: SEED_DATE,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 2,
    accountId: 1,
    openid: 'oDemoMiniUser0000000002',
    unionid: null,
    memberId: null,
    phone: '13800000002',
    nickname: '小程序用户B',
    avatarUrl: null,
    sex: 2,
    city: '杭州',
    province: '浙江',
    country: '中国',
    language: 'zh_CN',
    status: 'active',
    remark: null,
    lastLoginAt: SEED_DATE,
    lastActiveAt: SEED_DATE,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

// ─── 订阅消息模板示例 ───────────────────────────────────────────────────────────

export const SEED_MINIPROGRAM_SUBSCRIBE_TEMPLATES: MiniprogramSubscribeTemplate[] = [
  {
    id: 1,
    accountId: 1,
    templateId: 'demo-subscribe-order',
    title: '订单状态通知',
    type: 'once',
    fields: [
      { key: 'character_string1', label: '订单编号' },
      { key: 'phrase2', label: '订单状态' },
      { key: 'time3', label: '下单时间' },
    ],
    status: 'enabled',
    remark: '演示模板：订单状态变更时通知用户',
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 2,
    accountId: 1,
    templateId: 'demo-subscribe-activity',
    title: '活动报名结果通知',
    type: 'once',
    fields: [
      { key: 'thing1', label: '活动名称' },
      { key: 'phrase2', label: '报名结果' },
      { key: 'time3', label: '活动时间' },
    ],
    status: 'enabled',
    remark: '演示模板：活动报名结果通知',
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

// ─── 内容安全检测记录示例 ───────────────────────────────────────────────────────

export const SEED_MINIPROGRAM_CONTENT_CHECKS: MiniprogramContentCheck[] = [
  {
    id: 1,
    accountId: 1,
    openid: 'oDemoMiniUser0000000001',
    scene: 1,
    targetType: 'text',
    content: '演示文本内容安全检测（通过）',
    mediaUrl: null,
    result: 'pass',
    label: 100,
    traceId: null,
    errMsg: null,
    callbackAt: null,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 2,
    accountId: 1,
    openid: 'oDemoMiniUser0000000002',
    scene: 1,
    targetType: 'image',
    content: null,
    mediaUrl: 'https://example.com/demo.png',
    result: 'pending',
    label: null,
    traceId: 'sandbox-trace-demo-1',
    errMsg: null,
    callbackAt: null,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

// ─── 客服会话与消息示例 ─────────────────────────────────────────────────────────

export const SEED_MINIPROGRAM_KF_SESSIONS: MiniprogramKfSession[] = [
  {
    id: 1,
    accountId: 1,
    openid: 'oDemoMiniUser0000000001',
    status: 'open',
    unreadCount: 1,
    lastMessageAt: SEED_DATE,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 2,
    accountId: 1,
    openid: 'oDemoMiniUser0000000002',
    status: 'closed',
    unreadCount: 0,
    lastMessageAt: SEED_DATE,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

export const SEED_MINIPROGRAM_MESSAGES: MiniprogramMessage[] = [
  {
    id: 1,
    accountId: 1,
    sessionId: 1,
    openid: 'oDemoMiniUser0000000001',
    direction: 'in',
    msgType: 'text',
    content: '你好，这个订单什么时候发货？',
    status: 'received',
    errMsg: null,
    createdAt: SEED_DATE,
  },
  {
    id: 2,
    accountId: 1,
    sessionId: 1,
    openid: 'oDemoMiniUser0000000001',
    direction: 'out',
    msgType: 'text',
    content: '您好，订单将在 24 小时内发出。',
    status: 'sent',
    errMsg: null,
    createdAt: SEED_DATE,
  },
  {
    id: 3,
    accountId: 1,
    sessionId: 2,
    openid: 'oDemoMiniUser0000000002',
    direction: 'in',
    msgType: 'text',
    content: '活动怎么报名？',
    status: 'received',
    errMsg: null,
    createdAt: SEED_DATE,
  },
];

// ─── 小程序版本与体验成员示例 ───────────────────────────────────────────────────

export const SEED_MINIPROGRAM_VERSIONS: MiniprogramVersion[] = [
  {
    id: 1,
    accountId: 1,
    version: '1.0.0',
    description: '线上基础版本',
    auditId: 'sandbox-audit-1001',
    auditStatus: 'pass',
    auditReason: null,
    releaseStatus: 'released',
    isOnline: true,
    grayPlan: null,
    submittedAt: SEED_DATE,
    auditedAt: SEED_DATE,
    releasedAt: SEED_DATE,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 2,
    accountId: 1,
    version: '1.1.0',
    description: '待发布版本（订单与订阅消息优化）',
    auditId: 'sandbox-audit-1002',
    auditStatus: 'pass',
    auditReason: null,
    releaseStatus: 'unreleased',
    isOnline: false,
    grayPlan: null,
    submittedAt: SEED_DATE,
    auditedAt: SEED_DATE,
    releasedAt: null,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 3,
    accountId: 1,
    version: '1.2.0',
    description: '开发中版本',
    auditId: null,
    auditStatus: 'none',
    auditReason: null,
    releaseStatus: 'unreleased',
    isOnline: false,
    grayPlan: null,
    submittedAt: null,
    auditedAt: null,
    releasedAt: null,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

export const SEED_MINIPROGRAM_TESTERS: MiniprogramTester[] = [
  {
    id: 1,
    accountId: 1,
    wechatId: 'demo_tester_1',
    remark: '演示体验成员',
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

// ─── 通知中心订阅消息绑定示例 ───────────────────────────────────────────────────

export const SEED_MINIPROGRAM_NOTIFY_BINDINGS: MiniprogramNotifyBinding[] = [
  {
    id: 1,
    accountId: 1,
    eventKey: 'marketing.award.won',
    templateId: 'demo-subscribe-activity',
    page: 'pages/campaign/index',
    miniprogramState: 'formal',
    dataMapping: {
      thing1: '{{campaignName}}',
      phrase2: '{{prizeName}}',
      time3: '{{now}}',
    },
    status: 'enabled',
    remark: '演示：营销活动中奖通过订阅消息通知',
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

// ─── 隐私指引示例 ───────────────────────────────────────────────────────────────

export const SEED_MINIPROGRAM_PRIVACY_GUIDES: MiniprogramPrivacyGuide[] = [
  {
    id: 1,
    accountId: 1,
    version: 1,
    title: '演示小程序隐私保护指引',
    content:
      '我们非常重视您的个人信息保护。本指引说明我们如何收集、使用、存储和保护您的个人信息。\n\n一、信息收集：仅在您主动授权时收集手机号与头像昵称，用于登录和资料展示。\n二、信息使用：不会向第三方出售您的个人信息。\n三、您的权利：您可随时联系客服查询、更正或删除您的个人信息。',
    collectedItems: [
      { key: 'phone', label: '手机号', purpose: '用于会员登录与账号绑定' },
      { key: 'nickname', label: '头像昵称', purpose: '用于展示个人资料' },
    ],
    contactInfo: 'privacy@example.com',
    published: true,
    publishedAt: SEED_DATE,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];
