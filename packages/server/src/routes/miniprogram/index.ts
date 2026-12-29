import {
  miniprogramAccountContract,
  miniprogramContentCheckContract,
  miniprogramKfSessionContract,
  miniprogramPublicContract,
  miniprogramQrcodeContract,
  miniprogramSubscribeSendContract,
  miniprogramSubscribeTemplateContract,
  miniprogramUserContract,
} from '@zenith/shared/miniprogram';
import { defineRouteDomain } from '../_kit';
import miniprogramAccountsRoutes from './miniprogram-accounts';
import miniprogramCallbackRoutes from './miniprogram-callback';
import miniprogramContentChecksRoutes from './miniprogram-content-checks';
import miniprogramKfSessionsRoutes from './miniprogram-kf-sessions';
import miniprogramPublicRoutes from './miniprogram-public';
import miniprogramQrcodesRoutes from './miniprogram-qrcodes';
import miniprogramSubscribeSendsRoutes from './miniprogram-subscribe-sends';
import miniprogramSubscribeTemplatesRoutes from './miniprogram-subscribe-templates';
import miniprogramUsersRoutes from './miniprogram-users';

export default defineRouteDomain({
  name: 'miniprogram',
  licensing: { feature: 'miniprogram' },
  mounts: () => [
    [
      '/api/public/miniprogram/callback',
      miniprogramCallbackRoutes,
      { licenseExempt: '微信小程序消息推送回调，需保持公开可访问' },
    ],
    [
      miniprogramPublicContract.basePath,
      miniprogramPublicRoutes,
      { licenseExempt: '小程序登录与订阅授权上报公开入口' },
    ],
    [miniprogramAccountContract.basePath, miniprogramAccountsRoutes, { feature: 'miniprogram' }],
    [miniprogramUserContract.basePath, miniprogramUsersRoutes, { feature: 'miniprogram' }],
    [miniprogramQrcodeContract.basePath, miniprogramQrcodesRoutes, { feature: 'miniprogram' }],
    [miniprogramSubscribeTemplateContract.basePath, miniprogramSubscribeTemplatesRoutes, { feature: 'miniprogram' }],
    [miniprogramSubscribeSendContract.basePath, miniprogramSubscribeSendsRoutes, { feature: 'miniprogram' }],
    [miniprogramContentCheckContract.basePath, miniprogramContentChecksRoutes, { feature: 'miniprogram' }],
    [miniprogramKfSessionContract.basePath, miniprogramKfSessionsRoutes, { feature: 'miniprogram' }],
  ],
});
