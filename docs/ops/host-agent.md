# Host Agent

Host Agent（`@zenith/host-agent`）是独立于核心 API / Worker 的宿主执行进程，承接运维域中真正访问宿主机的操作，降低核心服务的宿主权限与攻击面。

## 运行模式

通过 Server 环境变量 `OPS_RUNTIME` 选择：

| 模式 | 说明 |
| --- | --- |
| `local` | 仅开发/测试兼容：命令执行与文件操作在 API/Worker 进程内直连；PTY 与 Docker 仍要求 Agent |
| `agent` | 经独立 Host Agent 转发宿主命令、PTY、文件与 Docker（推荐） |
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
```

Server 对每个请求附加 `x-zenith-agent-timestamp`、`x-zenith-agent-nonce`、`x-zenith-agent-signature`（HMAC-SHA256），Agent 校验时间窗与 nonce 防重放；响应统一携带 `x-zenith-agent-protocol`，Server 检查协议版本一致。Agent 可选写 JSONL 审计日志，并限制并发 exec 数。

## 协议与能力

Agent 通过 HTTP/NDJSON 流式接口暴露：

- `GET /v1/health`：协议版本、平台、能力与活跃 PTY 数；
- `POST /v1/exec`、`POST /v1/exec-stream`：argv 形式命令执行与流式输出；
- `POST /v1/pty/open`、`GET /v1/pty/:key/stream`、`POST /v1/pty/:key/input|resize|kill`：独立进程 PTY 会话，支持输出 seq 重放与断线期间的短时保留；
- `POST /v1/fs/op`、`GET /v1/fs/download`、`PUT /v1/fs/upload`：文件系统 RPC 与流式上传下载（终端文件管理器、Nginx/SSL 配置、日志查看器、主机进程信息、SSH 私钥路径）；
- `POST /v1/docker`：Docker 容器/镜像/网络/卷/文件浏览与清理操作（需 Agent 可访问 Docker socket）。

Server 侧仍负责 JWT/权限码、License、审计、终端会话表与录制；Agent 不连接业务数据库。
应用自有日志目录（`LOG_DIR` 的按日轮转日志、控制台日志）仍由 Server 本地读取；宿主运维文件（任意路径日志查看、文件管理器、Nginx/SSL、主机进程详情）经 Agent。

## 验证

```bash
pnpm run verify:agent
```

该命令构建并启动真实 Host Agent 进程，验证签名请求、exec、文件流读写、PTY、审计日志，以及使用临时 CA/服务端/客户端证书的 HTTPS 双向 TLS 握手与未带客户端证书拒绝场景。

## 远程主机与 TLS / mTLS

运维主机（`ops_hosts`）支持两种传输：`ssh` 与 `agent`。在「系统运维 → 主机管理」选择 Host Agent，填写控制面地址（`http(s)://host:port`）与 Agent Token 后，该主机的探测、命令执行、终端、文件读写/上传下载、日志查看与部署制品上传通过对应 Host Agent 转发。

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
