# 阶段四十四 · 实施报告

## 1. 目标与范围

阶段四十四的最高优先级是 P0：**全新用户第一次点击桌宠时，如果没有可用主模型，
直接从桌宠入口进入 GLM-4-Flash 配置引导，保存 + 真实连接测试 + 成功后进入桌面/聊天**。
其余批次为产品信息架构、研究入口、报告与知识库衔接、桌宠联动、UI 一致性、
首启/老用户测试矩阵、异常状态与安全隐私。

约束：不换主模型、不引入新供应商、不前端存 Key、不重写模型中心/DAG/探索引擎/知识库、
不覆盖未提交修改、不做任何 Git 写操作、不重建发布包、不进入阶段四十五。

## 2. 基线

| 项 | 值 |
| --- | --- |
| 分支 / HEAD | `main` / `0e8f8db520e6e85d17c6ff1ab586cda6f57eab2e` |
| 工作区 | 已修改 46 / 未跟踪 10（阶段四十三交付后状态） |
| 后端测试基线 | 1346/1346 |
| 数据 | 68 个历史研究任务；KB v1 / 11 资产 / 2 关系 |

## 3. 批次执行

### 批次 1：审计

`docs/STAGE44_PRE_AUDIT_REPORT.md`：确认点击桌宠不检查模型、未配置不引导、
引导只在知识工作台、模型入口有三处、老用户无兼容判断；给出最小方案边界。

### 批次 2：P0 首次配置

- 新增 `js/first-run.js`、`css/first-run.css`；
- `js/content.js` 挂载与桌宠点击后调用；
- `manifest.json` 注册；
- 状态写入 `lks_model_setup_v1`，保存走 `/models/glm-key` + `/models/glm/test`，
  Key 只在内存与后端 DPAPI 凭证库；
- 处理未配置 / 未测试 / 失败 / 离线 / 已连接五种状态，老用户静默完成，
  「稍后配置」后不再自动弹窗。

### 批次 3：入口与体验

- 对话工具栏新增「深度研究」，直接打开工作台 Agent 标签；
- 报告定位、观点卡片折叠沿用阶段四十三修复，本轮未回退；
- 工作台头部状态分层沿用阶段四十二。

### 批次 4：验证

- 新增浏览器专项 11 个场景（Mock）；
- 隔离环境 + 真实 GLM 端到端脚本；
- 全量后端、stage37/35/38、stage38-lifecycle 回归；
- 截图 4 张（引导/完成/跳过/离线）。

### 批次 5：文档

13 份文档：PRE_AUDIT、IMPLEMENTATION_PLAN、FIRST_RUN_MODEL_SETUP、PRODUCT_ARCHITECTURE、
NAVIGATION_AND_WORKFLOW、RESEARCH_WORKFLOW、KNOWLEDGE_INTEGRATION、PET_INTERACTION、
UI_CONSISTENCY、DEMO_FLOW、SECURITY、TEST、IMPLEMENTATION（本文件）。

## 4. 修改文件

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `js/first-run.js` | 新增 | 首启检测、引导层、保存/测试、提示条、状态存储 |
| `css/first-run.css` | 新增 | 引导层与提示条样式 |
| `js/content.js` | 修改 | 挂载首启模块；桌宠点击触发检测；对话工具栏「深度研究」 |
| `manifest.json` | 修改 | 注册新脚本与样式 |
| `tests/browser/mock-agent-core.js` | 修改 | 模型配置状态切换 |
| `tests/browser/stage44.js` | 新增 | 11 个首启/入口场景 |
| `agent-core/scripts/stage44-first-run-check.mjs` | 新增 | 隔离 + 真实 GLM 验证 |

未修改：模型链、Provider、冷却注册表、DAG、研究执行器、知识库 Schema、历史数据。

## 5. 决策记录

| 决策 | 理由 |
| --- | --- |
| 引导层放在面板内部而非新页面 | 保持“点击桌宠即用”，不引入路由 |
| 判定依赖 `/models` 而非本地缓存 | 避免“显示已配置、实际不可用” |
| 未测试状态只提示不弹窗 | 已配置用户不应被反复打断 |
| 保存后额外调用一次 `testModel` | 真实验证，而不是只看字段 |
| 「稍后配置」写入 `skippedAt` | 避免每次点击都弹窗，同时保留入口 |
| 不自动写入知识库 | 报告沉淀必须用户主动，避免污染 |

## 6. 验证结果

- 后端 **1346/1346 PASS**；
- `stage44` **11/11**、`stage37` **8/8**、`stage35` **8/8**、`stage38` **3/3**、`lifecycle` **1/1**；
- 真实链路：隔离未配置 → 保存 → `CONNECTED` → `/chat provider=glm`，`/health` 不泄露 Key。

## 7. 遗留与回滚

遗留：真实第二台电脑、真实 429、隐私模式、SW 断连、触摸设备、深色模式均 NOT TESTED。

回滚：

1. 从 `manifest.json` 移除 `js/first-run.js`、`css/first-run.css`；
2. 删除 `js/content.js` 中 `LiuKanshanFirstRun?.mount(panel)`、`ensureBeforeOpen()` 与「深度研究」按钮；
3. 删除 `js/first-run.js`、`css/first-run.css`；
4. 用户状态键 `lks_model_setup_v1` 可保留，不影响旧逻辑。

## 8. 结论

P0 **PASS**；产品架构、研究入口、桌宠联动、UI 一致性 **PASS（入口与一致性层面）**；
研究报告质量与引用验证沿用阶段四十/四十一，本轮未改动评分与验证规则，未出现回退。
本阶段整体判定：**PARTIAL → 达成 P0 与入口目标，真实多机/限流场景仍未覆盖**。