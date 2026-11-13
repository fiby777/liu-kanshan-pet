# 阶段七测试与交付记录

> 日期：2026-11-13  
> 扩展版本：0.6.0  
> 环境：Windows、Microsoft Edge headless 157.0.4341.42、Node.js v24.22.1、npm 11.19.1  
> 测试性质：除“真实后端调用”一项外，浏览器测试均使用 Mock Agent Core，不调用真实模型。

## 一、结论速览

| 测试项 | 结果 | 说明 |
| --- | --- | --- |
| 后端单元/集成测试 `agent-core npm test` | **PASS 159/159** | Mock Provider，不调用真实 API |
| 浏览器功能测试 `tests/browser/functional.js` | **26 PASS / 1 FAIL / 0 BLOCKED** | 唯一 FAIL 是既有“任务文本修改”缺口 |
| 浏览器异常测试 `tests/browser/edge-cases.js` | **PASS 7/7** | 重复注入、快速点击、小窗口、扩展重载、损坏存储 |
| 阶段七接入测试 `tests/browser/agent-core.js` | **PASS 7/7** | 来源标签、三级降级、离线、并发保护、历史持久化 |
| 摘要算法回归 `tests/run-summary-tests.js` | **PASS** | 17 组用例，全部新算法断言通过 |
| 打包产物 `tests/browser/package-smoke.js` | **PASS** | `dist/extension` 版本 0.6.0；后端未启动时页面分析回退本地规则 |
| 浏览器重启持久化 `tests/browser/restart.js` | **PASS** | 同一 Edge profile 关闭重开后任务保留 |
| 真实后端 `GET /health` | **PASS** | 返回 `{"ok":true}` |
| 真实后端一次 `POST /chat` | **PASS** | `provider=glm`、`fallback_level=1`、`pet_state=happy_wave` |
| 真实知乎备用链路 | **NOT TESTED** | 知乎额度已用尽（剩余 0），未重复消耗/触发真实备用调用 |

**Mock 测试通过不等于真实模型调用通过。** 浏览器测试中的“GLM / 知乎 / 本地预设”均由 `tests/browser/mock-agent-core.js` 按场景返回固定结果；真实模型验证仅以本文件“真实后端调用”一节为准。

## 二、阶段七接入测试（Mock Agent Core）

文件：`tests/browser/agent-core.js`  
Mock 服务：`tests/browser/mock-agent-core.js`，固定监听 `127.0.0.1:3210`。运行前需关闭真实 Agent Core，避免端口冲突。

| 用例 | 结果 | 验证点 |
| --- | --- | --- |
| GLM 主模型回复与来源标签 | PASS | `/chat` 请求只发一次；来源标签为“GLM 主模型”；上下文保存一轮问答 |
| 知乎直答（备用）与本地备用回复标签 | PASS | `provider=zhihu` 显示“知乎直答（备用）”；`fallback_level=3` 显示“本地备用回复” |
| 本地功能查询不请求模型也不污染上下文 | PASS | “今日任务”由本地回答；不产生 `/chat` 请求；不进入模型上下文 |
| 慢响应期间重复提交不会并发发送 | PASS | 1.5 秒慢响应下连续提交仅产生 1 条用户消息、1 次请求 |
| 刷新后聊天记录与模型上下文保留 | PASS | 展示记录与模型上下文分开关联；欢迎语不进入上下文 |
| 知乎分析来源标签与本地规则回退 | PASS | 文章正文进入 `<<< >>>` 不可信文本区；`preset` 时回退到本地规则摘要 |
| Agent Core 离线时友好提示且保留历史 | PASS | 显示“AI 服务未连接”；历史回复保留；失败轮次不写入上下文 |

## 三、浏览器功能与边界测试

### 3.1 功能测试

文件：`tests/browser/functional.js`  
结果：**PASS=26，FAIL=1，BLOCKED=0**。

通过的测试覆盖：

- 扩展加载与桌宠注入、面板开关、`Escape`、九种姿态、呼吸/眨眼、`prefers-reduced-motion`；
- 图片加载失败降级；
- AI 聊天欢迎语、Agent Core 回复、来源标签与姿态联动；
- 空输入与 XSS 文本安全处理；
- 今日任务增删改查中的增/删/完成/持久化/边界/跨天重置/损坏数据；
- 番茄钟开始/暂停/继续/重置、设置持久化、阶段结束与休眠恢复；
- 知识纸条、情绪签到；
- 知乎文章/回答/问题描述读取、AI 摘要卡片、长文截断、取消读取、SPA 跳转、重新生成、复制、隐藏/脚本/图片内容过滤。

唯一失败：

| 用例 | 结果 | 原因 |
| --- | --- | --- |
| 任务文本修改能力 | **FAIL（已知）** | 今日任务没有“修改文本”入口。阶段三计划只要求添加、删除、标记完成和数量统计；阶段五清单中的“修改”未实现。该项不是阶段七引入的问题，本次未擅自增加功能。 |

### 3.2 异常与边界测试

文件：`tests/browser/edge-cases.js`  
结果：**PASS=7/7**。

覆盖：重复注入、快速连续点击、多次开关面板后发送消息、360×640 小窗口、640×400 等效视口、扩展重载恢复、损坏本地存储启动与恢复。

### 3.3 摘要算法回归

文件：`tests/run-summary-tests.js`  
结果：17 组用例全部新算法断言通过。

| 指标 | 旧算法 | 新算法 |
| --- | --- | --- |
| 覆盖率 | 86.7% | 100.0% |
| 重复度 | 6.7% | 0.0% |
| 章节覆盖 | 69.4% | 91.7% |
| 连贯性 | 86.7% | 93.3% |
| 平均耗时 | 0.97ms | 6.31ms |

## 四、后端测试

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core"
npm test
```

结果：**tests 159 / pass 159 / fail 0**。

覆盖：参数解析、Provider 请求与错误映射、场景路由、上下文合并、知乎额度监控、三级降级、CORS（含 `chrome-extension://` 精确回显与扩展 ID 白名单）、Host 校验、请求限额、错误脱敏等。

## 五、真实后端调用

启动方式：

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core"
npm start
```

### 5.1 健康检查

```text
GET http://127.0.0.1:3210/health
→ {"ok":true}
```

结果：**PASS**。

### 5.2 真实 GLM 对话

请求：

```json
{
  "scene": "chat",
  "messages": [{ "role": "user", "content": "在吗？" }]
}
```

响应（实际）：

```json
{
  "reply": "在的，你好呀！",
  "pet_state": "happy_wave",
  "provider": "glm",
  "fallback_level": 1
}
```

结果：**PASS**。这是一次真实模型调用，不是 Mock。

### 5.3 真实知乎备用

**NOT TESTED。** 原因：知乎额度接口显示剩余额度为 0，真实调用会返回 HTTP 429 / `insufficient_quota`，并映射为 `QUOTA_EXCEEDED`。为避免无意义消耗与重复失败，本次未再次触发真实知乎调用；备用链路的代码路径由 Mock 测试覆盖，但不能据此声称真实知乎调用通过。

## 六、安全与隐私核对

- `manifest.json` 仅声明 `storage` 权限，`host_permissions` 仅 `http://127.0.0.1:3210/*`。
- 扩展不持有 API Key，不直接请求智谱或知乎；密钥只存在 `agent-core/.env`。
- `agent-core/.env.example` 中原有的真实格式密钥已替换为占位符。由于该文件曾被 Git 跟踪，历史提交中仍可能存在旧值；**如果那是真实密钥，请立即到智谱控制台轮换**。
- 后端 CORS 精确回显 `chrome-extension://` 来源，不使用 `*`；可选 `ALLOWED_EXTENSION_IDS` 白名单。
- 模型回复、页面文本、错误提示均通过 `textContent` / `createElement` 渲染，不使用 `innerHTML`。
- 页面正文不写入 `chrome.storage.local`；聊天展示记录与模型上下文分开存储。
- 同步/迟到的 AI 响应通过请求序号丢弃，避免旧响应覆盖新状态；发送期间禁用重复提交。

## 七、未解决与后续建议

1. **任务文本修改**：既有功能缺口，测试保持 `FAIL`；是否补充由下一阶段确认。
2. **Agent Core 手动启动**：扩展无法自动拉起本机 Node 进程；可考虑桌面快捷方式、系统服务或托盘程序，但需单独设计权限与安装流程。
3. **本地访问令牌**：当前只有 CORS，本机其它程序仍可调用 `127.0.0.1:3210`；如需要，确认后再增加 `AGENT_TOKEN`。
4. **真实知乎备用链路**：额度恢复后建议执行一次 `npm run test:real` 并记录真实结果。
5. **真实知乎 DOM**：仍受 403/登录限制，建议在可登录环境做一次人工 smoke。
6. **Chrome 实测**：当前环境只有 Edge，Chrome 仍为 `NOT TESTED`。
7. **模型名称**：实际默认模型为 `glm-4-flash`，不是 `glm-4.7-flash`；前端与文档均未使用虚构的 4.7 名称。
