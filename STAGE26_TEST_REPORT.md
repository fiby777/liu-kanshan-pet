# 阶段二十六：测试报告

版本：0.26.0  
测试时间：2026-11-17  
环境：Windows；Node.js；Edge headless + 扩展；Mock Agent Core；本机 Agent Core（真实 GLM）。

## 1. 后端单元/接口

```text
cd agent-core
npm test
```

- 结果：**398/398 PASS**，30 个测试文件，约 127 秒。
- 包含 `test-stage26.js` **7/7**：
  1. 任务分类（编程/数学/聊天）。
  2. manual/default/auto 三模式选择。
  3. 禁用模型/上下文超限/未知能力处理。
  4. 个性化优先级（当前指令覆盖设置/记忆）。
  5. `.data/model-routing.json` 读取、损坏回退、保存。
  6. `GET/PUT /models/routing`。
  7. `/chat` 默认/手动 `model_info`、手动缺失且禁止降级的错误。
- 原有上下文/记忆/模型中心/服务端测试全部保持通过。

## 2. 浏览器测试

全浏览器回归（Mock Agent Core）：

| 测试 | 结果 |
| --- | --- |
| functional | 28/28 PASS |
| stage9 知乎提取 | 16/16 PASS |
| stage10 长文 | 9/9 PASS |
| stage11 阅读 | 10/10 PASS |
| stage12 意图 | 8/8 PASS |
| stage13 记忆 | 6/6 PASS |
| stage13-semantic | 6/6 PASS |
| stage14 情绪动作 | 9/9 PASS |
| stage15 学习 | 7/7 PASS |
| stage16 主动交互 | 11/11 PASS |
| stage17 拖动 | 10/10 PASS |
| stage17-chat | 8/8 PASS |
| stage19 生命感 | 8/8 PASS |
| stage20 UI | 7/7 PASS |
| stage21 Agent | 6/6 PASS |
| stage23 模型中心 | 8/8 PASS |
| stage24 上下文 | 4/4 PASS |
| stage25 提醒 | 5/5 PASS |
| stage26 记忆/个性化/调度 | **7/7 PASS** |
| edge-cases | 7/7 PASS |

`stage26` 覆盖：

1. 模型中心显示三模式，GLM 布尔能力正确。
2. 手动模型保存，关闭重开后保持。
3. 聊天卡片显示实际 `model_info`，不伪造来源。
4. 记忆中心个性化开关/风格持久化。
5. 添加记忆后批量删除。
6. 跨会话：添加“比较学习方案时请用表格”，清空对话生成新 `conversation_id`，新会话仍携带该相关记忆。
7. 调度/记忆设置进入请求时不含 API Key，旧敏感字段不进入普通 payload。

截图：

- `tests/browser/shots/26-model-routing.png`
- `tests/browser/shots/26-memory-personalization.png`

## 3. 真实模型测试

真实 GLM（本机 Agent Core，未使用 Mock）：

| 场景 | 结果 |
| --- | --- |
| default 模式 | PASS：`provider=glm`，`model_info.mode=default`，task=chat |
| manual 指定 GLM | PASS：`mode=manual`，`provider=glm`，未静默替换 |
| auto 普通聊天 | PASS：`task=coding` 的测试请求按规则分类；普通聊天回 GLM |
| 手动缺失 + 禁止降级 | PASS（HTTP 测试）：返回错误，不偷偷使用默认模型 |

本地 OpenAI-Compatible 测试：

- 临时本地服务（3211）；创建 `local-test`，priority 80，tags `coding/reasoning`。
- `/models/:id/test` PASS（CONNECTED）。
- auto 编程任务选择 `local-test`，reason 包含“适用任务匹配、代码能力、窗口未知”。
- 普通聊天 auto 仍选择 GLM。
- 删除模型后回 GLM；临时服务、配置、凭证已清理。

**没有真实配置 DeepSeek / 通义 / OpenAI 并进行请求**，标记 `NOT TESTED`，没有消耗额度。

## 4. 数据/安全

- 原长期记忆结构向后兼容；读取旧记录补 `state=current`、`temporary` 默认值。
- 导出 JSON 仅包含记忆与设置；导入合并且不删除现有。
- `stage26` 检查聊天 payload 不含 API Key；模型中心仍只在表单内存保存 Key。
- 调度配置与模型配置分离；默认 GLM 未被自动修改。
- 知乎直答保持独立，未进入 `/models` 或自动调度候选。

## 5. 未测试 / 已知限制

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实第三方模型（DeepSeek/通义/OpenAI） | NOT TESTED | 无 Key，未发送请求 |
| 真实跨会话长期记忆注入 | PARTIAL | 浏览器 Mock 完整验证；真实 GLM 调度已测，但未单独做真实记忆影响对比 |
| 真实模型故障/超时/429 降级 | PARTIAL | 路由/降级逻辑有单元/HTTP/Mock；未制造真实故障 |
| 向量语义检索 | MISSING | 当前为关键词/同义词/bigram |
| 自动记忆静默写入 | MISSING（设计选择） | 仍为提案 + 用户确认 |
| 记忆自动备份目录 | MISSING | 只有手动导出 |
| 调度接入 `/summary` `/learn` `/agent` | MISSING | 仅 `/chat` |
| 成本/额度感知调度 | MISSING | 无成本数据，不编造 |
| Chrome 正式浏览器 | NOT TESTED | 使用 Edge headless |
| 多用户/云端 | OUT OF SCOPE | 本机单用户 |

## 6. 发布包验收

- 版本：0.26.0。
- 发布目录：`release/liu-kanshan-2.0-personal/`，**213 文件**。
- ZIP：`release/liu-kanshan-2.0-personal-release.zip`；**大小与 SHA-256 以 `release/SHA256.txt` 为准**（避免文档自引用导致哈希循环）。
- `stage18` 发布包验收 **6/6 PASS**：版本/22 个 content scripts/无 `.env` `.data` `node_modules` `tests`、扩展加载、聊天、任务、页面读取、拖动。
- `package-smoke` PASS（无 Agent Core 时本地规则摘要，无控制台异常）。
- 发布包包含 8 份 `STAGE26_*` 文档和 context/model-router/personalization 后端模块。

## 7. 结论

阶段二十六的核心链路已通过 Mock + 真实 GLM 验证：

- 原有长期记忆数据兼容，新增状态/生命周期/导入导出/批量管理。
- 个性化按“当前指令优先”生效，并有浏览器可验证设置。
- 三模式调度、能力/tags/priority、模型中心配置与聊天 `model_info` 已接通。
- 真实 GLM default/manual/auto 通过；真实第三方 API 未测试。

没有发现需要停止交付的阻塞问题；未完成项已在上表明确标记，不将 Mock 结果当作真实模型结果。
