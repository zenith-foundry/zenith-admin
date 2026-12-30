import { createHash } from 'node:crypto';
import { httpGet, httpPost, HttpClientError } from '../http-client';
import { getMpAccessToken, refreshMpAccessToken, WechatApiError, type WechatCredential } from './access-token';
import { isSandboxAccount } from './sandbox';
import { wechatApiGet, wechatApiPost } from './api';

const WECHAT_API_BASE = 'https://api.weixin.qq.com';
const TOKEN_INVALID_CODES = new Set([40001, 40014, 42001]);

/** 沙箱小程序码占位 PNG（280×280，带「沙箱占位」标识，避免 1×1 纯白图缩放后显示为空白） */
const SANDBOX_PNG_BASE64 = [
  'iVBORw0KGgoAAAANSUhEUgAAARgAAAEYCAIAAAAI7H7bAAAVdElEQVR42u3deVxN6R8H8G93aaey',
  'pEVKCWXfGyK7LDMoEiKNpbIzg362MdaZwdjD2Ee2iGKyREhZKmRLKaRNsqQoLXf7/XG4Xd1bjOZ2',
  'lz7vlz9yzrnn3s45n55zn/M9z9EQiUQEAJXDwiYAQJAAECQABAkAECQABAkAQQJAkAAAQQJAkAAQ',
  'JAAECQAQJAAECQBBAkCQAABBAkCQABAkgOqGU5kXW9k7qNnmePbwhhJ+qsps54p/o4rXXJnXVre9',
  'jxYJAKd2AAgSAIIEAAgSAIIEgCABIEgAgCABkBJWNlA1qxKQ3/tWvK0qsyUr877Y+2iRAHBqB4Ag',
  'ASBIAIAgASBIAAgSAIIEAAgSAKlxZQMp6Bqz/K6pK6o6QX5bQ1F1D6q499EiASBIAAgSAIIEAAgS',
  'AIIEgCABIEgAgCABULWqbKhuFHUtX/2eGYEWCQBBAgAECQBBAkCQABAkAECQABAkAAQJgFDZAFS1',
  'IzpUpv5AUeMuAFokAAQJAEECQJAAAEECQJAAECQABAkAECQAUuPKhup2xV05n/ugnM/IQIsEgFM7',
  'AECQABAkAAQJAEHCJgBAkAAQJAAECQCoCiobqttzECozKoP86g8UVUNQ3fY+WiQABAkAQQJAkAAA',
  'QQJAkAAQJAAECQAQJAA50RCJRNgKpL7jLuBZFWiRABAkAAQJABAkAAQJAEECQJAAAEECQJAACGM2',
  'EJ7OQCr5VAj5fSr5jdmgnNUYaJEAECQABAkAQQIABAkAQQJAkAAQJABAkAAIYzYQxiFQnb1ASlm7',
  'IL8jBy0SAKlwrd1/LjBgF/NDzO147Neq3OCV5OYxHkFSqz0KCtx9qh4njtpEqGPbZjgoVRFzBqHq',
  'cWKpQYo6tm2GFKkuyd2nuicXLDVIEY5F9YiTSmeJhRSBsmVJFbuLWGqw3UH9soQgVdF3U6RIvbOk',
  'co0SR+Xu+Fetc+j9h4Ka2zdp2dyezWaVt0Azu8YtW9hz2OzKvFFi0pPHT1IsLMxaNbf/5pUIhcK8',
  'd++NDA2kZ6WlZ0Zdj3Fz+Z7D4ahrRUU1apGYFP3nzdHFiKuxt+9+cbEN/rs8J83852z4V6428lrM',
  'omWrx3nP4vP5FSzgMX56cXFJJX+F0LMXpv608FBgcGVWcunKtfZd+0+eOV961oixvvOX/B55LQaN',
  'EkqEZEt+kjJl1oLhHt5uY3yuRFXUisYnJEVE3UjPeP6Va94bEEhEroMHaGlpVrDAQOdeero6yrAp',
  '/j54TCAQNrRqID3LuU93IjoZGoYDRs1LhL5ZQ0uLRX4zNm7dHXPrzthJM50cHZYvnmtR36ySq01N',
  'z7x05RoRhV28ciM2rsxcJ8dO7sOHMAtEXY8d4DJW5kqGuwzy8nCrmu2Qmp555Wo0m80a5TZEem6f',
  'Xt32BARejLgqEAjLO01FkKr3JuBwRrkNdR08cE/AkQ1bdkVE3fDymR128iCLVanDZc/fh4VCIRFl',
  'ZGYRZZWZa2NtuX3XfmaBrBfZWS+yZa7k5avXVbYdtu38WyQS9e7hZG5mIj23basWXC437937O/fi',
  '27VpgcMGQZJNS0vTZ/yYQc69Z/v9OmeWL5OiD4WFIqFIT09X5ktevX5z4MgJD3eXOrVrSZ8uBhw5',
  'weVyw0IOvHqT4zbGp7656ZVzQeJwxt6+6zbGh8VinQzc09y+yZ+b/tq4dXfvHo47t6xRyK//5Glq',
  '4PFTGhoaMyb/SER8Pl8o/Oz+GhaLNXvqxMa21k0b25SU8D6bxWZVsqcEQVI39c1NA/dvE//3UGDw',
  '8j82DnTutXntcumFf/vTPyg4ND3j+dpVi+nzvq8Fv/7B5/N9xo9paNWgoVWDZnaN4xOSLkZc693D',
  'kYhycnJn+/0qEolGDh/c3L4JEU319jp97uKFS1H/nA0f5Nzrmz//sROhp06fr2ABQ0ODqxdkdEj8',
  'vs5fIBAO6NvTvmljIpr+8+LTYRe/8k09Rw//dcFPhDtkoTyXo26IRCL7JrYy586Z4aOroxMUcrpM',
  'j98G/10xN+OM69aZ5uPFTHEdPICIQkLPMf+dt3hlesZzczOTubMmM1M0Nbn/+3kqEa1e588XCL75',
  'A/MFgoIPhRX8Kywskn5V5NXosPAIIvKZMAY7HS3Sf6yoqDjmZhwR9ezuKHMBk3p1fSeOXbtx+6Jl',
  'q0OP/S3+Cs5ms9ls1v9+nsqcE6akpvMFAtN6xl0cOjAL/LF8wYIlHJ8JYwwNaorX1tOpi+N3HTp1',
  'aMvn8b/5TMl92A+/LZ3/r17y/n3+3IUrmJ9r1zJifvBfvxIHAFqkfyHhUfIIT9/wy1HSs27E3i4u',
  'LjEzNWna2Ka8l0/yGl3f3DTx0eMjQSHiidN9fww+vHvIoH7iv/crV2/q2d3RfdgPzBQjQwP/9Stb',
  'NreTXJWGhkbArk3TfLy0tbWqcgssWbUuK/tleXNfZL/i8XjS05+mpJ6/eOXrrwSgRVJz67fsio6N',
  'i46Ns2tiO3eWb49uncWzIiKvE1FPp84Vd1HMmDx+zoLl23YFjHAdLG6UWjRrWvH7vn6T077rgIqX',
  '+XGs+2K/mXL99Q8dDQkKDi1vru/M/50Ju3Ti0M42rZqXmXX+UuSqNZvbt215LOAvqtoihoorZhRV',
  '91DdW6St61euXbnI3Mwk4VGyl89s7+l+OW9zmW4rpoKhVznndWJDBvWrW6d2WnrmufDL//bdNTQ0',
  '6tapLf1PR1u7Cn73qzdiFy39g4g83F1kXjJmeiMfPHwkPSs1LYOImjZuhLYILdLHXl3XIQO/H9DX',
  'f8c+/x37bsXdY6afPX/51es39YzrdO3SqeI1cLncEa7fb96+Nyj49IC+PYkoLDxi1rwl4gVKeHwi',
  'OnIsJPjUGfHE0ycCiEhXRzv2iowG4ZcVa/cdOCrv333j1t18gaBt6xa//G/W0RP/SC/A9CjGJ8gM',
  'UiaChCCVpanJnTllQr/eTm9z82oZGYpEor/2HCCikcOHfPF7f35+wZDvne/efzhu9HBmikAgLPhQ',
  'SFL9aXypiYo1Z4avzww//3UruVyuzAWYrnCZLdLTZ2kIEoIkm92nbu6ToWH3HiRoa2vJLJaRdCvu',
  'vvu4yc59uu/fuVE8sX/fHuLz+Fev33TuNYTH440e4bLil7mS35G+7UNOnjm/gis8h4+dPHzspMxZ',
  'w4YOXLNikeSU9m1bHj+4w6Re3fLWZmvTkMViPUp+yuPxJMOWn1+Q9SKbxWLZ29nisEGQymVSz7iJ',
  'rY2To4Nx3ToVL7nv4FEej1dByem+A0eZXq+IqOtp6ZkNLMwl5xZ8KFTsTQFlPk8Z2tpaFuamqemZ',
  'SY9Tmtk1Fk9PevyUiKytGujq6OBoQZBI5l03q9ZuXrtqcejxv794a8Oj5Cenz4YT0ZiRw6icSzQB',
  'h48zP2dkZg3z8D64Z3Mja6vSrc9m9+/XU/qFD+ITU1LTK3jrtSsXuQ4ZSF/bM7lz/Zad37ZBbBs1',
  'TE3PfJiY9HmQUsTfoABBkmHNxu1nwi6Zm5ksnDuD86VbGxYvX8MXCPr37SF5kEny37EvN++dkaHB',
  '29w8SwvztIznbmN9Du7eIr4wpaWluWnNMpmdDRUHqcpYW1kSRT1NSZWc+DAxiYjKXAcjXJCFj+3A',
  'w0enTp/nsNmjR7jITo7fzDMn9ru5DCKirTv3R8fGaWlpLpgzXebCGZlZu/cfMahZY5yHGxE5du70',
  '03TvnJzcUV5TEpOeqMo2sWxgTkSPn34WpHsPEohI+uISWiQgIvr9zy0ikWi4y6CGlhZUTkkr80NY',
  'eMTq9VuJaNG8meKJkkQi0dyFK4qLS+bNmiy+N3uq97inKanHT57xnjY3cP92IiouLpHsKBe7c/+h',
  '0gTJgohSnqWRRPdjwqNkLpfbzA6ndlUSJOW8t748UddjI6/FaGpyp/v+WPGSQcGh8xavEgqFbi7f',
  'e7jLbrv2Hjh6LfpmQ0uLsaOGHZS4/XvlEr/EpCeTJ3kyNRB8geDEqbPKvFmYe5Myn78o/YKU/KS4',
  'uKR1y2aamlwl/MCKqntAi/Txr+yy39YTkYe7q6lJvfIW+1BYuHrd1j0BgUQ0eFC/lb/6yVzsWvTN',
  'FX9sJKKlC38uM1SItrbW0f3b9PR0me5vPV2d+JuXFHVBlr6qA7MuERUWFb3NzWMGRbl5+x4RdWzX',
  'GocNglTWvoDAR8lPDGrWEN/4QFLD65y9cHnVms1MmeZ4z5EL507X0NCQeVLnt3gVn8/3cHeRWRVR',
  '3m2CyklHW3u674/dujiIC9WjY+OIqGP7NjhsEKTPZL3I/nPzDiKaOXWi9EhUb3PzzoRd3LnvMNNz',
  'ZVy3zuoVC50cHSoon1u5xG/txu2L5smx3nTOwhXzFn3tnQ7Cyj1Lbva0SZL/jb4Zx2KxOrRrhSMH',
  'QfrM/CW/FxR8aGRtNWakK32q8Ul4lBxz686VqBtR12OZwbT09fUmeI6c4DlSX1+v4hU6ftehU/vW',
  '5dXdSCoqLnYfN1nGif6X+r6FzGgP8uHYZ2hGZlbFy7Ry6FPmVw7YtQlBqtYcv+sQeTV6sd9McVld',
  'UEio+F43ImrapNHwIQOHDR1kULPGV67za1LEJPZGzO1v+MxVdkEWEKSvNd5zZDdHB1ubhuIpw4cO',
  'Cgo5zWFzHL/r0L3bd3ZN5FVRVjWdDZpcrp6ujiZX8yuXv3Q68N+eDLJYGoSHMZPqdHDLaaRVkvN4',
  'cQ8TkhpYmEsWQJSU8KKux7DZbJlft3Lz3hUUfNDX15NuA3NycguLioyMDP7bOre09EwRkbmZiZKM',
  'B8QMsyrzuWNyGgq7kmtGiyR3lhbmllK1oZqa3J5OXcp7iaFBTcnhHCTVqmVIVV69CigRAlD670jy',
  'a2QByjvAKnPkVOaIxamdfCU9TgkKPvfufb6xce3BA3tbW32s04u6djMo5NyyxbP09XSJaOHSdX16',
  'dnFy7EhEr9+8/Wv34flzfJnpWlpcIg19fd1Bzj1tbSyZly9cuk5bW4tIxOPxu3Zu37tHFyLi8fkn',
  'Q8PvPUgUCoW2NlbDhjjr6upcj467fTd+yiQPIoqOvfvgYdJ4z+HijyfzJeL3FQpFPB6vs0O7AX2d',
  'sCsRJIURCoU79wZO9Bpha2P1/MXLnJxc8axbd+I7O7S9ez+hi0M7IuJyOVdv3GrXprm+VGXDNB9P',
  'Q4MaqWmZO/Yemejlbmlh9qnIdYyhQY38gg9LV21qZtfY1KTugcMhHC5n/s++HA47LDzKf8eBn6ZP',
  'cOjYOuJqzKPklEbWDc6FR06eOFpy5ZIvOffpJUxJBvO++QUfNvjvbWRt2biRFXYoviMphkAgLOHx',
  'NLlcIjIzMW5u/7FfLu9d/ofCws6d2t6Ke0Cfyvm6d+30z5mLFdyw0LdX1/MXo6SHZ2Gz2TX09d7k',
  '5CYmPx3hMlBLS5PNZvfv68Tj85Mep2hoaLgO7hcSeuFadFyLZk3q1DYSv/ZNTm5iUulLBvR14vH4',
  'zG15Yvp6ug0szPLevcfeRJAUhsvleLgP2bb70P7DwRmZpSXScXfj7ZrYmJvVe/kqJ+9dPhGJhKK2',
  'rZo9S8uUXKzs2X8D8xfZpY+f2Lbr4O/r/lq8bF3fXo76+rrPs16am5lwuRyJB9LUf56VTUS2NlYG',
  'NWucuxDp3LsrfVb99NLcrJ7kS6ws62e9eCnZCx+fkJyQ+KRpY2vsTZzaKVL7Ns2b2dlej4nbtutQ',
  '966devfoTES37jwYPLA3Edk1sYm7G9+9ayciEhG5DnY+Fnx27KihMlclIpKsg/UZP6pmDf03OW8P',
  'B4UaGtTkcjn0+UU/kYiYwlmRSPTufT6Hwy4sKtbR0ZY48xSRVGWtuPRu07Z9xcUlLBbLe/zIGl+q',
  'ewK0SCT/Emmtnt0cZk4ZFxYeKRQK377Ny3yefSz47G9/bn/6LO3WnQdUOi6PZc2a+mVOriRK7DJM',
  'TYzLVAzUrVPL0aHdvQeJZqb1Mp9n83ilT9FMSU03M61HRNeib1tamPXr3fXEqc+eqGdmavw8K1sg',
  'MSp/WsZzs09vMc3Hc95sb4FAoKujjZ2IIClSRuaLY8Fn8ws+iESi1LRMLW0tFot16058x3Yt/WZ7',
  '+8329vvJ58WLV28kOiGGDupzOTJaRorSMsPCo5jeOUmFhUV37yfUM65Ty8jAvmmjI8dDS0p4AoHw',
  'TFiEtpZW40ZWRUXFYeFRzn26dWrfOjv7dfKTZ1Q6VKqRtZVFSGg40whFXrspEoma2JaexdXQ1xvQ',
  'r/vhoFDsSpzaKZKpibGers4G/735BR/q1qk1adwIIrp954HrYOePX6I4nNYt7W/fKX2usJGRQavm',
  'TePult5MvmnbPqa63GuMa4P6pTeub96+n4iKiopatbDr07MLEY1y++Fk6IWVa7YKhEJba0ufCaOI',
  '6OyFK+3btqhZQ5+Ihv7Q99iJs/Nme4uL3zxHuRw9ceaXFes1NDTqm5tMmeRR5lyvc6d20bF3Y2/f',
  '79AWz+EjxdTaUZXfiK6KtXbKIOdt3gb/vV5jhlk1UI1SIKbWTuaOVs4LsgoL0jfHDFmib3x4+7Og',
  'kHOFhUUOHdv079NNRVMk14oZFK3Cl9naWPnN9sZ2QGfDR0xpPfNHC9RPZZojBOnbtzioX4rQIlUR',
  '8Z8rZEktU6SKX4BVtUVCltQ1RTLvikWQqihLiJNKR0jVU0Sq3mvHZInZDciSSlPdCKlP97dknAAR',
  'QpD+mzM9ICWoTVHUYPaE4biqZjco5w6WX+mK/AagUs5jQ1FbA9XfAITbKAAQJAAECQAQJAAECQBB',
  'AkCQAABBAqDqNGYDqWBRDKldrYb86h6UszQJlQ0AOLUDQJAAAEECQJAAECQABAkAECQABAmA1Gzw',
  'E/UbwqLia9uKutKvqHEm5FcHoKg1o0UCwKkdAIIEAAgSAIIEgCABIEgAgCABIEgAhMe6kCrf8U8K',
  'qgNQ1EgDyjmChSoek2iRABAkAAQJAEECAAQJAEECQJAAECQAQJAASOUqG0hBFQbqd9VcfmtWVM2E',
  'oqpA0CIB4NQOAEECAAQJAEECQJAAECQAQJAAECQAQmWDGqvM9XhFXXFXVJWA/NasnM9AQYsEgCAB',
  'IEgACBIAIEgACBIAggSAIAEAggRAqGxQuMqMYaCcz5tQVO2Ccj6pBC0SAIIEgCABAIIEgCABIEgA',
  'CBIAIEgACBIAobKBVPnatvo9QUP9noKhqC2JFgkAQQJAkAAQJABAkAAQJAAECQBBAgAECYBUrrJB',
  'OZ8aQEpZByC/sRMUVX8gv62hnGtGiwSAUzsABAkAQQIABAkAQQJAkAAQJABAkADkREMkEmErAKBF',
  'AkCQABAkAECQABAkAAQJAEECAAQJAEECQJAAECQAQJAAECQABAkAQQIABAkAQQJAkAAQJAD4d/4P',
  'jpU2VOx64s0AAAAASUVORK5CYII=',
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
