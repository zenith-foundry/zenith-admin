# Zenith Admin — 项目架构导航

Zenith Admin 是一个基于 **Hono + React + Drizzle ORM** 的模块化全栈后台系统，采用 pnpm workspace 管理。
后端是模块化单体，提供 API、后台运行时和 CMS 前台渲染；前端提供多个应用入口，共享层统一前后端契约。

## 文档定位

本文件只维护稳定的架构事实：系统边界、工作区职责、依赖方向、运行时链路和文档入口。
字段约定、代码模板、组件用法、运行参数与验收步骤不在这里重复维护。

- 修改代码前先读本次涉及的硬约束。后端及全局见 [constraints.md](.agents/skills/zenith/references/constraints.md)，
  前端见 [constraints-frontend.md](.agents/skills/zenith/references/constraints-frontend.md)。
- 涉及列表页或表格时，直接定位[搜索栏与表格](.agents/skills/zenith/references/constraints-frontend.md#搜索栏与表格)，
  核对多标签列、日期时间列和操作列。布局细节见[表格列宽](.agents/skills/zenith/references/ui-patterns.md#表格列宽)与
  [操作列](.agents/skills/zenith/references/ui-patterns.md#操作列)。
  完工按 [CRUD 完成标准](.agents/skills/zenith/SKILL.md#crud-完成标准)逐项复核，并在桌面和窄屏实测。
- CRUD、模块修改、异步任务和版本发布等场景，按 [Zenith Skill](.agents/skills/zenith/SKILL.md) 进入对应流程。

---

## 系统上下文

```mermaid
flowchart LR
    subgraph Clients["客户端形态"]
        Admin["管理后台"]
        Member["会员前台"]
        Approval["移动审批"]
        Public["公开 / 嵌入页"]
        CmsSite["CMS 前台站点"]
        Desktop["Electron"]
    end

    Web["@zenith/web"]
    SDK["@zenith/analytics-sdk"]
    Shared["@zenith/shared"]
    HostAgent["@zenith/host-agent"]

    subgraph Backend["@zenith/server · 模块化单体"]
        API["Hono API"]
        CmsFrontend["CMS SSR / 静态化"]
        Runtime["Worker / Subscriber"]
    end

    DB[("PostgreSQL")]
    Redis[("Redis")]
    Storage["文件存储"]
    External["外部平台"]

    Admin --> Web
    Member --> Web
    Approval --> Web
    Public --> Web
    CmsSite --> CmsFrontend
    Desktop -->|"承载 Web 产物"| Web
    Web -->|"HTTP / WebSocket"| API
    Web --> SDK
    CmsFrontend -->|"浏览器 islands"| SDK
    SDK --> API
    API -->|"业务数据 / 作业投递"| DB
    API --> Redis
    API --> Storage
    API --> External
    Runtime -->|"业务数据 / 作业执行"| DB
    Runtime --> Storage
    Runtime --> External
    CmsFrontend --> DB
    CmsFrontend --> Redis
    CmsFrontend --> Storage
    Backend -->|"宿主运维"| HostAgent

    Shared -. "类型、校验、运行时契约" .-> Web
    Shared -. "类型、校验、运行时契约" .-> API
    Shared -. "事件契约" .-> SDK
    Shared -. "宿主执行协议" .-> HostAgent
```

### 核心边界

- **Web 是交互边界**：负责界面、路由、客户端状态和 API 调用，不直接访问基础设施。
- **Server 是业务权威边界**：负责认证授权、业务规则、事务、任务编排、CMS 渲染和外部集成。
- **Shared 是契约边界**。每个业务域的 API 契约（实体 schema、操作的方法 / 路径 / 入参 / 响应）定义在
  `packages/shared/src/{domain}/contracts/`，服务端路由、前端数据访问与 OpenAPI 文档都由它派生。
  Shared 还提供校验、常量和无基础设施依赖的工具。
- **PostgreSQL 是主数据源**：承载业务数据、领域事件 Outbox 与 pg-boss 作业队列；Redis 承载会话、限流和跨进程 pub/sub 等运行时状态；文件存储保存二进制对象。
- **Worker 与 Subscriber 是后端运行时的一部分**：处理异步、可重试、调度和跨域副作用。
- **Host Agent 是宿主运维的执行边界**。它独立于 API 和 Worker 运行，由服务端调用以执行宿主命令、终端、文件、网络诊断和 Docker 操作。

---

## 主要目录职责与依赖

| 目录 | 架构职责 |
| --- | --- |
| `packages/server` | Hono API、CMS SSR/静态化、领域服务、持久化、后台任务、事件订阅与基础设施适配 |
| `packages/web` | React 多入口应用、页面与组件、查询缓存和请求适配 |
| `packages/shared` | 领域类型、Zod schema、常量、跨运行时工具和 seed |
| `packages/workflow-engine` | 流程引擎纯内核：Token 推进、图执行、表达式与仿真运行时；只依赖 `shared`，不访问数据库与基础设施 |
| `packages/analytics-sdk` | 浏览器行为、性能、错误与会话回放采集（含 CMS 采集入口） |
| `packages/host-agent` | 独立的宿主运维执行进程，复用 Shared 的 Host Agent 协议 |
| `packages/electron` | 桌面容器、主进程、preload 与在线升级，封装 Web 构建产物 |
| `docs` | 架构、产品、开发与部署文档 |

依赖保持单向：

- `shared` 位于依赖图底部，不依赖 `server` 或 `web`；`workflow-engine` 只依赖 `shared`，由 `server` 装配，不引入 DB、租户、上下文、事件或通知等基础设施；
- `server`、`web`、`analytics-sdk` 和 `host-agent` 复用 `shared` 契约；
- `web` 与 `server` 不直接导入彼此代码，只通过网络协议协作；
- `electron` 复用 Web 产物，不承载后端业务逻辑。

---

## 业务域组织

系统按业务域纵向切分，而不是按技术层形成彼此割裂的功能。一项完整能力通常贯穿：

```text
packages/shared/src/{domain}/contracts/ # API 契约：实体 schema + 操作（唯一真相）
packages/shared/src/{domain}/           # 校验、常量
packages/server/src/routes/{domain}/   # HTTP 协议边界
packages/server/src/services/{domain}/ # 业务规则
packages/server/src/db/schema/          # 持久化模型
packages/web/src/hooks/queries/         # 服务端状态访问（由契约派生）
packages/web/src/pages/                 # 管理后台用户界面
packages/web/src/member/                # 会员前台
packages/web/src/approval/              # 移动审批
packages/shared/src/seed/               # 初始配置与种子数据
```

主要能力群包括：

- **基础治理**：`core`、`identity`、`platform`、`ops`、`files`、`licensing`
- **协作与内容**：`messaging`、`chat`、`mp`、`cms`、`wiki`、`drive`
- **流程与自动化**：`workflow`、`rules`、`tasks`
- **用户与增长**：`member`、`biz`、`marketing`、`short-link`
- **计费与支付**：`billing`（租户套餐、订阅与账单）、`payment`（支付渠道、交易与结算）
- **数据与智能**：`report`、`analytics`、`ai`
- **设备与开放平台**：`iot`、`open-platform`

`settings`、`preferences`、`seed` 是跨业务域共享的运行设置、用户偏好与种子目录，不单独构成后端领域。

这些领域共享部署单元和数据库。[服务端路由域注册表](packages/server/src/routes/index.ts)维护实际挂载的路由域及顺序。
修改一个领域时，应评估其契约、服务端、前端、权限与 seed 等相关位置。

---

## 后端分层与运行时

| 层次 | 主要位置 | 职责 |
| --- | --- | --- |
| 进程编排 | `src/index.ts`、`src/bootstrap/` | 服务监听、API / Worker 角色装配、任务与订阅注册、遥测与优雅停机 |
| 应用装配 | `src/app.ts`、`src/app-core.ts`、`src/middleware/` | 中间件、领域路由、CMS 兜底路由、Mastra 标准 API 挂载、OpenAPI 与全局错误处理 |
| 协议边界 | `src/routes/` | 输入输出协议与参数校验；常规业务委托 Service |
| 业务层 | `src/services/` | 业务规则、数据映射、事务和前置校验 |
| CMS 渲染 | `src/cms/` | 站点主题渲染、静态化与浏览器 islands |
| 共享内核与基础设施 | `src/db/`、`src/lib/`、`src/integrations/` | 契约路由适配、上下文、数据库、缓存、任务、存储与第三方平台适配 |

常规业务 API 的主链路按以下方向流动：

```text
Client → Middleware → Route（契约）→ Service → Database / Adapter → 契约实体
```

`createApp()` 只负责应用装配，不启动进程级副作用。跨域后续动作通过持久化领域事件（Outbox）与订阅者解耦；
耗时、批量、可重试或需要进度的工作进入统一任务运行时。

后端进程通过 `ZENITH_ROLES` 选择 `api`、`worker` 或 `all` 角色。数据库迁移准备调度 schema、共享队列与默认调度，
运行角色装配同一份任务与调度目录。API 负责 HTTP、WebSocket、IoT 与 CMS 接入及作业投递，Worker 负责共享作业执行。
节点亲和任务由资源所在进程执行。
跨进程 WebSocket 与 IoT 推送经 Redis pub/sub 扇出，保证 worker 产生的进度和通知能送达任一 api 节点上的浏览器。

---

## 前端运行时

`packages/web` 的[入口清单](packages/web/entries.json)定义管理后台、会员前台和移动审批三个入口。主入口同时承载公开与嵌入页面，
Electron 复用 Web 构建产物。可缓存服务端状态的主链路是：

```text
Page / Feature → Domain Query Hooks → Contract Query Layer（api / useApiQuery / useApiMutation / createResourceQueries）→ Request Adapter → Server API
```

TanStack Query 主要管理可缓存的服务端状态；页面保留交互状态以及流式会话、设计器等非缓存本地状态。
流式请求、上传下载、终端和部分命令式操作会直接使用 Request Adapter 或专用传输。
管理后台、会员前台与移动审批分别使用独立的请求实例与会话边界（`request` / `memberRequest` / `approvalRequest`）：
会员凭证与管理员凭证隔离，移动审批在同一部署内复用管理员凭证但维护独立会话范围与查询缓存。

---

## 跨领域架构

| 关注点 | 架构策略 |
| --- | --- |
| 契约一致性 | `shared` 契约统一定义操作的路径、入参与响应 schema。Server 通过契约路由适配器生成路由与 OpenAPI，Web 用 `api()` / `createResourceQueries()` 发起调用。Web 的 `lib/api-conformance.test.ts` 对照服务端路由快照校验字面量 URL |
| 身份与隔离 | 管理员和会员认证隔离，移动审批复用管理员凭证但拥有独立会话范围；租户与数据范围在服务端执行 |
| 租户订阅与权益 | `identity` 管理租户与用户。多租户模式下，`billing` 的订阅及其绑定的套餐版本决定租户功能和席位。账单使用平台支付应用收款，支付结算触发账单核销 |
| 数据一致性 | 多步业务写入的事务边界主要位于 Service，数据库约束提供最终保护；领域事件与事务内通知通过 Outbox 随业务提交原子写入 |
| 异步处理 | 任务中心、领域事件 Outbox 与 worker 负责调度、重试、进度和批量处理 |
| 通知触达 | 事件目录（shared 代码定义）+ 统一派发层收口全部通知：`notify()` 与事务内 `notifyWithin()` 为唯一入口，经 Outbox 异步派发，渠道、偏好、免打扰与投递留痕由派发层负责 |
| 跨域协作 | 同步协作复用服务函数，需解耦的后续副作用写入持久化领域事件 Outbox 并由 subscriber 消费，不走内部 HTTP |
| AI 运行时 | AI 域由 Mastra 框架承载（模型目录、Memory、RAG、评测），运行数据落同库独立 `mastra` schema，Studio 经 `/api/mastra` 标准 API 挂载（受 `ai:studio:access` 权限门控） |
| 外部集成 | 文件、消息、OAuth、支付、AI 等能力通过服务端适配层（`src/integrations/` 与域内适配器）接入 |
| 可观测性 | 浏览器采集、请求追踪、OpenTelemetry、日志、Prometheus 指标和审计共同构成观测面 |

---

## 权威入口

| 内容 | 位置 |
| --- | --- |
| 后端与全局代码改动的硬约束 | [`.agents/skills/zenith/references/constraints.md`](.agents/skills/zenith/references/constraints.md) |
| 前端代码改动的硬约束 | [`.agents/skills/zenith/references/constraints-frontend.md`](.agents/skills/zenith/references/constraints-frontend.md) |
| CRUD、模块修改、异步任务、发布流程 | [`.agents/skills/zenith/SKILL.md`](.agents/skills/zenith/SKILL.md) |
| 目录与实现位置 | [`docs/guide/project-structure.md`](docs/guide/project-structure.md) |
| API、安全、多租户与数据库 | [`docs/backend/`](docs/backend/) |
| 后端模块边界与验证 | [`docs/backend/architecture-boundaries.md`](docs/backend/architecture-boundaries.md) |
| 前端数据获取与缓存 | [`docs/frontend/data-fetching.md`](docs/frontend/data-fetching.md) |
| 租户计费 | [API 契约](packages/shared/src/billing/contracts/) · [业务服务](packages/server/src/services/billing/) · [管理后台与租户自助页面](packages/web/src/pages/billing/) |
| 产品与领域说明 | [`docs/product/`](docs/product/) 及各领域专题目录 |
| 通知与领域事件 | [`docs/notification/`](docs/notification/) 与 [`docs/backend/domain-events.md`](docs/backend/domain-events.md) |
| 部署与运维 | [部署指南](docs/guide/deployment.md) · [Host Agent](docs/ops/host-agent.md) · [`docker/`](docker/) |

## 常用命令

```bash
pnpm run dev          # 启动 Server（api + worker）与 Web，默认启动独立 Host Agent
pnpm run dev:split    # 拆分 API 和 Worker 进程，并启动 Web
pnpm run verify:split # 验证 API 先就绪、Worker 领取共享作业
pnpm run verify:agent # 运行 Host Agent 端到端验证
pnpm run build        # 构建 Shared、Host Agent、Analytics SDK、Server 与 Web
pnpm run lint         # 检查 Shared、Host Agent、Server、Analytics SDK、Web 及文件规模
pnpm run format       # 使用 oxfmt 格式化本次变更文件
pnpm run format:check # 检查本次变更文件的格式
pnpm test             # 运行 Shared、Host Agent、Server 与 Web 测试
pnpm run db:generate  # 生成数据库迁移
pnpm run db:migrate   # 执行数据库迁移
pnpm run db:seed      # 填充初始数据
pnpm run docs:dev     # 启动文档站
```

从源码构建生产 Web 时，按[前端部署](docs/guide/deployment.md#前端部署)设置 `VITE_DEPLOYMENT_ID`。

当本文与实现出现偏差时，以当前代码、测试和迁移为可执行事实，并同步修正文档；
不要把具体实现规则复制回本文件。
