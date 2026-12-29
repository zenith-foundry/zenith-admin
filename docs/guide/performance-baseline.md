# 性能改造基准

基准源码为 `3e85a18cc`，采集于 2026-12-30。后续阶段在同一场景下追加复测结果。构建体积、查询行为和 SQL 样本分别记录，线上耗时由部署环境的请求和浏览器采样提供。

## 初始测量

| 场景 | 初始结果 | 测量口径 |
| --- | --- | --- |
| Web 入口关键路径 | 后台 320.5、会员 268.1、移动审批 242.2 KiB gzip | 生产配置，三个 HTML 入口的静态 JS 闭包，开启归因 sourcemap |
| 后台认证首屏 | 34 个 JS，717.4 KiB gzip | 入口、后台布局和仪表盘闭包去重 |
| 后台开启 OpenTelemetry | 首次挂载前额外依赖 8 个 JS，372 KiB gzip | 开启 `VITE_OTEL_ENABLED` 后，遥测运行时静态闭包扣除入口闭包 |
| 操作日志第 1 页 | 20 行全量 JSON 40,618 B，排除 5 个详情字段后 9,498 B | 本地压测库 `zenith_launch_benchmark_20261222`，按创建时间和 ID 倒序；PostgreSQL JSONB 文本字节 |
| 移动审批定时刷新 | 已载入 1、5、20 页时，每轮分别重取 1、5、20 页，加上两个独立角标请求共 3、7、22 个请求 | TanStack Query 5.108.9，按 30 秒的周期计算，待办页与两个角标查询均处于活动状态 |
| 审批人预测 | 1、5、20 个相同直属主管节点分别发起 3、15、60 次审批人解析读取 | 从当前读取路径逐项计数，包括发起人部门、部门负责人、启用人员；发起人上下文和批量标签查询另计 |
| API 访问日志正文搜索 | 顺序扫描检查 15,548 行，一次 SQL 执行 18.7 ms | 本地压测库，无时间范围，两个 JSONB 列转文本做包含搜索和精确计数 |

## 复测方法

- Web 使用 `ZENITH_ANALYZE=1` 和独立的 `VITE_DEPLOYMENT_ID` 按入口生产构建。按仓库的 [包体积分析脚本](../../packages/web/scripts/bundle-analyze.mjs) 执行 `node scripts/bundle-analyze.mjs --dist <目录> --check --json <结果文件>`。启用遥测的构建另存，使用 Vite manifest 收集运行时的静态 imports 和 gzip 字节。
- 操作日志使用相同的 20 行计算 `octet_length(jsonb_agg(to_jsonb(page))::text)`。投影对照从每行排除 `request_body`、`response_body`、`before_data`、`after_data`、`user_agent`。复测保留同一排序、分页和数据集。
- 移动审批通过实际 `QueryClient.fetchInfiniteQuery` 预载 1、5、20 页，下一轮按对应查询的刷新策略触发，记录 queryFn 收到的页码及角标请求数。手动刷新和操作成功后的失效单独验证。
- 审批人预测使用同一发起人、同一部门、同一启用主管，重复 1、5、20 个直属主管节点。复测同时检查审批人结果与解析查询次数。
- 索引评估使用 `EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)` 查看扫描行数，并结合生产 SQL 同窗口调用次数和总时间决定实施顺序。
