import {
  miniprogramAccountContract,
  miniprogramCallbackContract,
  miniprogramContentCheckContract,
  miniprogramKfSessionContract,
  miniprogramMemberNotificationContract,
  miniprogramNotifyBindingContract,
  miniprogramPrivacyGuideContract,
  miniprogramPublicContract,
  miniprogramQrcodeContract,
  miniprogramStatsContract,
  miniprogramSubscribeSendContract,
  miniprogramSubscribeTemplateContract,
  miniprogramTesterContract,
  miniprogramUserContract,
  miniprogramVersionContract,
} from '@zenith/shared/miniprogram';
import { defineRouteDomain } from '../_kit';
import miniprogramAccountsRoutes from './miniprogram-accounts';
import miniprogramCallbackRoutes from './miniprogram-callback';
import miniprogramContentChecksRoutes from './miniprogram-content-checks';
import miniprogramKfSessionsRoutes from './miniprogram-kf-sessions';
import miniprogramMemberNotificationsRoutes from './miniprogram-member-notifications';
import miniprogramNotifyBindingsRoutes from './miniprogram-notify-bindings';
import miniprogramPrivacyGuidesRoutes from './miniprogram-privacy-guides';
import miniprogramPublicRoutes from './miniprogram-public';
import miniprogramQrcodesRoutes from './miniprogram-qrcodes';
import miniprogramStatsRoutes from './miniprogram-stats';
import miniprogramSubscribeSendsRoutes from './miniprogram-subscribe-sends';
import miniprogramSubscribeTemplatesRoutes from './miniprogram-subscribe-templates';
import miniprogramTestersRoutes from './miniprogram-testers';
import miniprogramUsersRoutes from './miniprogram-users';
import miniprogramVersionsRoutes from './miniprogram-versions';

export default defineRouteDomain({
  name: 'miniprogram',
  licensing: { feature: 'miniprogram' },
  mounts: () => [
    [
      miniprogramCallbackContract.basePath,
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
    [miniprogramMemberNotificationContract.basePath, miniprogramMemberNotificationsRoutes, { feature: 'miniprogram' }],
    [miniprogramVersionContract.basePath, miniprogramVersionsRoutes, { feature: 'miniprogram' }],
    [miniprogramTesterContract.basePath, miniprogramTestersRoutes, { feature: 'miniprogram' }],
    [miniprogramNotifyBindingContract.basePath, miniprogramNotifyBindingsRoutes, { feature: 'miniprogram' }],
    [miniprogramStatsContract.basePath, miniprogramStatsRoutes, { feature: 'miniprogram' }],
    [miniprogramPrivacyGuideContract.basePath, miniprogramPrivacyGuidesRoutes, { feature: 'miniprogram' }],
  ],
});
