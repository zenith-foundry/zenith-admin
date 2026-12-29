import { useState } from 'react';
import { Button, Card, Form, Toast, Typography } from '@douyinfe/semi-ui';
import { useNavigate } from '@tanstack/react-router';
import { BILLING_INTERVAL_OPTIONS } from '@zenith/shared/billing';
import { useAuth } from '@/hooks/useAuth';
import { usePublicBillingPlans } from '@/hooks/queries/billing';

interface SignupValues {
  tenantName: string;
  tenantCode?: string;
  planCode: string;
  interval: 'month' | 'year';
  username: string;
  nickname: string;
  email: string;
  password: string;
}

export default function SignupPage() {
  const navigate = useNavigate();
  const { registerWorkspace } = useAuth();
  const plansQuery = usePublicBillingPlans();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plans = plansQuery.data ?? [];
  const planOptions = plans.map((plan) => ({
    value: plan.code,
    label: `${plan.name}（首 ${plan.version.trialDays} 天试用，月付 ¥${(plan.version.monthlyAmount / 100).toFixed(2)} 起）`,
  }));

  const handleSubmit = async (values: SignupValues) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await registerWorkspace({
        username: values.username,
        nickname: values.nickname,
        email: values.email,
        password: values.password,
        tenantName: values.tenantName,
        tenantCode: values.tenantCode?.trim() || undefined,
        planCode: values.planCode,
        interval: values.interval,
      });
      if (res.code !== 0) {
        setError(res.message || '创建租户失败');
        return;
      }
      Toast.success('工作区创建成功，已自动登录');
      void navigate({ href: '/billing/overview', replace: true }).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建租户失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: 'var(--semi-color-bg-0)',
      }}
    >
      <Card title="创建工作区" style={{ width: 560 }}>
        <Typography.Text type="tertiary" style={{ display: 'block', marginBottom: 16 }}>
          创建租户并自动获得试用订阅，创建后将以租户管理员身份登录。
        </Typography.Text>
        <Form<SignupValues>
          labelPosition="top"
          initValues={{
            tenantName: '',
            tenantCode: '',
            planCode: plans[0]?.code ?? 'professional',
            interval: 'month',
            username: '',
            nickname: '',
            email: '',
            password: '',
          }}
          onSubmit={(values) => void handleSubmit(values)}
        >
          <Form.Input
            field="tenantName"
            label="企业 / 团队名称"
            placeholder="例如：星辰科技"
            rules={[{ required: true, message: '请输入企业或团队名称' }]}
          />
          <Form.Input
            field="tenantCode"
            label="租户编码（可选）"
            placeholder="小写字母开头，仅包含小写字母、数字和下划线"
          />
          <Form.Select
            field="planCode"
            label="选择套餐"
            optionList={planOptions}
            loading={plansQuery.isFetching}
            style={{ width: '100%' }}
            rules={[{ required: true, message: '请选择套餐' }]}
          />
          <Form.Select
            field="interval"
            label="计费周期"
            optionList={BILLING_INTERVAL_OPTIONS}
            style={{ width: '100%' }}
          />
          <Form.Input
            field="username"
            label="管理员用户名"
            placeholder="至少 2 个字符"
            rules={[{ required: true, message: '请输入管理员用户名' }]}
          />
          <Form.Input
            field="nickname"
            label="管理员昵称"
            placeholder="请输入昵称"
            rules={[{ required: true, message: '请输入昵称' }]}
          />
          <Form.Input
            field="email"
            label="管理员邮箱"
            placeholder="用于登录与通知"
            rules={[
              { required: true, message: '请输入邮箱' },
              { type: 'email', message: '邮箱格式不正确' },
            ]}
          />
          <Form.Input
            field="password"
            label="登录密码"
            mode="password"
            placeholder="至少 6 个字符"
            rules={[{ required: true, message: '请输入密码' }]}
          />
          {error && (
            <div style={{ color: 'var(--semi-color-danger)', marginBottom: 12 }} role="alert">
              {error}
            </div>
          )}
          <Button theme="solid" type="primary" htmlType="submit" block loading={submitting}>
            创建并开始试用
          </Button>
          <Button theme="borderless" block style={{ marginTop: 8 }} onClick={() => void navigate({ href: '/login' })}>
            已有账号？返回登录
          </Button>
        </Form>
      </Card>
    </div>
  );
}
