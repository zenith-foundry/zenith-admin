# Host Agent

Host Agent（`@zenith/host-agent`）是独立于核心 API / Worker 的宿主执行进程，承接运维域中真正访问宿主机的操作，降低核心服务的宿主权限与攻击面。

## 运行模式

通过 Server 环境变量 `OPS_RUNTIME` 选择：

| 模式 | 说明 |
| --- | --- |
| `local` | 兼容模式：命令执行与本地 PTY 在 API/Worker 进程内直接运行 |
| `agent` | 经独立 Host Agent 转发宿主命令与本地 PTY（推荐） |
| `disabled` | 禁用宿主命令与本地终端 |

未显式配置 `OPS_RUNTIME` 时，只要配置了 `HOST_AGENT_URL` 或 `HOST_AGENT_SOCKET` 即自动视为 `agent`。

## 开发环境

`pnpm run dev` 默认自动启动 Host Agent 子进程（随机令牌 + 本机 3302 端口），并将 Server 指向它；不需要额外命令。显式设置 `OPS_RUNTIME=local` 可回退到进程内直连模式。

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
HOST_AGENT_TOKEN=<共享令牌>          # 必填
HOST_AGENT_HOST=127.0.0.1
HOST_AGENT_PORT=3302
# HOST_AGENT_SOCKET=/run/zenith-host-agent.sock
HOST_AGENT_ALLOWED_SHELLS=powershell.exe,pwsh.exe,cmd.exe,bash.exe,wsl.exe,docker.exe,psql.exe
HOST_AGENT_ALLOWED_BINARIES=*        # 生产建议收紧为运维所需命令白名单
HOST_AGENT_IDLE_TTL_MS=300000        # 无订阅 PTY 会话空闲回收
HOST_AGENT_MAX_SESSIONS=32
HOST_AGENT_PTY_BUFFER_BYTES=131072
```

## 协议与能力

Agent 通过 HTTP/NDJSON 流式接口暴露：

- `GET /v1/health`：协议版本、平台、能力与活跃 PTY 数；
- `POST /v1/exec`、`POST /v1/exec-stream`：argv 形式命令执行与流式输出；
- `POST /v1/pty/open`、`GET /v1/pty/:key/stream`、`POST /v1/pty/:key/input|resize|kill`：独立进程 PTY 会话，支持输出 seq 重放与断线期间的短时保留；
- `POST /v1/fs/op`、`GET /v1/fs/download`、`PUT /v1/fs/upload`：文件系统 RPC 与流式上传下载（终端文件管理器、Nginx/SSL 配置、日志查看器、主机进程信息、SSH 私钥路径）；
- `POST /v1/docker`：Docker 容器/镜像/网络/卷/文件浏览与清理操作（需 Agent 可访问 Docker socket）。

Server 侧仍负责 JWT/权限码、License、审计、终端会话表与录制；Agent 不连接业务数据库。
应用自有日志目录（`LOG_DIR` 的按日轮转日志、控制台日志）仍由 Server 本地读取；宿主运维文件（任意路径日志查看、文件管理器、Nginx/SSL、主机进程详情）经 Agent。

> 当前阶段：宿主命令执行、本地 Web 终端 PTY、文件系统、Docker 已接入 Agent；Server 包已移除 `node-pty` / `dockerode` 依赖，本地 PTY 回退已移除。`OPS_RUNTIME=local` 仅保留为开发/测试下的命令与文件直连模式；`fs`/Docker/PTY 在 Agent 模式下工作。远程多主机 Agent 传输配置与认证扩展见后续阶段。
