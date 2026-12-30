import { describe, expect, it } from 'vitest';
import {
  code2Session,
  createMiniProgramCodeImage,
  getAuditStatus,
  getMiniProgramPhone,
  getSubscribeTemplateList,
  miniProgramMsgSecCheck,
  sendSubscribeMessage,
  submitAudit,
} from './miniprogram';

const sandboxCredential = {
  id: 1,
  appId: 'wxdemoapplet0001',
  appSecret: 'sandbox-secret',
  scope: 'miniprogram' as const,
};

describe('微信小程序客户端沙箱', () => {
  it('code2Session 对同一 appId + code 返回稳定的 openid / unionid', async () => {
    const first = await code2Session(sandboxCredential, 'login-code-1');
    const again = await code2Session(sandboxCredential, 'login-code-1');
    const other = await code2Session(sandboxCredential, 'login-code-2');
    expect(first.openid).toMatch(/^oDemoMini[a-f0-9]{20}$/);
    expect(first.unionid).toMatch(/^uDemoMini[a-f0-9]{20}$/);
    expect(again).toEqual(first);
    expect(other.openid).not.toBe(first.openid);
  });

  it('手机号快速验证返回 11 位演示手机号', async () => {
    const phone = await getMiniProgramPhone(sandboxCredential, 'phone-code-1234');
    expect(phone).toMatch(/^138\d{8}$/);
  });

  it('订阅消息模板同步返回演示模板', async () => {
    const templates = await getSubscribeTemplateList(sandboxCredential);
    expect(templates.map((item) => item.templateId)).toEqual(['demo-subscribe-order', 'demo-subscribe-activity']);
    expect(templates[0]?.type).toBe('once');
    expect(templates[0]?.title).toBe('订单状态通知');
  });

  it('发送订阅消息 / 内容安全检测 / 小程序码生成在沙箱返回成功', async () => {
    await expect(
      sendSubscribeMessage(sandboxCredential, { openid: 'oDemoMini1', templateId: 'demo-subscribe-order', data: {} }),
    ).resolves.toBeUndefined();
    await expect(
      miniProgramMsgSecCheck(sandboxCredential, { content: 'hello', openid: 'oDemoMini1' }),
    ).resolves.toEqual({
      suggest: 'pass',
      label: 100,
    });
    const image = await createMiniProgramCodeImage(sandboxCredential, { scene: 'demo', page: 'pages/index/index' });
    expect(image.contentType).toBe('image/png');
    const png = Buffer.from(image.base64, 'base64');
    // 真正的占位图（不能是 1×1 透明/纯白像素，否则前端放大后是一片空白）
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(png.readUInt32BE(16)).toBeGreaterThan(1);
    expect(png.readUInt32BE(20)).toBeGreaterThan(1);
    expect(image.base64.length).toBeGreaterThan(1000);
  });

  it('版本管理接口在沙箱返回审核单号且审核状态为通过', async () => {
    const auditId = await submitAudit(sandboxCredential, { versionDesc: 'demo' });
    expect(auditId).toMatch(/^\d+$/);
    await expect(getAuditStatus(sandboxCredential, auditId)).resolves.toEqual({
      status: 0,
      reason: 'sandbox auto pass',
    });
  });
});
