# 交易心理清单

一个基于 **Vue 3 + Element Plus + Cloudflare Workers / D1** 的个人交易心理与复盘日志。帮助你在开仓时踩刹车、平仓时一步复盘，并看清“计划内盈亏”与“情绪/违规多亏的冤枉钱”。

- **在线 Demo（游客模式免登录即用）**：<https://investing-psychology-checklist.xiangdengaahph.workers.dev/>
- **本地示例数据预览（内置虚拟持仓与走势，刷新重置）**：运行 `npm run serve` 后访问 <http://localhost:8080/?demo=1>（OKX 曲线：<http://localhost:8080/?demo=1#orders>）
- **代码仓库**：[NewkerteethcanRepair/investing-psychology-checklist](https://github.com/NewkerteethcanRepair/investing-psychology-checklist)（当前维护分支 `cloudflare`，原腾讯云版本保留在 `main`）

## 核心功能

| 页面 | 说明 |
| --- | --- |
| **记录决策** | 记录开仓 / 重新开仓 / 加减仓，填写投入金额、杠杆、止盈止损、心理状态与精简三项逻辑（入场依据、反向证据/失效条件、心里原话）。内置**历史亏损预警**：近期连亏、选到高亏损标签或高冲动低信心时实时提醒。 |
| **决策复盘** | 顶部展示**当前持仓与风险**（保证金、名义仓位、SL 预计亏损与整体风险占比测算）。平仓时点击 **「平仓并复盘」** 可在一个弹窗内完成实际执行、关联 OKX 净盈亏、勾选带大白话解释的**心理行为标签**并一步归档。 |
| **决策对账** | 顶部直出**「冤枉钱 vs 计划内盈亏」**与**「最费钱的 Top 3 心理/行为毛病」**可视化对比，下方查看计划执行偏差、实际净盈亏和已归档明细（支持更正盈亏与 OKX 仓位关联）。 |
| **心理分析** | 按心理行为标签、动机、情绪、交易意图、冲动/信心评分与规则执行维度，对比胜率、净盈亏、平均 R 与占总亏损比例。 |
| **OKX 统计** | 导入 OKX 仓位历史 / 委托与成交 CSV，展示收益曲线、回撤、胜率、盈亏比、手续费与资金费，并自动检测**漏记交易**。 |

## 数据存储与备份

- **游客模式 & 云端同步**：首次访问默认游客模式，记录仅存本机浏览器；登录后通过同源 Worker 同步至 Cloudflare D1（HttpOnly Cookie 保持 30 天，不发送验证邮件，请妥善保存密码）。
- **备份与导入**：顶部支持导出完整明文 JSON 快照与恢复；「OKX 统计」支持导入 OKX 仓位历史 CSV、委托/成交 CSV 与 JSON，并支持重复委托去重修正。
- **保存反馈与草稿**：所有保存操作均有顶部实时状态提示，表单输入自动暂存为本机草稿。

## 本地开发

需要 Node.js 22+：

```bash
npm ci
```

**仅预览界面（无需启动后端）**：

```bash
npm run serve
# 打开 http://localhost:8080/?demo=1
```

**完整联调（前端 + 本地 D1 Worker）**：

```bash
# 终端一（首次若无 dist/ 先运行 npm run build）
npm run worker

# 终端二
npm run serve
# 打开 http://localhost:8080/，/api/* 自动代理至 127.0.0.1:8787
```

**常用脚本**：

```bash
npm test             # 运行日志统计、预警、报告与 OKX 解析测试
npm run test:worker  # 使用内存 SQLite 验证 Worker 接口
npm run lint         # ESLint 检查
npm run build        # 构建 dist/ 生产产物
```

## 部署（Cloudflare Workers + D1）

1. 在 Cloudflare Workers 中绑定仓库 `cloudflare` 分支与目标 D1 数据库（见 `wrangler.jsonc`）。
2. 构建命令：`npm run build`；部署命令：`npx wrangler deploy`（静态资源与 `/api/*` 由同一个 Worker 提供）。
3. 若需将旧 Access 账号迁移到站内密码登录，临时配置 `ALLOW_ACCESS_CLAIM=1`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`，访问 `/?cloud=0&claim=1` 完成绑定后移除变量并重新部署。
4. 单次同步请求上限为 6 MB（主要用于 OKX 委托历史全量更新）。

## 项目结构

| 目录 / 文件 | 说明 |
| --- | --- |
| `src/App.vue`、`src/components/` | 页面导航、持仓风险、复盘报告、弹窗与预警组件 |
| `src/composables/decision*.js(mjs)` | 决策录入、复盘归档、盈亏对比与表单逻辑 |
| `src/composables/entryWarnings.mjs`、`reviewReport.mjs`、`journalAnalysis.mjs` | 历史亏损预警、复盘结论报告与心理维度统计 |
| `src/composables/okx*.mjs`、`orderExecutions.mjs`、`positionMatches.mjs` | OKX CSV/JSON 解析、执行整理与仓位关联 |
| `worker/` | Cloudflare Worker API、站内认证与 D1 存储事务 |
| `tests/` | 核心统计、预警、导入与 Worker 接口单元测试 |
