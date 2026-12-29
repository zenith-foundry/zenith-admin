# 小程序管理

小程序管理是独立于公众号的微信小程序服务端能力与运营后台模块，覆盖账号凭证、小程序端登录、用户、小程序码、订阅消息、内容安全、客服会话、版本发布、通知中心订阅消息渠道、官方数据统计与隐私指引。

## 能力范围

| 能力 | 说明 |
| --- | --- |
| 小程序账号 | AppID / AppSecret、消息推送 Token / EncodingAESKey、默认账号、测试连接；消息推送回调地址 `/api/public/miniprogram/callback/{accountId}` |
| 小程序登录 | `POST /api/public/miniprogram/{accountId}/auth/login`：`wx.login` code 调用 `jscode2session`，可选 `phoneCode` 走手机号快速验证；按 unionid / 手机号合并已有会员，未匹配且账号开启自动建会员时创建会员并签发会员令牌（双 Token） |
| 小程序用户 | openid / unionid / 手机号（契约声明敏感字段脱敏）/ 状态（正常 / 拉黑）/ 绑定已有会员 |
| 小程序码 | 调用 `getwxacodeunlimit` 生成小程序码（PNG base64 单独存储，列表不读取大列），支持按账号 / 搜索 / 版本筛选与删除；公开登录携带 `scene` 时累加对应小程序码扫码次数 |
| 订阅消息 | 模板同步（`wxaapi/newtmpl/gettemplate`）、手工登记 / 编辑模板与字段映射、手动发送（`cgi-bin/message/subscribe/send`）与发送日志；`POST /api/public/miniprogram/{accountId}/subscribe-consents` 上报用户订阅授权 |
| 通知中心接入 | 新增 `miniprogram` 通知渠道，事件目录（`marketing.award.won`、`member.lifecycle.onboarding`、`member.lifecycle.expiring`）开放该渠道并进入偏好矩阵与策略中心；「通知绑定」把事件映射到订阅模板、跳转页面、跳转版本与字段模板（支持 `{{事件变量}}` 与内置 `{{now}}`），派发时按绑定渲染字段并调用订阅消息接口，发送记录与授权余量同步维护 |
| 内容安全 | 文本同步检测（`wxa/msg_sec_check` v2）与媒体异步检测（`wxa/media_check_async`，`wxa_media_check` 回调按 `trace_id` 回写结果） |
| 客服会话 | 消息推送回调写入用户消息并维护会话未读数；后台查看消息、通过客服消息接口（`cgi-bin/message/custom/send`）回复、关闭会话 |
| 版本与发布 | 登记 CI 上传的版本号，提交审核 / 撤回 / 同步审核状态、发布、分阶段灰度与取消、版本回退；体验成员绑定 / 解绑 |
| 支付配置校验 | 检查当前租户是否存在 `wechatAppId` 与该小程序 AppID 一致的微信支付渠道配置 |
| 官方数据统计 | 同步微信 datacube 的访问趋势、新老用户留存与页面访问数据并落库快照（`miniprogram_stats_snapshots`），支持按日期范围同步与查看最近一次快照 |
| 隐私指引 | 隐私指引版本管理（同账号版本号递增、收集信息项与联系方式），支持发布与删除草稿，同账号仅保留一个已发布版本；公开接口 `GET /api/public/miniprogram/{accountId}/privacy` 返回当前已发布内容 |

## 沙箱与演示数据

AppID 以 `wxdemo` 开头的小程序账号走本地沙箱（`packages/server/src/lib/wechat/sandbox.ts`），无需真实微信凭证即可联调：

- `jscode2session` 按 `appId + code` 生成稳定 openid / unionid；
- 手机号快速验证返回演示手机号；
- 订阅消息模板同步返回 `demo-subscribe-order`、`demo-subscribe-activity`；
- 小程序码生成返回占位 PNG，版本审核 / 发布 / 体验成员接口返回成功；
- datacube 统计接口返回访问趋势、留存与页面访问演示数据。

种子数据包含：演示小程序账号（`wxdemoapplet0001`）、2 个用户、2 个订阅消息模板、2 条内容检测记录、2 个客服会话与消息、3 个版本（1.0.0 已发布 / 1.1.0 待发布 / 1.2.0 开发中）、1 个体验成员、1 条通知中心订阅消息绑定（`marketing.award.won`）与 1 份已发布隐私指引。

## 权限与菜单

菜单根节点为 `21000`（「小程序管理」），包含小程序账号、小程序用户、小程序码、订阅消息模板、订阅消息发送、内容安全、客服会话、版本与发布（内含体验成员）、通知绑定、数据统计与隐私指引。新功能键为 License `miniprogram`，可在功能授权中独立开关。

## 约束说明

- 外部微信调用（测试连接、同步模板、生成小程序码、发送订阅消息、内容检测、版本审核 / 发布 / 灰度 / 回退、体验成员绑定、同步 datacube 统计）均以 `durable` 命令提交，由 Worker 的 `command-effects` 执行并支持幂等重试。
- 通知中心的小程序订阅消息渠道在派发时按「通知绑定」解析目标账号、模板与字段映射，优先使用 `channelOptions.miniprogram` 显式参数；发送成功扣减授权余量并写入发送日志。
- 公开回调路由 `POST /api/public/miniprogram/callback/{accountId}` 验签并支持兼容 / 安全模式 AES 解密，报文大小限制 64KB，并带 Redis 重放缓存。
- 代码上传不在服务端完成：由 CI / 微信开发者工具使用版本号上传后，在后台登记版本并触发提审与发布。
