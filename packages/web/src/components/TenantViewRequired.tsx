import { Select, Typography } from '@douyinfe/semi-ui';
import { Building2 } from 'lucide-react';
import { useTenantSwitch } from '@/layouts/admin/useTenantSwitch';

/** 平台管理员处于平台视角时，租户自助页面展示的引导态，避免直接请求租户接口触发错误提示。 */
export default function TenantViewRequired({
  description = '当前处于平台视角，订阅与账单数据按租户隔离。选择一个租户后，即可查看该租户的订阅、套餐与账单。',
}: Readonly<{ description?: string }>) {
  const { tenantList, handleSwitchTenant } = useTenantSwitch(true, null);

  return (
    <div
      className="page-container"
      style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 24px',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          width: 64,
          height: 64,
          borderRadius: 'var(--semi-border-radius-large)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--semi-color-primary)',
          background: 'var(--semi-color-primary-light-default)',
          marginBottom: 20,
        }}
      >
        <Building2 size={30} />
      </div>
      <Typography.Title heading={4} style={{ margin: 0 }}>
        请选择租户视角
      </Typography.Title>
      <Typography.Paragraph type="tertiary" style={{ maxWidth: 440, margin: '10px 0 24px', lineHeight: 1.7 }}>
        {description}
      </Typography.Paragraph>
      <div style={{ width: 320, maxWidth: '100%' }}>
        <Select
          prefix={<Building2 size={14} />}
          placeholder="请选择租户"
          size="large"
          style={{ width: '100%' }}
          optionList={tenantList.map((tenant) => ({ value: tenant.id, label: tenant.name }))}
          onChange={(value) => {
            if (typeof value === 'number') void handleSwitchTenant(value).catch(() => {});
          }}
        />
      </div>
      <Typography.Text type="tertiary" size="small" style={{ marginTop: 12 }}>
        也可以随时通过右上角的「平台视角」切换租户
      </Typography.Text>
    </div>
  );
}
