import {
  APP_BUILDER_PACKAGE_FORMAT,
  APP_BUILDER_PACKAGE_VERSION,
  appBuilderPackageSchema,
  type AppBuilderPackage,
} from '@zenith/shared/app-builder';

export function parseAppBuilderPackageText(
  text: string,
): { ok: true; data: AppBuilderPackage } | { ok: false; message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: 'JSON 格式不正确，请检查粘贴内容' };
  }
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    if (record.format !== undefined && record.format !== APP_BUILDER_PACKAGE_FORMAT) {
      return { ok: false, message: '应用包格式标识不正确，请选择应用搭建平台导出的应用包' };
    }
    if (record.version !== undefined && record.version !== APP_BUILDER_PACKAGE_VERSION) {
      return {
        ok: false,
        message: `仅支持应用包 V${APP_BUILDER_PACKAGE_VERSION}，当前文件版本为 ${String(record.version)}，请从当前版本重新导出`,
      };
    }
  }
  const parsed = appBuilderPackageSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.length ? `${first.path.join('.')}：` : '';
    return { ok: false, message: `${path}${first?.message ?? '应用包格式不正确'}` };
  }
  return { ok: true, data: parsed.data };
}
