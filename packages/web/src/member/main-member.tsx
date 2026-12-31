// 平台 API 补齐（非安全上下文），须先于任何业务模块求值
import '../polyfills';
// ⚠️ 必须在最顶部导入，在任何 Semi 组件之前（React 19 兼容）
import '@douyinfe/semi-ui/react19-adapter';
// Semi 基础样式：构建时豁免了 semi barrel 的副作用标记（见 vite.config.ts treeshake），
// 其内联的 base.css 会被摇树裁剪，故在入口显式引入
import '@douyinfe/semi-ui/lib/es/_base/base.css';
import { createRoot } from 'react-dom/client';
import { MEMBER_TOKEN_KEY } from '@zenith/shared/core';
import { scheduleTrackerInit } from '@/lib/tracker-boot';
import { getAccessToken } from '@/utils/auth-session';
import { initWebTelemetry } from '@/lib/telemetry';
import { installChunkReloadRecovery } from '@/lib/chunk-reload';
import MemberApp from './App-member';
import '../styles/global.css';
import './styles/member.css';
import { initMemberTheme } from './hooks/useMemberTheme';
import { hasMemberAnalyticsConsent } from './hooks/useAnalyticsConsent';

// 提前应用主题色，避免页面闪烁
initMemberTheme();

function bootstrap() {
  installChunkReloadRecovery('member');
  void initWebTelemetry({ entry: 'member', captureGlobalErrors: true });
  scheduleTrackerInit({
    tokenKey: MEMBER_TOKEN_KEY,
    tokenProvider: () => getAccessToken(MEMBER_TOKEN_KEY),
    source: 'web_member',
    appId: 'member',
    rootSelector: '#member-root',
    consentProvider: hasMemberAnalyticsConsent,
  });
  createRoot(document.getElementById('member-root')!).render(<MemberApp />);
}

bootstrap();
