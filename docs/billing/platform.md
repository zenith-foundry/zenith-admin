# 平台运营

平台管理员在「计费与订阅」目录下管理套餐、订阅与账单，并在「系统设置 → 租户计费」维护计费策略。页面读权限与操作权限由 `billing:plan:*`、`billing:subscription:*`、`billing:invoice:*` 控制，所有管理接口声明为平台专属。

## 套餐管理

入口：`/system/billing/plans`。

- **新建套餐**：填写编码（小写字母开头，仅小写字母、数字、下划线与短横线，2–50 字符）、名称、等级、可见性、排序、描述/备注、试用天数、包含席位、加席单价、月付/年付价格、功能集合与配额。创建时直接生成并发布 `v1`。
- **版本发布**：页面编辑套餐时同时提交基础属性与版本配置：更新名称、描述、等级、可见性、排序与备注，并发布一个新的套餐版本；编辑表单中的编码不可修改。API 也支持单独调用更新接口修改基础属性或 `status`，以及通过发布版本接口追加版本。发布新版本时将原发布版本标记为 `retired`，新版本成为当前版本。已有订阅继续绑定原版本，新订阅、公开目录与租户自助切换使用最新发布版本。
- **公开目录**：公开目录接口 `GET /api/public/billing/plans` 只返回启用且 `visibility = public` 的套餐，按 `tier`、`sort`、`id` 升序，展示最新发布版本的价格、席位、试用、功能与配额。
- **显示语义**：`visibility = hidden` 的套餐不进入公开目录与注册页；平台侧仍可在套餐列表筛选与查看。`status = disabled` 的套餐不进入公开目录，租户功能权益按空集处理，新分配与变更被拒绝。
- **删除**：未被任何订阅引用的套餐可删除；存在订阅引用时返回 409 并保留数据，提示无法删除。
- **列表筛选**：支持按套餐名称/编码关键字、状态（启用/禁用）与可见性（公开/隐藏）筛选，支持分页。

## 订阅管理

入口：`/system/billing/subscriptions`。

### 分配订阅

- 平台可为尚无有效订阅的租户分配套餐。分配表单包含租户、套餐、计费周期、试用天数（可覆盖）与席位数（可覆盖）；页面套餐选项来自公开套餐目录，API 未指定套餐时回退计费设置 `defaultTrialPlanCode`。
- 租户已有 `trialing`、`active`、`past_due` 或 `suspended` 订阅时返回 409，提示使用套餐变更或续费操作。
- `trialDays` 未覆盖时使用套餐版本试用天数；仅在试用天数大于 0、租户计费账户尚未使用过试用且来源不是赠送时进入 `trialing`，否则直接 `active`。
- 年付/月付价格与包含席位来自目标套餐版本价格，自定义席位按 `席位费 = 价格金额 + max(0, 实际席位 - 包含席位) × 加席单价` 计算，单位均为分。
- 平台分配不生成账单；后续由周期巡检生成试用转正或续费账单，租户升级补差生成账单，自助注册在无试用或已用过试用时生成首期账单。

### 订阅操作

页面提供延长有效期、停服 / 恢复服务与取消续费 / 恢复续费；立即取消、状态设置与重新激活也通过平台订阅 API 提供。

| 操作 | 行为 |
| --- | --- |
| 延长有效期 | 时长 1–3650 天。试用订阅延长 `trialEndsAt` 与 `currentPeriodEnd` 并保持 `trialing`；其他订阅从当前周期结束与当前时间的较晚者顺延，将订阅置为 `active` 并清除宽限截止、结束时间与到期取消标记。写操作使用命令幂等键，相同幂等键重放不重复延长 |
| 取消续费 | `POST /api/billing/subscriptions/{id}/cancel`，默认 `immediate = false`，设置 `cancelAtPeriodEnd = true` 并保留原因；当前周期内仍保持可用，周期结束时由巡检将订阅置为 `expired` |
| 立即取消 | `immediate = true` 时状态置为 `canceled`、写入 `endedAt` 并设置到期取消标记；租户管理端业务接口由计费状态门禁拒绝 |
| 停服 | `POST /api/billing/subscriptions/{id}/status` 传 `suspended`，租户管理端业务接口返回 403，功能权益为空；认证、自助计费与设置等白名单入口仍可访问 |
| 恢复服务 / 重新激活 | `POST /api/billing/subscriptions/{id}/reactivate` 将订阅恢复为 `active`，清除 `cancelAtPeriodEnd`、`graceEndsAt` 与 `endedAt`；若原周期已结束则从当前时间重新计算一个计费周期。页面「恢复服务」与「恢复续费」均调用该操作 |
| 状态设置 | `POST /api/billing/subscriptions/{id}/status` 只接受 `active` / `suspended`；设为 `active` 时清除宽限截止与结束时间 |

订阅列表支持租户名称/编码关键字与状态筛选；详情接口返回套餐、版本、价格、席位、周期、试用、宽限与来源等字段。

## 账单管理

入口：`/system/billing/invoices`。

- **列表与详情**：列表支持账单号/租户名称关键字、状态与类型筛选和分页，页面为待支付账单提供「标记线下已付」与「作废」操作。详情接口返回账单明细（计费项、数量、单价、金额、账期）、计费快照、支付时间、支付方式与支付单号。
- **线下核销**：仅待支付/草稿账单可标记线下已付（页面操作入口对待支付账单展示）。核销将状态置为 `paid`、`amountPaid = amountDue`、`amountDue = 0`、`paidMethod = offline` 并写入支付时间；若账单关联待生效变更则应用该变更，订阅首期/续费账单会激活对应订阅周期并恢复 `active`。
- **作废账单**：仅待支付/草稿账单可作废。作废将状态置为 `void`，账单不可再支付；若关联待支付订阅变更，则同步取消该变更并保留当前订阅内容。已支付账单不可作废、不可再次支付，也不可重复线下核销。
- **账单编号与期限**：创建账单时使用计费设置 `invoicePrefix` 生成账单号前缀，按 `invoiceDueDays` 计算 `dueAt = issuedAt + invoiceDueDays` 天。

## 计费设置

入口：`/system/settings` → 模块「租户计费」（`billing`），平台级作用域；多租户模式下仅平台管理员可读写。

| 设置项 | 默认值 | 作用 |
| --- | --- | --- |
| `selfServiceSignupEnabled` | `false` | 开放自助注册工作区；需同时开启「登录与注册」中的 `allowRegistration` 与多租户模式，且为公开投影字段 |
| `defaultTrialPlanCode` | `professional` | 创建租户或分配订阅未指定套餐时使用的默认套餐编码；公开投影字段 |
| `graceDays` | `7` | 试用结束或订阅周期结束出账后进入 `past_due` 的宽限天数，宽限期内功能保持可用；公开投影字段 |
| `invoiceDueDays` | `7` | 新账单默认支付期限（天） |
| `dunningReminderDays` | `[1, 3, 7]` | 催缴提醒天数配置（数组） |
| `autoSuspend` | `true` | 宽限期结束后是否在周期巡检中自动停服 |
| `suspendRetentionDays` | `30` | 停服后租户数据保留天数配置 |
| `taxIncluded` | `true` | 套餐价格是否为含税价 |
| `taxRatePercent` | `6` | 默认税率（%） |
| `invoicePrefix` | `INV` | 账单号前缀（1–16 字符） |
| `platformPaymentApplicationId` | `null` | 平台收款支付应用 ID；为空时自动选择唯一的启用平台级支付应用 |
| `supportEmail` | 空字符串 | 计费支持邮箱 |

`selfServiceSignupEnabled`、`defaultTrialPlanCode`、`graceDays`、`invoiceDueDays`、`autoSuspend`、`invoicePrefix` 与 `platformPaymentApplicationId` 已接入注册、出账、周期巡检和账单支付流程；`dunningReminderDays`、`suspendRetentionDays`、`taxIncluded`、`taxRatePercent` 与 `supportEmail` 当前作为平台计费配置保存与查询，不参与自动催缴、停服数据清理、税额计算或账单展示。

设置模块支持平台级覆盖、`baseToken` 并发校验与版本历史/恢复；保存后会刷新公共投影缓存。字段边界与保存语义见[运行时设置](../backend/settings.md)。

## 租户与设置联动

- 租户列表与概览展示当前套餐、订阅状态、席位上限、用户数与当前周期结束时间；统计接口还返回部门、角色、岗位数量与套餐功能数。`seatLimit` 来自当前订阅席位。
- 平台管理员通过租户状态控制租户账号启停。多租户模式下，订阅状态也控制管理端业务接口访问，新增用户同时受订阅席位与部署 License 席位约束。具体规则见[多租户指南](../backend/multi-tenant.md#用户席位与计费门禁)。
- 发布套餐版本、变更订阅或修改套餐/功能后，相关租户功能集缓存即时失效，菜单与 API 功能门控同步更新。
