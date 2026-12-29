# 后端与数据模型

计费域由 `packages/shared/src/billing`、`packages/server/src/services/billing` 与 `packages/server/src/routes/billing` 组成；公开注册工作区位于 `services/identity/workspace-signup.service.ts`。接口的方法、参数与响应以共享契约及 `/api/docs`、`/api/openapi.json` 为准。

## 数据模型

| 表 | 归属 | 说明 |
| --- | --- | --- |
| `billing_plans` | 平台全局 | 套餐主表：编码、名称、描述、等级、可见性、状态、排序、备注 |
| `billing_plan_versions` | 平台全局 | 套餐不可变版本：版本号、状态 `draft/published/retired`、试用天数、配额 JSON、发布时间 |
| `billing_plan_prices` | 平台全局 | 版本周期价格：币种、周期 `month/year`、金额、包含席位、加席单价、状态 |
| `billing_plan_version_features` | 平台全局 | 套餐版本功能集合：`plan_version_id` + `feature_key` |
| `billing_profiles` | 严格租户 | 租户开票资料：抬头、税号、地址、电话、邮箱、开户行与账号 |
| `billing_accounts` | 严格租户 | 计费账户：币种、信用余额、`trial_used` |
| `billing_credit_ledger` | 严格租户 | 账户信用流水：金额、变动后余额、类型、引用与备注 |
| `billing_subscriptions` | 严格租户 | 订阅：套餐/版本/价格、状态、席位、币种、周期、自动续费、试用/周期/宽限/结束时间、来源 |
| `billing_subscription_changes` | 严格租户 | 订阅变更：起止套餐版本/价格/席位/周期、生效模式与时间、状态、报价快照、关联账单 |
| `billing_invoices` | 严格租户 | 账单：账单号、订阅/变更、类型、状态、币种、小计/折扣/税/总额/已付/待付、到期/签发/支付时间、账期、快照、支付单号与方式、备注 |
| `billing_invoice_items` | 严格租户 | 账单明细：计费项、描述、数量、单价、金额、账期、指标 |
| `billing_invoice_requests` | 严格租户 | 租户开票申请：类型、抬头、税号、联系方式、银行信息、状态与处理记录 |
| `billing_usage_events` | 严格租户 | 用量明细事件（append-only，默认保留 365 天） |
| `billing_usage_rollups` | 严格租户 | 用量聚合快照 |

套餐目录四张表与 `tenants` 属于平台全局表；其余 10 张 `billing_*` 表为直接带 `tenant_id` 的严格租户表，启用 `ENABLE + FORCE ROW LEVEL SECURITY` 与 `tenant_isolation` 策略。`billing_subscriptions` 通过部分唯一索引 `billing_subscriptions_active_tenant_unique` 保证每个租户至多一条 `trialing` / `active` / `past_due` / `suspended` 订阅。缓存失效由 `0011_billing_cache_invalidation.sql` 为 `billing_plans`、`billing_plan_versions`、`billing_plan_version_features`、`billing_subscriptions` 注册 `notify_cache_invalidate` 触发器，经 `invalidation-bus` 广播到全部实例。

## 共享契约与权限

- 契约根路径：`/api/billing/plans`（`billingPlanContract`）、`/api/billing/subscriptions`（`billingSubscriptionContract`）、`/api/billing/invoices`（`billingInvoiceContract`）、`/api/billing/me`（`billingSelfContract`）、`/api/public/billing`（`billingPublicContract`）。
- 公开注册：`POST /api/auth/register-workspace`（`authContract.registerWorkspace`），公开端点并挂载敏感操作限流。
- 计费域权限注册表为 `BILLING_PERMISSIONS`：`billing:plan:*`、`billing:subscription:*`、`billing:invoice:*` 为平台权限，`billing:self:view/manage` 为租户自助权限。
- 平台管理接口声明 `platformOnly: true`；自助接口要求租户上下文与对应自助权限；平台公开目录与注册端点为匿名接口。
- 写操作使用命令幂等：创建套餐、更新套餐、发布版本、删除套餐、分配订阅、延长、取消、恢复、状态变更、自助变更/取消/恢复与账单操作要求 `Idempotency-Key`；账单支付为自然幂等，重复请求复用当前有效支付单。

## API 一览

### 平台套餐

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/billing/plans` | `billing:plan:list` | 套餐分页列表，支持名称/编码关键字、状态与可见性筛选 |
| `GET` | `/api/billing/plans/{id}` | `billing:plan:list` | 套餐详情与当前版本 |
| `POST` | `/api/billing/plans` | `billing:plan:create` | 创建套餐并发布 `v1` |
| `PUT` | `/api/billing/plans/{id}` | `billing:plan:update` | 更新套餐基础属性 |
| `POST` | `/api/billing/plans/{id}/versions` | `billing:plan:publish` | 发布新套餐版本并退役上一发布版本 |
| `DELETE` | `/api/billing/plans/{id}` | `billing:plan:delete` | 删除未被订阅引用的套餐 |
| `GET` | `/api/public/billing/plans` | 匿名 | 公开、启用套餐及最新发布版本 |

### 平台订阅

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/billing/subscriptions` | `billing:subscription:list` | 订阅分页列表，支持租户名称/编码与状态筛选 |
| `GET` | `/api/billing/subscriptions/{id}` | `billing:subscription:list` | 订阅详情 |
| `POST` | `/api/billing/subscriptions` | `billing:subscription:manage` | 分配订阅；未指定套餐时回退默认试用套餐 |
| `POST` | `/api/billing/subscriptions/{id}/extend` | `billing:subscription:manage` | 延长订阅有效期 |
| `POST` | `/api/billing/subscriptions/{id}/cancel` | `billing:subscription:manage` | 取消订阅或标记到期取消 |
| `POST` | `/api/billing/subscriptions/{id}/reactivate` | `billing:subscription:manage` | 恢复/重新激活订阅 |
| `POST` | `/api/billing/subscriptions/{id}/status` | `billing:subscription:manage` | 设置 `active` / `suspended` |

### 平台账单

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/billing/invoices` | `billing:invoice:list` | 账单分页列表，支持账单号/租户名关键字、状态与类型筛选 |
| `GET` | `/api/billing/invoices/{id}` | `billing:invoice:list` | 账单详情与明细 |
| `POST` | `/api/billing/invoices/{id}/mark-offline-paid` | `billing:invoice:manage` | 标记线下已付并结算订阅变更/周期 |
| `POST` | `/api/billing/invoices/{id}/void` | `billing:invoice:manage` | 作废账单并取消关联待生效变更 |

### 租户自助

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/billing/me/overview` | `billing:self:view` | 当前订阅、套餐版本、生效功能、席位用量与配额 |
| `GET` | `/api/billing/me/change-preview` | `billing:self:view` | 套餐/周期/席位变更预览与折算 |
| `POST` | `/api/billing/me/change-plan` | `billing:self:manage` | 提交套餐变更 |
| `POST` | `/api/billing/me/cancel` | `billing:self:manage` | 取消自动续费（到期不续费） |
| `POST` | `/api/billing/me/resume` | `billing:self:manage` | 恢复自动续费 |
| `GET` | `/api/billing/me/invoices` | `billing:self:view` | 当前租户账单列表（状态筛选、分页） |
| `GET` | `/api/billing/me/invoices/{id}` | `billing:self:view` | 当前租户账单详情与明细 |
| `POST` | `/api/billing/me/invoices/{id}/pay` | `billing:self:manage` | 创建账单支付单 |

## 订阅与计费规则

### 状态与权益

订阅状态：`trialing`、`active`、`past_due`、`suspended`、`expired`、`canceled`。

- 多租户模式下，功能权益由 `lib/tenant-package.ts` 的 `getTenantPackageFeatureSet(tenantId)` 计算：读取最新订阅关联的套餐与版本功能；仅订阅处于 `trialing`、`active`、`past_due` 且套餐启用时返回功能集合，其余状态或套餐禁用返回空集（fail-closed）。单租户模式、租户为空或平台视角返回 `null` 表示不受套餐功能限制。
- 功能集合缓存为进程内 60 秒 TTL；`tenants` 与 `billing_subscriptions` 按租户失效、`billing_plans` / `billing_plan_versions` / `billing_plan_version_features` 全量失效，业务写路径同时调用 `invalidateTenantEntitlements()`。
- 订阅最新状态同时用于租户席位上限：`getTenantUserLimit` 读取最新订阅状态与席位数，仅 `trialing` / `active` / `past_due` 返回席位数，其他状态或无订阅返回 0；多租户关闭或租户为空返回 `null`（不限制）。`reserveTenantSeats` 在事务 advisory lock 内校验部署 License `maxUsers` 与租户订阅席位，统计租户全部用户（含禁用用户）；订阅席位超限直接返回 400，License 超限在 `required` 模式返回 400、`warn` 模式记录事件。
- 总览用量 `getTenantUsage` 取最新订阅的席位与套餐版本配额，用户数按租户统计。

### 变更与折算

`buildChangeQuote` 校验目标套餐启用、公开（`visibility = public`）且版本已发布；目标版本、周期与席位都与当前订阅相同时拒绝；`changePlan` 在同一订阅存在 `pending` 状态变更时拒绝新变更。升级判定为：

```text
非试用 && 周期不变 && (目标套餐等级更高 || 同等级且目标月付价格更高)
```

- 试用期任何变更都为 `immediate`，立即更新订阅套餐/价格/席位且不生成账单。
- 升级为 `immediate` 时，使用 `packages/shared/src/billing/pricing.ts` 的 `computeProration` 计算剩余周期比例、抵扣额与补差。`netAmount > 0` 时创建 `pending` 变更与 `proration` 账单，支付或线下核销后应用。`netAmount <= 0` 时立即应用，负差额记入计费账户余额流水。
- 降配、周期切换、非升级变更均为 `period_end`：创建待生效变更，不生成账单；周期巡检到期应用。
- `applyPendingChangeWithin` 应用变更时更新订阅套餐、版本、价格、周期、席位并标记变更 `applied`，刷新功能缓存。
- 账单作废时，若账单关联待支付变更则将变更标记为 `canceled`，允许重新发起变更。

### 计费巡检

系统调度任务 `billing-cycle` 每 5 分钟执行一次（支持手动执行），由 `services/billing/cycle.service.ts` 的 `runBillingCycle()` 完成：

1. **应用周期末变更**：扫描 `status = pending`、`effective_mode = period_end` 且 `effective_at <= now` 的变更并应用。
2. **处理到期订阅**：
   - `trialing` 且 `trial_ends_at <= now`：按当前订阅周期金额生成 `subscription` 账单，更新周期起止、置为 `past_due` 并写入 `graceEndsAt = now + graceDays`；
   - `active` 且 `current_period_end <= now`：若 `cancelAtPeriodEnd` 为真或 `!autoRenew` 则置为 `expired` 并写入 `endedAt`；否则生成 `renewal` 账单、滚动到下一周期、置为 `past_due` 并写入宽限截止时间。
3. **自动停服**：`autoSuspend = true` 时，扫描 `past_due` 且 `grace_ends_at <= now` 的订阅置为 `suspended`。

账单创建读取计费设置 `invoicePrefix` 与 `invoiceDueDays`。调用方在事务外读取设置并传入创建参数，事务内不调用设置读取。账单详情、明细、快照与账单编号在创建时固化；重复巡检因订阅状态已变为 `past_due`/`expired` 不重复出账。

### 租户门禁

`middleware/billing-state.ts` 的 `assertTenantBillingAccess` 在 `authMiddleware` 认证后、多租户模式下读取租户最新订阅状态：

- 状态为 `suspended`、`expired`、`canceled` 时，白名单外管理端接口返回 403；白名单包括 `/api/auth/`、`/api/billing/me/`、`/api/settings/`、`/api/frontend-errors`、`/api/health`、`/api/ws`、`/api/announcements`。
- `trialing`、`active`、`past_due` 正常放行；平台管理员全局视角（`tenantId === null`）与单租户模式不受该门禁限制。无订阅时不触发该门禁（新增用户仍受席位上限 0 约束）。
- 平台「恢复服务」或重新激活后状态恢复 `active`，管理端业务接口恢复可用；租户自身 `status = disabled` 由主体存活校验拒绝认证。

## 支付结算

### 创建支付单

租户对 `open` 账单发起支付时，`payInvoice` 解析平台收款支付应用：

1. 若 `billing.platformPaymentApplicationId` 已配置：应用必须存在、`tenantId = null`（平台级）且状态启用，否则返回 400 并说明支付应用配置问题。
2. 未配置时自动选择启用的平台级支付应用：不存在或存在多个均返回 400，提示在计费设置中配置唯一平台支付应用。

支付应用确定后以租户无关的平台支付作用域调用支付门面创建订单：`tenantId = null`、`applicationId = 平台支付应用`、`bizType = 'saas_invoice'`、`bizId = 账单号`、`amount = amountDue`、`currency = 'CNY'`、`payMethod` 由请求指定、`userId` 为当前管理员、支付单有效期 30 分钟。返回 `orderNo`、`paymentNo` 与 `payParams`。支付中心按业务单维护支付意图与有效支付尝试，同一账单进行中的相同支付请求复用当前支付单。

### 支付成功结算

支付中心本地结算服务提供 `registerSaasInvoiceSettlementHandler`，`bootstrap/subscribers.ts` 在启动时注册 `billing-saas-invoice-settlement` 处理器：

- 在 `settlePaymentEventWithin` 处理 `payment.succeeded` 且 `bizType = 'saas_invoice'` 时调用结算处理器；按 `event.bizId`（账单号）锁定对应账单。
- 校验币种与金额等于账单 `amountDue`；账单已支付且 `paidPaymentNo` 与事件订单号相同视为幂等成功，已由其他支付单支付或状态非 `open` 时抛错。
- 结算更新账单为 `paid`、`amountPaid = amountDue`、`amountDue = 0`、写入 `paidAt`、`paidPaymentNo = event.orderNo`、`paidMethod = 'online'`。
- 调用 `settleSubscriptionForPaidInvoiceWithin`：若账单关联变更则应用变更；若为 `subscription` / `renewal` 账单则激活对应订阅周期。
- 刷新租户功能缓存。

## 公开注册工作区

`services/identity/workspace-signup.service.ts` 的 `registerWorkspace` 处理 `POST /api/auth/register-workspace`：

1. 校验多租户模式、`auth.allowRegistration`、`billing.selfServiceSignupEnabled` 与密码策略；任一注册开关关闭返回 403。
2. 按 `planCode` 查找启用且公开的套餐；套餐不可用返回 400。租户编码可显式传入或由服务端生成 `t` + 8 位十六进制；重复编码返回 400。
3. 单事务内创建租户、初始化租户默认数据、创建来源为 `self_service` 的订阅与 `tenant_admin` 角色/管理员用户。订阅按套餐试用天数与 `trial_used` 判定：可试用时进入 `trialing` 并标记试用已用；否则进入 `active` 并使用计费设置的 `invoicePrefix` / `invoiceDueDays` 立即生成首期 `subscription` 账单。
4. 通过 `finalizeLogin` 签发登录会话与令牌；响应包含 `user`、`token`（浏览器下 refresh token 通过 HttpOnly Cookie 下发）与 `tenantCode`。
5. 接口挂载 `sensitiveRateLimit`（内置规则默认每 IP 每小时 5 次）。

## 设置与默认值

`billing` 设置模块由 `packages/shared/src/settings/modules/billing.ts` 定义，平台作用域、`platformOnly: 'multi-tenant'`、读写权限为 `system:setting:view` / `system:setting:update`。公开投影仅包含 `selfServiceSignupEnabled`、`defaultTrialPlanCode`、`graceDays`。字段清单见[平台运营 · 计费设置](./platform.md#计费设置) 与 [运行时设置](../backend/settings.md)。

## 验证入口

- 核心回归、接口快照与权限边界：`packages/server/src/__snapshots__/domains/billing.json`、`packages/server/src/app.contract.test.ts`。
- 席位与租户约束：`packages/server/src/lib/tenant-quota.test.ts`、`packages/server/src/lib/tenant-package.test.ts`。
- 租户列表与订阅摘要聚合：`packages/server/src/services/identity/tenants.service.test.ts`。
- 前端请求路径与服务端契约的一致性由 `packages/web/src/lib/api-conformance.test.ts` 校验。
