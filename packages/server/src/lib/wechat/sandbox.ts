import type { MpCredential } from './api';

/**
 * 微信 API 沙箱：演示账号不出网，按接口路径返回可信的模拟成功响应。
 *
 * seed 的示例公众号（appId 以 `wxdemo` 开头）没有真实微信凭证，直连
 * api.weixin.qq.com 必然报 40013 invalid appid，导致演示环境所有
 * 公众号写操作不可用。在 api.ts / access-token.ts 收口层识别沙箱账号
 * 短路返回，全部 mp 服务无需感知。
 */

const SANDBOX_APPID_PREFIX = 'wxdemo';

export function isSandboxAccount(account: Pick<MpCredential, 'appId'>): boolean {
  return account.appId.startsWith(SANDBOX_APPID_PREFIX);
}

let sandboxSeq = 0;

function nextId(): number {
  sandboxSeq += 1;
  return Date.now() * 100 + (sandboxSeq % 100);
}

/** 按接口路径返回模拟响应；未特殊处理的路径统一返回 errcode 0 */
export function sandboxCall<T>(path: string, body?: Record<string, unknown> | unknown[]): T {
  const ok = { errcode: 0, errmsg: 'ok' };
  const b = (body ?? {}) as Record<string, unknown>;

  // 带参二维码：返回沙箱 ticket（前端凭 url 展示，演示环境为占位地址）
  if (path === '/cgi-bin/qrcode/create') {
    const isTemp = b.action_name === 'QR_STR_SCENE';
    return {
      ...ok,
      ticket: `sandbox-ticket-${nextId()}`,
      ...(isTemp ? { expire_seconds: b.expire_seconds ?? 604800 } : {}),
    } as T;
  }
  // 群发：返回模拟 msg_id；状态查询恒为发送成功
  if (path === '/cgi-bin/message/mass/sendall') {
    return { ...ok, msg_id: nextId(), msg_data_id: nextId() } as T;
  }
  if (path === '/cgi-bin/message/mass/get') {
    return { ...ok, msg_status: 'SEND_SUCCESS', total_count: 0, filter_count: 0, sent_count: 0, error_count: 0 } as T;
  }
  // 图文草稿：返回沙箱 media_id
  if (path === '/cgi-bin/draft/add') {
    return { ...ok, media_id: `sandbox-draft-${nextId()}` } as T;
  }
  // 个性化菜单：返回沙箱 menuid
  if (path === '/cgi-bin/menu/addconditional') {
    return { ...ok, menuid: `sandbox-menu-${nextId()}` } as T;
  }
  // 菜单查询 / 匹配测试：空菜单（本地库是权威数据源）
  if (path === '/cgi-bin/menu/get') {
    return { ...ok, menu: { button: [] } } as T;
  }
  if (path === '/cgi-bin/menu/trymatch') {
    return { ...ok, button: [] } as T;
  }
  // 模板消息：发送返回模拟 msgid；列表 / 行业为空
  if (path === '/cgi-bin/message/template/send') {
    return { ...ok, msgid: nextId() } as T;
  }
  if (path === '/cgi-bin/template/get_all_private_template') {
    return { ...ok, template_list: [] } as T;
  }
  if (path === '/cgi-bin/template/get_industry') {
    return {
      ...ok,
      primary_industry: { first_class: 'IT科技', second_class: '互联网|电子商务' },
      secondary_industry: { first_class: 'IT科技', second_class: 'IT软件与服务' },
    } as T;
  }
  // JS-SDK ticket
  if (path === '/cgi-bin/ticket/getticket') {
    return { ...ok, ticket: `sandbox-jsapi-${nextId()}`, expires_in: 7200 } as T;
  }
  // 沙箱用固定文本回归拦截分支。
  if (path === '/wxa/msg_sec_check') {
    if (typeof b.content === 'string' && b.content.includes('[sandbox:risky]')) {
      return { ...ok, result: { suggest: 'risky', label: 20001 } } as T;
    }
    return { ...ok, result: { suggest: 'pass', label: 100 } } as T;
  }
  if (path === '/wxa/media_check_async') {
    return { ...ok, trace_id: `sandbox-trace-${nextId()}` } as T;
  }
  // 小程序：手机号快速验证 / 订阅消息模板与发送 / 客服消息 / 版本 / 体验成员
  if (path === '/wxa/business/getuserphonenumber') {
    const code = typeof b.code === 'string' ? b.code : '';
    const digits = code.replace(/\D/g, '');
    const tail = (digits || String(nextId())).slice(-8).padStart(8, '0');
    const phone = `138${tail}`.slice(0, 11);
    return { ...ok, phone_info: { phoneNumber: phone, purePhoneNumber: phone, countryCode: '86' } } as T;
  }
  if (path === '/wxaapi/newtmpl/gettemplate') {
    return {
      ...ok,
      data: [
        {
          priTmplId: 'demo-subscribe-order',
          title: '订单状态通知',
          content: '订单编号 {{character_string1.DATA}}\n订单状态 {{phrase2.DATA}}\n下单时间 {{time3.DATA}}',
          example: '订单编号: 20250101\n订单状态: 已发货\n下单时间: 2025-01-01 10:00:00',
          type: 1,
        },
        {
          priTmplId: 'demo-subscribe-activity',
          title: '活动报名结果通知',
          content: '活动名称 {{thing1.DATA}}\n报名结果 {{phrase2.DATA}}\n活动时间 {{time3.DATA}}',
          example: '活动名称: 春季新品发布会\n报名结果: 报名成功\n活动时间: 2025-04-01 14:00:00',
          type: 1,
        },
      ],
    } as T;
  }
  if (path === '/cgi-bin/message/subscribe/send') {
    return ok as T;
  }
  if (path === '/cgi-bin/message/custom/send') {
    return ok as T;
  }
  if (path === '/wxa/submit_audit') {
    return { ...ok, auditid: nextId() } as T;
  }
  if (path === '/wxa/get_auditstatus') {
    return { ...ok, status: 0, reason: 'sandbox auto pass' } as T;
  }
  if (
    path === '/wxa/undocodeaudit' ||
    path === '/wxa/release' ||
    path === '/wxa/grayrelease' ||
    path === '/wxa/revertgrayrelease' ||
    path === '/wxa/revertcoderelease' ||
    path === '/wxa/bind_tester' ||
    path === '/wxa/unbind_tester'
  ) {
    return ok as T;
  }
  // 粉丝 / 标签 / 黑名单 / 客服 / 素材 / 统计：空集合（本地库承载演示数据）
  if (path === '/cgi-bin/tags/get') {
    return { ...ok, tags: [] } as T;
  }
  if (path === '/cgi-bin/user/get') {
    return { ...ok, total: 0, count: 0, data: { openid: [] }, next_openid: '' } as T;
  }
  if (path === '/cgi-bin/user/info/batchget') {
    return { ...ok, user_info_list: [] } as T;
  }
  if (path === '/cgi-bin/tags/members/getblacklist') {
    return { ...ok, total: 0, count: 0, data: { openid: [] }, next_openid: '' } as T;
  }
  if (path === '/cgi-bin/customservice/getkflist') {
    return { ...ok, kf_list: [] } as T;
  }
  if (path === '/cgi-bin/material/batchget_material') {
    return { ...ok, total_count: 0, item_count: 0, item: [] } as T;
  }
  if (path === '/datacube/getweanalysisappiddailysummarytrend') {
    const begin = typeof b.begin_date === 'string' ? b.begin_date : '20260101';
    const end = typeof b.end_date === 'string' ? b.end_date : begin;
    let nextDay = begin;
    if (end > begin) {
      const date = new Date(
        Date.UTC(Number(begin.slice(0, 4)), Number(begin.slice(4, 6)) - 1, Number(begin.slice(6, 8)) + 1),
      );
      nextDay = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
    }
    const list = [{ ref_date: begin, visit_total: 128, share_user: 16, image_user: 4, article_user: 9 }];
    if (nextDay <= end && nextDay !== begin) {
      list.push({ ref_date: nextDay, visit_total: 96, share_user: 12, image_user: 3, article_user: 6 });
    }
    return { ...ok, list } as T;
  }
  if (path === '/datacube/getweanalysisappiddailyretaininfo') {
    return {
      ...ok,
      ref_date: typeof b.begin_date === 'string' ? b.begin_date : '20260101',
      visit_uv_new: { '1': 0.42, '2': 0.28, '3': 0.2 },
      visit_uv: { '1': 0.65, '2': 0.51, '3': 0.38 },
    } as T;
  }
  if (path === '/datacube/getweanalysisappidvisitpage') {
    return {
      ...ok,
      list: [
        {
          page_path: 'pages/index/index',
          page_visit_pv: 320,
          page_visit_uv: 118,
          page_staytime_pv: 42.5,
          page_share_pv: 12,
          page_share_uv: 8,
        },
        {
          page_path: 'pages/order/list',
          page_visit_pv: 96,
          page_visit_uv: 54,
          page_staytime_pv: 31.2,
          page_share_pv: 2,
          page_share_uv: 2,
        },
      ],
    } as T;
  }
  if (path.startsWith('/datacube/')) {
    return { ...ok, list: [] } as T;
  }
  // 其余写操作（菜单创建/删除、客服消息、打标、拉黑、客服账号增删改等）：直接成功
  return ok as T;
}
