# 计费与订阅

计费与订阅由独立的 `billing` 路由领域提供，覆盖平台套餐目录、租户订阅、账单收款、租户自助计费与公开注册工作区。平台管理员在后台「计费与订阅」一级目录管理平台侧配置；租户管理员在工作台查看订阅、变更套餐并支付账单；访客可在注册页创建工作区并自动登录进入订阅总览（按套餐试用配置进入试用或直接出账）。

- 平台运营操作见[平台运营](./platform.md)。
- 租户自助与公开注册见[租户自助与注册](./self-service.md)。
- 数据模型、接口、巡检与支付结算见[后端与数据模型](./backend.md)。

## 模块边界

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 共享契约 | `packages/shared/src/billing` | 套餐、订阅、账单、变更预览类型与 Zod schema，API 契约，计费权限、价格与折算工具 |
| 设置 | `packages/shared/src/settings/modules/billing.ts` | 平台级 `billing` 运行时设置模块 |
| 数据模型 | `packages/server/src/db/schema/billing.ts` | 套餐及版本、订阅、变更、账单、计费账户与用量表 |
| 服务层 | `packages/server/src/services/billing` | 套餐版本、订阅生命周期、算价折算、账单与支付单、周期巡检、用量统计 |
| HTTP 路由 | `packages/server/src/routes/billing` | 平台管理、公开目录与租户自助 API；公开注册在 `/api/auth/register-workspace` |
| 前端页面 | `packages/web/src/pages/billing`、`packages/web/src/pages/signup` | 平台套餐/订阅/账单、租户订阅总览/套餐变更/我的账单、公开注册 |
| 前端数据访问 | `packages/web/src/hooks/queries/billing.ts` | 由 `billing*Contract` 派生的查询与变更 hooks |

计费域在路由装配中注册为核心业务域，不挂载单独的 License 功能门；套餐版本的功能集合继续参与租户菜单、页面与 API 的功能授权。

## 核心对象

```mermaid
flowchart LR
    Plan["套餐<br/>billing_plans"] --> Version["套餐版本<br/>billing_plan_versions"]
    Version --> Price["周期价格<br/>billing_plan_prices"]
    Version --> Feature["功能集合<br/>billing_plan_version_features"]
    Version --> Sub["租户订阅<br/>billing_subscriptions"]
    Sub --> Change["订阅变更<br/>billing_subscription_changes"]
    Sub --> Invoice["账单<br/>billing_invoices"]
    Invoice --> Item["账单明细<br/>billing_invoice_items"]
```

- **套餐**：包含编码、名称、等级 `tier`、可见性 `public` / `hidden`、状态 `enabled` / `disabled` 与排序。套餐内容按不可变版本管理，每个版本包含月付/年付价格（单位：分）、包含席位、加席单价、试用天数、功能集合与配额。每个套餐至多一个当前发布版本，公开目录只返回启用且公开的套餐及其最新发布版本。
- **订阅**：每个租户在 `trialing` / `active` / `past_due` / `suspended` 状态下至多一条有效订阅。订阅记录绑定套餐版本、价格、席位、计费周期、当前周期起止、试用截止、宽限截止、自动续费与到期取消标记。
- **订阅变更**：套餐、周期或席位的自助变更生成变更记录，生效方式为 `immediate` 或 `period_end`；待生效、已应用、已取消与失败状态独立留痕。
- **账单**：账单类型包含订阅首期、订阅续费、套餐变更补差、超量费用、手工账单与贷项通知；状态包含草稿、待支付、已支付、已作废、坏账与已退款。账单明细保存计费项、数量、单价、金额与账期。
- **计费账户**：记录租户试用是否已使用、余额与信用流水，实现同一租户试用资格不重复发放。

## 页面入口

所有计费菜单归属于独立一级目录「计费与订阅」。

| 使用方 | 页面 | 路由 | 主要能力 |
| --- | --- | --- | --- |
| 平台管理员 | 套餐管理 | `/system/billing/plans` | 创建/编辑套餐并发布新版本，配置价格、席位、试用、功能、配额与可见性，删除未引用套餐 |
| 平台管理员 | 订阅管理 | `/system/billing/subscriptions` | 为租户分配订阅，延长有效期，取消/恢复续费，停服与恢复服务，按关键字和状态筛选 |
| 平台管理员 | 账单管理 | `/system/billing/invoices` | 查询账单列表，按关键字/状态/类型筛选，标记线下已付与作废（详情与明细由详情接口返回） |
| 租户管理员 | 订阅总览 | `/billing/overview` | 查看当前订阅、套餐、计费周期、席位用量、已授权功能；取消或恢复自动续费 |
| 租户管理员 | 套餐变更 | `/billing/plans` | 查看公开套餐目录，提交套餐/周期变更；升级生成补差账单，降配与周期切换待周期末生效 |
| 租户管理员 | 我的账单 | `/billing/invoices` | 查看本租户账单列表，对待支付账单发起支付 |
| 公开访客 | 创建工作区 | `/signup` | 查看公开套餐并自助创建租户工作区，自动登录并进入订阅总览；可试用套餐进入试用 |

平台管理员在未选择租户视角时访问租户自助页面，会看到选择租户视角的引导页；选择租户或通过右上角切换视角后进入该租户的计费自助页面。

## 权限

计费权限定义在 `packages/shared/src/billing/permissions.ts`：

| 权限码 | 适用页面 | 说明 |
| --- | --- | --- |
| `billing:plan:list` / `create` / `update` / `publish` / `delete` | 平台套餐管理 | 平台管理接口声明 `platformOnly: true` |
| `billing:subscription:list` / `manage` | 平台订阅管理 | 平台管理接口声明 `platformOnly: true` |
| `billing:invoice:list` / `manage` | 平台账单管理 | 平台管理接口声明 `platformOnly: true` |
| `billing:self:view` | 租户订阅总览 / 套餐变更 / 我的账单 | 查看当前租户订阅、公开套餐与账单 |
| `billing:self:manage` | 租户订阅总览 / 套餐变更 / 我的账单 | 变更套餐、取消/恢复续费、支付账单 |

平台接口同时要求平台管理员身份；租户管理员只拥有本租户自助权限，普通租户用户默认不获得计费自助权限。菜单页面读权限由 `packages/shared/src/seed/menus/page-permissions.ts` 映射。

## 与其他模块的关系

- **身份与租户**：租户与用户席位受订阅状态与席位约束，新建租户会同时创建初始订阅；详见[多租户指南](../backend/multi-tenant.md)。
- **支付中心**：租户在线支付账单时通过平台级支付应用创建 `bizType = 'saas_invoice'` 的支付订单，支付成功事件由本地结算消费者核销账单并生效订阅变更；详见[支付中心](../payment/index.md)与[计费后端](./backend.md)。
- **运行时设置**：平台级 `billing` 模块配置自助注册、默认试用套餐、宽限期、账单期限与前缀、自动停服、税率与平台收款支付应用；详见[运行时设置](../backend/settings.md)。
- **功能授权**：订阅所绑定的套餐版本提供租户功能集合，参与菜单与 API 门控；详见[功能授权](../backend/licensing.md)。
- **权限与组织**：租户管理、用户管理及角色授权入口见[权限与组织](../iam/index.md)。
