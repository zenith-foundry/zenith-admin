import { definePermissions } from '../core/permissions';

/** 应用搭建域权限注册表：设计管理、运行时访问与审计分别授权，各有独立页面入口。 */
export const APP_BUILDER_PERMISSIONS = definePermissions({
  'app-builder:design:manage': { label: '管理应用搭建', menu: 'AppBuilder' },
  'app-builder:runtime:access': { label: '访问应用运行时', menu: 'AppBuilderRuntime' },
  'app-builder:audit:read': { label: '查看应用审计', menu: 'AppBuilder' },
});
