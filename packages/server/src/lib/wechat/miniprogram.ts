import { createHash } from 'node:crypto';
import { httpGet, httpPost, HttpClientError } from '../http-client';
import { getMpAccessToken, refreshMpAccessToken, WechatApiError, type WechatCredential } from './access-token';
import { isSandboxAccount } from './sandbox';
import { wechatApiGet, wechatApiPost } from './api';

const WECHAT_API_BASE = 'https://api.weixin.qq.com';
const TOKEN_INVALID_CODES = new Set([40001, 40014, 42001]);

/** 沙箱小程序码占位 PNG（280×280 的演示二维码图案） */
const SANDBOX_PNG_BASE64 = [
  'iVBORw0KGgoAAAANSUhEUgAAARgAAAEYCAIAAAAI7H7bAAAD80lEQVR42u3dwW0bMRRF0afATXiR',
  '/gvLwmVMOhAQTKj/hjxnL1umcMEB9E2+rusKcM8vSwBCAiGBkAAhgZBASCAkQEggJBASCAkQEggJ',
  'hARCAoQEQgIhwWm+7rz4+/v3Zsvx8/On8F3dWef3f9H7n3zntad9+nYk8GgHQgIhAUICIYGQQEiA',
  'kCCFkw05bEpg3e99v1Z3VvLO7/Xp25HAox0ICYQECAmEBEICIQFCgmw82ZCh75jXfac+NZ2wbjWm',
  '5h6e+OnbkUBIICQQEiAkEBIICYQECAly1GTDaaa+y9/vzgg7EggJEBIICYQEQgKEBEICIUFMNpDP',
  'nuhwZ/5g6twF7EggJBASCAkQEggJhARCAoQE2Xiy4bRv3Dvvfei8I8OOBB7tACGBkEBIICRLAEIC',
  'IYGQgHxgsuG0exCcynDyp29HAiGBkEBIgJBASCAkEBIgJFjkdV2XVUj3fRNulLAjgZAAIYGQQEgg',
  'JEBIICQQEsSZDTnjhoWpCYN176pzJfd7rR0JPNqBkEBIgJBASCAkEBIgJMhmt1Fk6C6DJ97d0DkF',
  '0nkbRecnaEcCIYGQQEiAkEBIICQQEiAkSOFtFOu+Nd/vJ+eBJzpMrYbJBvBoBwgJhARCAiFZAhAS',
  'CAmEBOQDZzaYIUj9aRDv/947n+DUrRBTt43YkcCjHQgJhAQICYQEQgIhAUKCFJ7ZkMr5g6nXdp40',
  '0HkbRefcg8kG8GgHQgKEBEICIYGQACGBkCBH3UaRynMIOuceOm9n6JyK6FwrOxIICYQEQgKEBEIC',
  'IYGQACFBCm+jeOLNDp3vaupEh86zIqZuo7AjgUc7EBIgJBASCAmEBAgJhARxZkP2PaVg6qSBJ54z',
  'MfX32pHAox0ICRASCAmEBEIChARCghw12UA+MgUydYZB530Tnedb2JFASCAkEBIgJBASCAmEBAgJ',
  'UngbRed//KfyNIj9zpmYOjuhcyrCjgRCAiGBkAAhgZBASCAkQEiQwsmGPPB/69dNY6ybMJg6s+GJ',
  'n6/bKMCjHQgJEBIICYQECAmEBEKCmGxI94RB52kBOewGjf1mJuxIICQQEggJEBIICYQEQgKEBDlq',
  'smE/d76PX3dnxH5nRXTOxNiRwKMdCAmEBAgJhARCAiEBQoKYbMipNx10nlGxbpLDbRTg0Q4QEggJ',
  'hARCsgQgJBASCAnI+GTDE28cWHd2wtT8wbpTGZ543oMzG8CjHQgJEBIICYQEQgKEBEKCHDXZsO77',
  '6Tgr4j+tc+esxtTdHHYk8GgHQgKEBEICIYGQACGBkKDQ67ouqwB2JBASCAkQEggJhARCAoQEQgIh',
  'gZAAIYGQQEggJEBIICQQEggJ+Dd/AZzrZRu2QRwPAAAAAElFTkSuQmCC',
].join('');

/** 小程序凭据统一命名空间包装，避免与公众号共用 token 缓存键 */
function miniCredential(account: Omit<WechatCredential, 'scope'>): WechatCredential {
  return { ...account, scope: 'miniprogram' };
}

/** 小程序登录会话：session_key 仅在服务端使用，不持久化、不下发 */
export interface MiniProgramSession {
  openid: string;
  unionid: string | null;
  sessionKey: string | null;
}

/** code2session：用 wx.login 的 code 换 openid / unionid */
export async function code2Session(account: WechatCredential, code: string): Promise<MiniProgramSession> {
  if (isSandboxAccount(account)) {
    const digest = createHash('sha1').update(`${account.appId}:${code}`).digest('hex');
    return {
      openid: `oDemoMini${digest.slice(0, 20)}`,
      unionid: `uDemoMini${digest.slice(0, 20)}`,
      sessionKey: null,
    };
  }
  const url =
    `${WECHAT_API_BASE}/sns/jscode2session?appid=${encodeURIComponent(account.appId)}` +
    `&secret=${encodeURIComponent(account.appSecret)}&js_code=${encodeURIComponent(code)}` +
    `&grant_type=authorization_code`;
  const resp = await httpGet(url, { timeout: 10_000, httpLog: { level: 'off' } });
  const data = await resp.json<{
    errcode?: number;
    errmsg?: string;
    openid?: string;
    unionid?: string;
    session_key?: string;
  }>();
  if (data.errcode && data.errcode !== 0) throw new WechatApiError(data.errcode, data.errmsg ?? '小程序登录失败');
  if (!data.openid) throw new WechatApiError(-1, '小程序登录失败：未返回 openid');
  return { openid: data.openid, unionid: data.unionid ?? null, sessionKey: data.session_key ?? null };
}

/** 手机号快速验证：用 getPhoneNumber 返回的 code 换取手机号 */
export async function getMiniProgramPhone(account: WechatCredential, code: string): Promise<string> {
  const data = await wechatApiPost<{
    errcode?: number;
    errmsg?: string;
    phone_info?: { phoneNumber?: string; purePhoneNumber?: string; countryCode?: string };
  }>(miniCredential(account), '/wxa/business/getuserphonenumber', { code });
  const phone = data.phone_info?.purePhoneNumber ?? data.phone_info?.phoneNumber;
  if (!phone) throw new WechatApiError(-1, '获取手机号失败：未返回 phone_info');
  return phone;
}

/** 同步账号下已添加的订阅消息模板 */
export interface MiniProgramSubscribeTemplate {
  templateId: string;
  title: string;
  content: string;
  example: string;
  type: 'once' | 'longterm';
}

export async function getSubscribeTemplateList(account: WechatCredential): Promise<MiniProgramSubscribeTemplate[]> {
  const data = await wechatApiGet<{
    errcode?: number;
    errmsg?: string;
    data?: Array<{
      priTmplId?: string;
      title?: string;
      content?: string;
      example?: string;
      type?: number;
    }>;
  }>(miniCredential(account), '/wxaapi/newtmpl/gettemplate');
  return (data.data ?? [])
    .filter((item) => item.priTmplId)
    .map((item) => ({
      templateId: item.priTmplId as string,
      title: item.title ?? item.priTmplId ?? '',
      content: item.content ?? '',
      example: item.example ?? '',
      type: item.type === 2 ? 'longterm' : 'once',
    }));
}

/** 发送订阅消息（一次性 / 长期订阅共用通道） */
export async function sendSubscribeMessage(
  account: WechatCredential,
  input: {
    openid: string;
    templateId: string;
    page?: string;
    data: Record<string, unknown>;
    miniprogramState?: 'developer' | 'trial' | 'formal';
  },
): Promise<void> {
  await wechatApiPost(miniCredential(account), '/cgi-bin/message/subscribe/send', {
    touser: input.openid,
    template_id: input.templateId,
    page: input.page ?? '',
    miniprogram_state: input.miniprogramState ?? 'formal',
    lang: 'zh_CN',
    data: input.data,
  });
}

/** 生成小程序码（不限量，返回 PNG 图片） */
export async function createMiniProgramCodeImage(
  account: WechatCredential,
  input: { scene: string; page?: string; envVersion?: 'release' | 'trial' | 'develop'; width?: number },
): Promise<{ base64: string; contentType: string }> {
  if (isSandboxAccount(account)) return { base64: SANDBOX_PNG_BASE64, contentType: 'image/png' };
  const body = {
    scene: input.scene,
    ...(input.page ? { page: input.page } : {}),
    env_version: input.envVersion ?? 'release',
    width: input.width ?? 430,
    check_path: false,
  };
  const call = async (
    token: string,
  ): Promise<{ retry: true } | { retry: false; base64: string; contentType: string }> => {
    const resp = await httpPost(
      `${WECHAT_API_BASE}/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(token)}`,
      body,
      { timeout: 15_000, httpLog: { level: 'off' } },
    );
    const contentType = resp.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const data = await resp.json<{ errcode?: number; errmsg?: string }>();
      if (data.errcode && TOKEN_INVALID_CODES.has(data.errcode)) return { retry: true };
      throw new WechatApiError(data.errcode ?? -1, data.errmsg ?? '生成小程序码失败');
    }
    if (!resp.ok) throw new HttpClientError('生成小程序码失败', { status: resp.status, url: resp.url });
    const buffer = Buffer.from(await resp.arrayBuffer());
    if (buffer.length === 0) throw new WechatApiError(-1, '生成小程序码失败：返回空图片');
    return { retry: false, base64: buffer.toString('base64'), contentType: contentType || 'image/png' };
  };
  const first = await call(await getMpAccessToken(miniCredential(account)));
  if (!first.retry) return { base64: first.base64, contentType: first.contentType };
  const second = await call(await refreshMpAccessToken(miniCredential(account)));
  if (second.retry) throw new WechatApiError(-1, '生成小程序码失败：access_token 反复失效');
  return { base64: second.base64, contentType: second.contentType };
}

/** 发送客服文本消息 */
export async function sendCustomMessage(
  account: WechatCredential,
  input: { openid: string; content: string },
): Promise<void> {
  await wechatApiPost(miniCredential(account), '/cgi-bin/message/custom/send', {
    touser: input.openid,
    msgtype: 'text',
    text: { content: input.content },
  });
}

/** 文本内容安全检测（v2） */
export async function miniProgramMsgSecCheck(
  account: WechatCredential,
  input: { content: string; openid: string; scene?: number },
): Promise<{ suggest: 'pass' | 'review' | 'risky'; label: number }> {
  const data = await wechatApiPost<{
    errcode?: number;
    errmsg?: string;
    result?: { suggest?: string; label?: number };
  }>(miniCredential(account), '/wxa/msg_sec_check', {
    content: input.content,
    version: 2,
    scene: input.scene ?? 1,
    openid: input.openid,
  });
  const suggest = data.result?.suggest;
  if (suggest !== 'pass' && suggest !== 'risky' && suggest !== 'review') {
    throw new WechatApiError(-1, '内容安全接口未返回有效检测结果');
  }
  return {
    suggest,
    label: data.result?.label ?? 100,
  };
}

/** 图片 / 音频 / 视频内容安全异步检测，返回 trace_id */
export async function mediaCheckAsync(
  account: WechatCredential,
  input: { mediaUrl: string; mediaType: 1 | 2 | 3; openid: string; scene?: number },
): Promise<string> {
  const data = await wechatApiPost<{
    errcode?: number;
    errmsg?: string;
    trace_id?: string;
  }>(miniCredential(account), '/wxa/media_check_async', {
    media_url: input.mediaUrl,
    media_type: input.mediaType,
    version: 2,
    scene: input.scene ?? 1,
    openid: input.openid,
  });
  if (!data.trace_id) throw new WechatApiError(-1, '内容安全异步检测未返回 trace_id');
  return data.trace_id;
}

// ─── 版本管理 ──────────────────────────────────────────────────────────────

export async function submitAudit(account: WechatCredential, input: { versionDesc?: string }): Promise<string> {
  const data = await wechatApiPost<{
    errcode?: number;
    errmsg?: string;
    auditid?: number | string;
  }>(miniCredential(account), '/wxa/submit_audit', input.versionDesc ? { version_desc: input.versionDesc } : {});
  if (data.auditid === undefined || data.auditid === null) throw new WechatApiError(-1, '提交审核失败：未返回 auditid');
  return String(data.auditid);
}

export async function getAuditStatus(
  account: WechatCredential,
  auditId: string,
): Promise<{ status: number; reason: string }> {
  const data = await wechatApiGet<{
    errcode?: number;
    errmsg?: string;
    status?: number;
    reason?: string;
  }>(miniCredential(account), '/wxa/get_auditstatus', { auditid: auditId });
  return { status: data.status ?? 2, reason: data.reason ?? '' };
}

export async function cancelAudit(account: WechatCredential): Promise<void> {
  await wechatApiGet(miniCredential(account), '/wxa/undocodeaudit');
}

export async function releaseCode(account: WechatCredential): Promise<void> {
  await wechatApiPost(miniCredential(account), '/wxa/release', {});
}

export async function getReleasedMiniProgramVersion(account: WechatCredential): Promise<string | null> {
  const data = await wechatApiPost<{
    errcode?: number;
    errmsg?: string;
    release_info?: { release_version?: string };
  }>(miniCredential(account), '/wxa/getversioninfo', {});
  return data.release_info?.release_version?.trim() || null;
}

export async function grayRelease(
  account: WechatCredential,
  input: { grayPercentage: number; supportDebugerFirst?: boolean; supportExperiencerFirst?: boolean },
): Promise<void> {
  await wechatApiPost(miniCredential(account), '/wxa/grayrelease', {
    gray_percentage: input.grayPercentage,
    support_debuger_first: input.supportDebugerFirst ?? false,
    support_experiencer_first: input.supportExperiencerFirst ?? false,
  });
}

export async function revertGrayRelease(account: WechatCredential): Promise<void> {
  await wechatApiPost(miniCredential(account), '/wxa/revertgrayrelease', {});
}

export async function rollbackRelease(account: WechatCredential, appVersion?: string): Promise<void> {
  await wechatApiGet(miniCredential(account), '/wxa/revertcoderelease', appVersion ? { app_version: appVersion } : {});
}

export async function bindTester(account: WechatCredential, wechatid: string): Promise<void> {
  await wechatApiPost(miniCredential(account), '/wxa/bind_tester', { wechatid });
}

export async function unbindTester(account: WechatCredential, wechatid: string): Promise<void> {
  await wechatApiPost(miniCredential(account), '/wxa/unbind_tester', { wechatid });
}

// ─── 官方 datacube 统计 ─────────────────────────────────────────────────────

export async function getDailySummaryTrend(
  account: WechatCredential,
  startDate: string,
  endDate: string,
): Promise<Array<Record<string, unknown>>> {
  const data = await wechatApiPost<{ errcode?: number; errmsg?: string; list?: Array<Record<string, unknown>> }>(
    miniCredential(account),
    '/datacube/getweanalysisappiddailysummarytrend',
    { begin_date: startDate, end_date: endDate },
  );
  return data.list ?? [];
}

export async function getDailyRetention(
  account: WechatCredential,
  startDate: string,
  endDate: string,
): Promise<Record<string, unknown>> {
  return wechatApiPost<Record<string, unknown>>(
    miniCredential(account),
    '/datacube/getweanalysisappiddailyretaininfo',
    { begin_date: startDate, end_date: endDate },
  );
}

export async function getVisitPage(
  account: WechatCredential,
  startDate: string,
  endDate: string,
): Promise<Array<Record<string, unknown>>> {
  const data = await wechatApiPost<{ errcode?: number; errmsg?: string; list?: Array<Record<string, unknown>> }>(
    miniCredential(account),
    '/datacube/getweanalysisappidvisitpage',
    { begin_date: startDate, end_date: endDate },
  );
  return data.list ?? [];
}
