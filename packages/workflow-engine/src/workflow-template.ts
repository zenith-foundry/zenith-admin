/**
 * 占位符渲染：`{{form.字段}}` 取表单标量值（空值 / 对象渲染为空串），
 * `{{instanceId}}` / `{{nodeKey}}` / `{{error}}` 等取 extras。反向动作与触发器节点的请求体 / 收件人共用同一口径；
 * URL 请走 `workflow-outbound.renderUrlTemplate`（占位值需百分号编码）。
 */
export function renderWorkflowTemplate(
  template: string,
  formData: Record<string, unknown>,
  extras: Record<string, string> = {},
): string {
  return template
    .replace(/\{\{form\.([^}]+)\}\}/g, (_, key: string) => {
      const v = formData[key.trim()];
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint')
        return String(v);
      return '';
    })
    .replace(/\{\{([a-zA-Z_]\w*)\}\}/g, (_, key: string) => extras[key] ?? '');
}
