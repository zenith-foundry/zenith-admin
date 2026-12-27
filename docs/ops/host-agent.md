# Host Agent

Host Agent（`@zenith/host-agent`）是独立于核心 API / Worker 的宿主执行进程，承接运维域中真正访问宿主机的操作，降低核心服务的宿主权限与攻击面。

## 运行模式

通过 Server 环境变量 `OPS_RUNTIME` 选择：

| 模式 | 说明 |
| --- | --- |
| `local` | 仅开发/测试兼容：命令执行与文件操作在 API/Worker 进程内直连；PTY 与 Docker 仍要求 Agent |
| `agent` | 经独立 Host Agent 转发宿主命令、PTY、文件、网络探测与 Docker（推荐） |
| `disabled` | 禁用宿主运维 |

未显式配置 `OPS_RUNTIME` 时：开发/测试环境默认 `local`（隔离单测）；其他环境默认 `disabled`（安全默认）。只要配置了 `HOST_AGENT_URL` 或 `HOST_AGENT_SOCKET` 即自动视为 `agent`。

## 开发环境

`pnpm run dev` 默认自动启动 Host Agent 子进程（随机令牌 + 本机 3302 端口），并将 Server 指向它；不需要额外命令。显式设置 `OPS_RUNTIME=local` 可关闭 Agent（终端/Docker/文件操作将不可用）。

Agent 自身可通过以下命令单独启动：

```bash
HOST_AGENT_TOKEN=dev-token pnpm --filter @zenith/host-agent run dev
```

## Server 配置

```env
OPS_RUNTIME=agent
HOST_AGENT_URL=http://127.0.0.1:3302
# 或 HOST_AGENT_SOCKET=/run/zenith-host-agent.sock
HOST_AGENT_TOKEN=<共享令牌>
# 出站隧道控制面监听地址与端口（远程 Agent 主动外连时由 Server 提供）
HOST_AGENT_TUNNEL_HOST=127.0.0.1
HOST_AGENT_TUNNEL_PORT=3304
```

## Agent 配置

```env
HOST_AGENT_TOKEN=<共享令牌>          # 必填；所有请求需 Bearer + HMAC 签名
HOST_AGENT_HOST=127.0.0.1
HOST_AGENT_PORT=3302
# HOST_AGENT_SOCKET=/run/zenith-host-agent.sock
HOST_AGENT_ALLOWED_SHELLS=powershell.exe,pwsh.exe,cmd.exe,bash.exe,wsl.exe,docker.exe,psql.exe
HOST_AGENT_ALLOWED_BINARIES=*        # 建议收紧为运维所需命令白名单
HOST_AGENT_ALLOWED_FS_ROOTS=*        # 文件系统 RPC 允许根目录（逗号分隔；* 表示默认不限制）
HOST_AGENT_DOCKER_SOCKET=            # 留空使用 dockerode 默认 socket；容器内通常为 /var/run/docker.sock
HOST_AGENT_IDLE_TTL_MS=300000        # 无订阅 PTY 会话空闲回收
HOST_AGENT_MAX_SESSIONS=32
HOST_AGENT_PTY_BUFFER_BYTES=131072
HOST_AGENT_MAX_CONCURRENT_EXEC=16
HOST_AGENT_REQUEST_SKEW_MS=60000
# HOST_AGENT_AUDIT_LOG=/var/log/zenith-host-agent-audit.jsonl
# 主动外连隧道模式：Agent 不开放入站端口，仅本机回环监听并轮询 Server 控制面
# HOST_AGENT_TUNNEL_URL=http://server-host:3304
# HOST_AGENT_TUNNEL_HOST_ID=<ops_hosts.id>
```

Server 对每个请求附加 `x-zenith-agent-timestamp`、`x-zenith-agent-nonce`、`x-zenith-agent-signature`（HMAC-SHA256），Agent 校验时间窗与 nonce 防重放；响应统一携带 `x-zenith-agent-protocol`，Server 检查协议版本一致。Agent 可选写 JSONL 审计日志，并限制并发 exec 数。

## 协议与能力

Agent 通过 HTTP/NDJSON 流式接口暴露：

- `GET /v1/health`：协议版本、平台、`home`、可用 `shells` / `defaultShell`、Windows `drives`、能力与活跃 PTY 数；
- `POST /v1/exec`、`POST /v1/exec-stream`：argv 形式命令执行与流式输出；
- `POST /v1/pty/open`、`GET /v1/pty/:key/stream`、`POST /v1/pty/:key/input|resize|kill`：独立进程 PTY 会话，支持输出 seq 重放与断线期间的短时保留；
- `POST /v1/fs/op`、`GET /v1/fs/download`、`PUT /v1/fs/upload`：文件系统 RPC 与流式上传下载（终端文件管理器、Nginx/SSL 配置、日志查看器、主机进程信息、SSH 私钥路径）；
- `POST /v1/net/op`：由目标机发起网络探测，支持 `portCheck`、`dns`、`reverse`、`httpProbe`、`interfaces`；
- `POST /v1/docker`：Docker 容器/镜像/网络/卷/文件浏览与清理操作（需 Agent 可访问 Docker socket）。

Server 侧仍负责 JWT/权限码、License、审计、终端会话表与录制；Agent 不连接业务数据库。
应用自有日志目录（`LOG_DIR` 的按日轮转日志、控制台日志）仍由 Server 本地读取；宿主运维文件（任意路径日志查看、文件管理器、Nginx/SSL、主机进程详情）经 Agent。
Server 处于 `OPS_RUNTIME=agent` 时，Web 终端的 shell 列表与本机文件管理器根信息也读取 Agent 上报的 `platform` / `home` / `drives` / `shells`，确保执行器与 UI 看到同一台宿主。

## 远程主机与传输

运维主机（`ops_hosts`）支持两种传输：

- `ssh`：Server 主动建立受 TOFU 指纹校验保护的 SSH 连接，适用于远程 Linux 主机及传统 SFTP 通道；
- `agent`：填写控制面地址与 Agent Token，由对应 Host Agent 承载探测、命令执行、终端、文件读写/上传下载、日志查看、部署制品上传、进程/端口与网络诊断。控制面地址支持 `http(s)://host:port` 直连，也支持 `tunnel://` 出站隧道模式（例如 `tunnel://outbound`）。

### 出站隧道（Agent 主动外连）

远端 Agent 无需开放任何入站端口即可被 Server 访问：

1. Server 在 `HOST_AGENT_TUNNEL_HOST:HOST_AGENT_TUNNEL_PORT` 提供隧道控制面与内部代理服务；
2. Agent 以 `HOST_AGENT_TUNNEL_URL` + `HOST_AGENT_TUNNEL_HOST_ID` 启动，仅在 `127.0.0.1` 临时端口提供本机控制面，并长轮询 `GET /tunnel/:hostId/next`（携带 `Authorization: Bearer <token>`）；Server 按 `ops_hosts` 当前启用状态与加密保存的 Token 校验；
3. Server 侧请求经内部代理 `/t/:hostId/*` 排队，Agent 取回请求后转发本机 Agent，再以流式 `POST /tunnel/:hostId/result/:requestId` 回传状态码、响应头和响应体（支持 NDJSON/文件流式回传）；
4. 转发到 Agent 本机控制面的请求仍携带完整的 Bearer + HMAC 签名头与协议版本校验。

凭证轮换与吊销：更新主机 Token / 地址 / 传输方式、停用或删除主机时，Server 递增 `connection_version`、清理连接池并立即使活跃隧道失效（在途长轮询收到空响应后下一次认证返回 `401`，在途代理请求返回 `503`）；旧 Token 无法再建立新轮询、上传结果或发起转发请求。Agent 轮换后使用新 Token 重新连接即可恢复。

### TLS / mTLS

Agent 支持 HTTPS 与双向 TLS：

```env
# Agent 侧
HOST_AGENT_TLS_CERT=/etc/zenith/agent.crt
HOST_AGENT_TLS_KEY=/etc/zenith/agent.key
HOST_AGENT_TLS_CA=/etc/zenith/ca.crt
HOST_AGENT_REQUIRE_CLIENT_CERT=true
# Server 侧
HOST_AGENT_TLS_CA=/etc/zenith/ca.crt
HOST_AGENT_TLS_CERT=/etc/zenith/server-client.crt
HOST_AGENT_TLS_KEY=/etc/zenith/server-client.key
```

远程 Agent 传输由 Server 主动连接 Agent 的 HTTP/HTTPS 控制面，通过共享 Token 与请求签名鉴权，可使用 CA 校验和双向 TLS 客户端证书。Agent 协议版本固定为 `1`，Server 在每次响应校验协议版本头。

### 远程 Windows 运维

Agent 上报目标宿主的 `platform`、`home`、`drives`、`shells` 与 `defaultShell`；Server 按目标平台而不是 Server 自身平台选择实现：

- 进程列表/详情/结束/优先级：Windows 使用 PowerShell `Get-Process`、`Get-CimInstance Win32_Process`、`Get-NetTCPConnection`、`Stop-Process` 与 `PriorityClass`；Linux/macOS 使用 `ps`、`/proc`、`ss`/`lsof`、`kill`/`renice`；
- 端口监听：Windows 使用 `netstat -ano`（解析 TCP LISTENING 与 UDP 端点），Linux/macOS 使用 `ss`/`netstat`；
- 网络诊断：ping/traceroute 参数按目标平台选择；nslookup 在目标执行；端口检测、DNS 解析/反查、HTTP(S) 探测与网卡信息通过目标 Agent 的 `/v1/net/op` 从目标主机发起（未传 `hostId` 时在 Server 本机执行）；
- 文件管理器：对 Windows Host Agent 主机使用 Windows 路径语义与盘符导航；`GET /api/host-files/:hostId/home` 返回 `isWindows`、`drives`、`shells` 与 `defaultShell` 供前端展示。

## 验证

```bash
pnpm run verify:agent
```

该命令构建并启动真实 Host Agent 进程，验证签名请求、exec、文件流读写、PTY、审计日志、临时 CA/服务端/客户端证书的 HTTPS 双向 TLS 与未带客户端证书拒绝、outbound 隧道请求转发/流式回传、Token 轮换与吊销、跨实例 PTY 接管，以及 Windows 平台解析契约。配置 `E2E_DATABASE_ADMIN_URL` 且安装 `psql` 时，额外验证 db-admin psql 短时数据库角色的只读/读写权限、有效期、到期清理与不可复用；CI 的 `Test Host Agent` 作业提供 PostgreSQL 服务并运行该端到端验证。
