# 交易心理清单

基于 **Vue 3 + Element Plus + Cloudflare Workers / D1** 的个人交易心理与复盘日志。

- **在线体验（免登录游客模式）**：<https://cookbaleme.site>
- **本地示例数据 Demo**：启动 `npm run serve` 后访问 `http://localhost:8080/?demo=1`
- **分支说明**：`cloudflare` 为当前 Cloudflare Workers + D1 版本，`main` 保留原腾讯云版本

## 主要功能

- **记录决策**：记开仓 / 重新开仓 / 加减仓、心理状态与入场依据/失效条件，内置**历史亏损预警**（连亏或高亏损状态实时提醒）。
- **决策复盘**：顶部展示**当前持仓与风险**；支持**「平仓并复盘」一步归档**（可选填实际执行、关联 OKX 盈亏与带解释的心理行为标签）。
- **决策对账**：顶部直出**「冤枉钱 vs 计划内盈亏」**与**「最费钱的 Top 3 心理/行为毛病」**，下方查看已归档明细。
- **心理分析**：按心理行为标签、动机、情绪、评分与规则执行对比胜率、净盈亏与平均 R。
- **OKX 统计**：导入 OKX 仓位 / 委托 CSV，查看收益曲线、回撤、费用统计与漏记检测。
- **存储与备份**：默认本机浏览器存储，登录后同步至 Cloudflare D1，支持 JSON 完整导入/导出。

## 本地运行

需要 Node.js 22+：

```bash
npm ci
npm run serve        # 仅预览前端（访问 http://localhost:8080/?demo=1）
npm run worker       # 启动本地 D1 Worker（端口 8787，需与 serve 同时运行）
```

常用命令：

```bash
npm test             # 单元测试
npm run test:worker  # Worker 接口测试
npm run lint         # 代码检查
npm run build        # 生产构建（输出到 dist/）
```

## 部署（Cloudflare Workers）

绑定 `cloudflare` 分支与 D1 数据库（见 `wrangler.jsonc`）：

- 构建命令：`npm run build`
- 部署命令：`npx wrangler deploy`
