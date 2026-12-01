# 阶段四十六：知乎直答作为“可选辅助服务”的补充验收报告

- 日期：2026-12-01
- 范围：产品配置决策核对与最小实现、六项场景测试
- 结论：**原则已落实（PASS）**；知乎直答从“仅 `.env` 只读”升级为“模型中心可配置/测试/启停的可选服务”，未加入普通聊天模型列表，`.env` 兼容保留。

## 一、审计结论（第一步：核对阶段四十五最终状态与代码）

| 原则 | 实现前状态 | 判定 |
| --- | --- | --- |
| GLM 为普通聊天主模型 | 模型中心默认 `glm`，聊天先走 GLM | 已满足 |
| 知乎直答是可选辅助服务 | 只读 `.env` 的 `ZHIHU_ACCESS_SECRET`，不参与聊天 | 部分满足 |
| 首次启动只引导 GLM | 首启引导只要求 GLM Key，无知乎字段 | 已满足 |
| 模型中心保留独立知乎配置入口 | **无**（`model-center.js` 无知乎卡片） | 缺口 |
| 可配置/测试/修改/停用知乎 | **无**接口、无开关 | 缺口 |
| 未配置不影响 GLM 聊天 | 已满足（`model-manager.js:411` 明确跳过 `zhihu`） | 已满足 |
| 需要知乎的功能明确提示不可用 | 部分（错误码散落，无统一停用态） | 缺口 |
| `.env` 兼容、不删除不泄露 | 只读，不回显 | 已满足 |
| 不加入普通聊天自动选择 | `if (id === "zhihu") continue` | 已满足 |
| 不重构模型中心 | — | 遵守 |

## 二、最小修改（第三步）

| 文件 | 改动 |
| --- | --- |
| `agent-core/providers/zhihu.js` | 增加运行时密钥/启停开关；`isConfigured()` 受开关控制；停用时抛 `PROVIDER_NOT_CONFIGURED`（`details.disabled=true`） |
| `agent-core/zhihu/assistant.js`（新增） | 状态/保存/启停/真实连接测试；密钥只进 DPAPI 凭证库；配置文件 `<dataDir>/zhihu-assistant.json` 仅存 `credentialId` 与 `lastTest` |
| `agent-core/server.js` | `GET/POST /zhihu/assistant`、`POST /zhihu/assistant/test`；`zhihuAssistant.init()` 接入启动 |
| `background.js` | `zhihu-assistant-status/save/test` 三个 action |
| `js/agent-api.js` | `getZhihuAssistant/saveZhihuAssistant/testZhihuAssistant` |
| `js/model-center.js` | 新增“知乎直答（可选辅助服务）”卡片：状态徽标、来源、最近测试、保存并测试、测试连接、启用/停用 |
| `css/model-center.css` | 卡片样式（`data-kind` 区分可用/停用/未配置） |

未修改：模型路由优先级、`MODEL_PRESETS`、聊天 Provider 选择、首启引导、`.env` 读取逻辑。

## 三、测试结果（第四步：逐项如实标记）

| # | 场景 | 方式 | 结果 |
| --- | --- | --- | --- |
| 1 | 首次启动仅配置 GLM | 真实浏览器 + 干净数据目录 + 真实 GLM Key | **PASS**（`tests/browser/stage45p1-real-firstrun.js`，5/5：引导无知乎字段 → 保存连接 → 真实聊天 → SW 重启恢复） |
| 2 | GLM 正常、知乎直答未配置时普通聊天 | Mock 浏览器（模型中心卡片显示“未配置”，聊天正常） | **PASS**（`tests/browser/stage46-zhihu-assistant.js`） |
| 3 | 模型中心配置知乎直答 | Mock 浏览器 + 真实隔离服务保存 | **PASS**（Mock：保存后自动测试；真实：`source:"ui"`、`credentialId:"cred_23f0…"`） |
| 4 | 知乎直答连接测试 | 真实知乎额度接口 | **PASS**（有效密钥 `CONNECTED`、剩余 96、307ms；无效密钥 `FAILED / PROVIDER_HTTP_ERROR / Code=20001`，未伪造成功） |
| 5 | 停用知乎直答后 GLM 是否仍正常 | 真实 `/chat` | **PASS**（`provider:"glm"`、`fallback_level:1`，回复正常） |
| 6 | 原有 `.env` 配置兼容性 | 真实服务状态 + 文件校验 | **PASS**（`source:"env"`、`envCompatible:true`；`.env` 的 mtime 仍为 2026-11-13、内容未改） |
| 7 | 知乎不在普通聊天模型列表 | 真实 `/models` | **PASS**（列表仅 `glm`；契约测试“停用知乎时 GLM 仍是第一顺位”） |
| 8 | 未配置时需知乎的功能明确提示 | 单元测试 | **PASS**（`CONFIG_INCOMPLETE` / `DISABLED`，不返回伪造成功） |
| 9 | 浏览器真实模型中心卡片外观 | 真实扩展 + 真实服务 | **NOT TESTED**（Mock 已覆盖交互；真实截图未单独采集） |

### 单元与脚本

- `agent-core/test/test-zhihu-assistant.js`：**7/7 PASS**（未配置不发起请求、保存不回显、重启持久、停用 `DISABLED`、`.env` 兼容、凭证读失败回退、停用后 GLM 仍第一顺位）。
- `agent-core/scripts/stage46-zhihu-assistant-check.mjs`（隔离实例 3213，真实网络）：**ok:true**，含“无效密钥必须失败”“磁盘无明文”断言，输出 `tests/stage46-zhihu-assistant.json`。
- `tests/browser/stage46-zhihu-assistant.js`：**5/5 PASS**。
- 回归：`stage44` 11/11、`stage23` 8/8、`functional` 28/28。

## 四、数据与安全

- 真实用户数据未清理：`.data` 仅新增 `zhihu-assistant.json`（状态文件，`credentialId:""`，无明文密钥），历史研究/KB/记忆/聊天未改。
- 密钥落盘位置：Windows DPAPI 凭证库（`agent-core/.data/credentials.json` 仅密文）；接口响应从不回显密钥（脚本断言 `savedSecretLeaked:false`）。
- `.env` 未被删除、覆盖或迁移；知乎仍可用 `.env` 单独运行。
- 未执行任何 Git 写操作。

## 五、剩余限制

1. 真实浏览器下模型中心知乎卡片的视觉验收未单独截图（NOT TESTED）。
2. 知乎直答“未配置”状态的**真实**服务未单独构造（真实环境本身带 `.env`），该分支由 Mock 与单元测试覆盖（PARTIAL）。
3. 知乎额度接口在额度耗尽/欠费时的提示文案未实测（NOT TESTED）。

## 六、验收期间发现的连带缺陷（已修复）

**现象**：补充验收过程中，真实已安装扩展 `chrome-extension://meffnamj…` 访问 `/models/glm/test` 被服务拒绝，日志连续出现「安全事件：拒绝来源」。原因有两层：

1. 我在真实数据目录上做配对测试时使用了占位扩展 ID（`aaaa…`），CORS 信任记录（TOFU）里只留下了这条占位记录；
2. `background.js` 的 `agentRequest()` 只在 **401** 时重新配对。被 CORS 信任策略拒绝时浏览器直接丢弃响应，扩展看到的是网络错误（非 401），因此永远不会触发重新配对 —— 一旦信任记录与当前扩展不符，扩展会**永久**连不上。

**影响**：属于真实可用性缺陷（换浏览器配置、清理数据、重装扩展 ID 变化都会触发），不是本次知乎改动引入。

**修复（最小改动）**：
- [background.js](background.js)：请求封装改为 `send()` 统一捕获网络层异常；网络失败或 401 时重新配对一次并重试，仍失败才返回 `NETWORK_ERROR`（提示可能未启动或来源未允许）。
- 服务端语义保持不变（未知扩展只能走配对接口，白名单模式仍然严格拒绝）。

**验证**：
- 新增 `tests/browser/stage46-pairing-recovery.js`（真实 Agent Core + 真实扩展）：先伪造陌生信任记录 → 扩展自动重新配对 → 信任记录包含当前扩展 ID → 模型中心正常列出 GLM。**3/3 PASS**。
- 测试结束后信任文件已还原（当前 `.data/extension-origins.json` 不存在，处于初始状态）。
- `test-cors-extension-trust.js` + `test-security.js` 复跑 **11/11 PASS**。
- 说明：占位信任记录是我测试时写入的真实数据目录，属操作污染，已清理；`.env`、历史研究、KB、记忆均未受影响。

## 七、前端样式对齐（最小修改）

用户反馈新增的知乎直答卡片风格与原界面不一致。按“复用现有令牌与控件类、不新造视觉语言”的最小方案调整：

| 项 | 调整前 | 调整后 |
| --- | --- | --- |
| 容器 | 自定义 `rgba(15,23,42,.1)` 边框、`12px` 圆角 | 复用模型条目规格：`var(--lks-line)` 边框、`11px` 圆角、`9px 10px` 内边距、`--lks-surface` 背景 |
| 标题 | 13px/600 自定义 | 复用 `.lks-model-item-title`（12px/650） |
| 状态徽标 | 自定义 `data-kind` 三套硬编码色 | 复用 `.lks-model-badge` 的 `is-connected` / `is-incomplete` |
| 输入框 | 自定义 30px/12px | 包进 `.lks-model-field`，与模型编辑器输入一致（11px、8px 圆角、焦点 outline 令牌） |
| 按钮 | 保存独占一行 | 全部使用 `.lks-model-btn`（10px），「保存并测试」为 `is-primary`，与模型操作行同排 |
| 结果提示 | 自定义颜色 | 复用 `.lks-model-status`，成功/失败走 `--lks-success` / `--lks-danger` |

实测（Mock，1246×703）：卡片宽 304px、圆角 11px、边框 `rgb(231,223,209)`、背景 `rgb(255,253,248)`、说明 10px、标题 12px，与相邻 GLM 条目一致。截图 `tests/browser/shots/46-zhihu-card-mock.png`。

回归：`stage46-zhihu-assistant` 5/5、`stage23`（模型中心）8/8、`stage44`（首启）11/11。
