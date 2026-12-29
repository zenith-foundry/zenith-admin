import { definePermissions } from '../core/permissions';

/** 小程序域权限注册表（code → 权限标签 / 所属页面） */
export const MINIPROGRAM_PERMISSIONS = definePermissions({
  'miniprogram:account:list': { label: '查询', menu: 'MiniProgramAccounts' },
  'miniprogram:account:create': { label: '创建小程序账号', menu: 'MiniProgramAccounts' },
  'miniprogram:account:update': { label: '编辑小程序账号', menu: 'MiniProgramAccounts' },
  'miniprogram:account:delete': { label: '删除小程序账号', menu: 'MiniProgramAccounts' },
  'miniprogram:account:default': { label: '设为默认', menu: 'MiniProgramAccounts' },
  'miniprogram:account:token': { label: '查看密钥与测试连接', menu: 'MiniProgramAccounts' },
  'miniprogram:user:list': { label: '查询', menu: 'MiniProgramUsers' },
  'miniprogram:user:update': { label: '编辑小程序用户', menu: 'MiniProgramUsers' },
  'miniprogram:user:bind': { label: '绑定会员', menu: 'MiniProgramUsers' },
  'miniprogram:qrcode:list': { label: '查询', menu: 'MiniProgramQrcodes' },
  'miniprogram:qrcode:create': { label: '生成小程序码', menu: 'MiniProgramQrcodes' },
  'miniprogram:qrcode:delete': { label: '删除小程序码', menu: 'MiniProgramQrcodes' },
  'miniprogram:subscribe-template:list': { label: '查询', menu: 'MiniProgramSubscribeTemplates' },
  'miniprogram:subscribe-template:create': { label: '新增模板', menu: 'MiniProgramSubscribeTemplates' },
  'miniprogram:subscribe-template:update': { label: '编辑模板', menu: 'MiniProgramSubscribeTemplates' },
  'miniprogram:subscribe-template:delete': { label: '删除模板', menu: 'MiniProgramSubscribeTemplates' },
  'miniprogram:subscribe-template:sync': { label: '同步模板', menu: 'MiniProgramSubscribeTemplates' },
  'miniprogram:subscribe-send:list': { label: '查询', menu: 'MiniProgramSubscribeSends' },
  'miniprogram:subscribe-send:send': { label: '发送订阅消息', menu: 'MiniProgramSubscribeSends' },
  'miniprogram:content:list': { label: '查询', menu: 'MiniProgramContentChecks' },
  'miniprogram:content:check': { label: '发起内容安全检测', menu: 'MiniProgramContentChecks' },
  'miniprogram:kf:list': { label: '查询', menu: 'MiniProgramKfSessions' },
  'miniprogram:kf:reply': { label: '回复客服消息', menu: 'MiniProgramKfSessions' },
  'miniprogram:kf:close': { label: '关闭客服会话', menu: 'MiniProgramKfSessions' },
});
