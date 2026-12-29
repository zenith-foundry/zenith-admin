import type { MiniprogramAccount, MiniprogramSubscribeTemplate, MiniprogramUser } from '../miniprogram/contracts';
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
