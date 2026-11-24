# 阶段二十三：测试报告

> 版本：0.23.0  
> 日期：2026-11-16  
> 测试环境：Windows 11、Node.js 20+、Edge headless（扩展 MV3）、本机 Agent Core `127.0.0.1:3210`  
> 原则：Mock 测试与真实 API 测试分开记录；浏览器 Mock 不等于真实模型。

## 1. 总结

| 层级 | 结果 |
| --- | --- |
| 后端单元/集成（`agent-core npm test`） | **373/373 PASS**（26 个测试文件） |
| 模型中心专项单测 | **7/7 PASS** |
| 服务端模型路由 | **PASS**（`test-server.js` 55/55，含 defaultId/Key/错误形状） |
| 浏览器 Mock 模型中心 | **8/8 PASS** |
| 全浏览器回归 | **PASS**（functional 28、stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、stage13-semantic 6、stage14 9、stage15 7、stage16 11、stage17 10、stage17-chat 8、stage19 8、stage20 7、stage21 6、stage23 8、edge 7） |
| 真实 GLM | **PASS**（连接测试 + `/chat`） |
| 真实本地 OpenAI-Compatible 上游 | **PASS**（创建/测试/默认/聊天/删除） |
| 真实第三方 DeepSeek/通义/OpenAI | **NOT TESTED**（无 Key，未消耗额度） |
| Chrome | **NOT TESTED**（使用 Edge headless） |

## 2. 后端测试

命令：

```bash
cd agent-core
npm test
```

结果：

```text
tests 373
pass 373
fail 0
duration_ms ≈ 126640
```

覆盖：

- `test-model-center.js` 7 项：创建/更新/删除、Key 分离、测试成功/失败、默认需验证、空 Key 保留、默认删除保护、凭证不可用不回退明文。
- `test-server.js` 55 项：模型路由、`defaultId` 正确性、Key 缺失、404、输入校验、错误统一形状。
- 既有 Provider/Manager/Agent/聊天/摘要/学习/记忆测试未删除，全部通过。

## 3. 浏览器 Mock 测试（舞台 23）

运行：

```bash
node tests/browser/stage23.js
```

结果 **8/8 PASS**：

1. 从聊天工具栏打开模型中心；GLM 默认、布尔能力正确显示、GLM 编辑/删除受限。
2. 添加 OpenAI-Compatible 模型并测试成功；保存前不写配置。
3. 保存后为“未测试”，Key 不进入 `chrome.storage`。
4. 对已保存模型测试连接并设为默认。
5. 编辑时留空 Key 保留原 Key，修改 Base URL 后状态重置为未测试。
6. 删除默认模型需要回退，GLM 不可删。
7. 无效 Key 测试失败、不保存为已连接。
8. 凭证存储不可用 banner + 禁用添加；重开列表状态保持。

截图：

- `tests/browser/shots/23-model-center.png`
- `tests/browser/shots/23-model-editor.png`

## 4. 真实集成测试

### 4.1 DPAPI

- 写入 `test-key-123` → 读回一致；密文文件不含明文。
- 状态：**PASS**（本机 Windows）。

### 4.2 本地 OpenAI-Compatible 上游

用 3211 端口自建固定响应上游，不消耗第三方额度：

1. 添加 `local-compat`（显式 `allowLocalhost`）：PASS。
2. 连接测试 83ms：PASS。
3. 设为默认：PASS，`defaultId` 正确。
4. `/chat`：`provider=local-compat`、`fallback_level=1`，返回本地上游文本：PASS。
5. 删除：PASS，默认回 GLM，凭证/配置清理。
6. 清理后 `.data/models.json` 为空、`credentials.json` 为空。

### 4.3 真实 GLM

- `/models/glm/test`：PASS（约 751–1432ms）。
- `/chat`：PASS（provider=glm，正常返回）。
- 这是用户已配置的 GLM-4-Flash，非 Mock。

### 4.4 真实第三方

- DeepSeek、通义千问、OpenAI：**NOT TESTED**。
- 原因：没有用户提供的真实 Key；不伪造、不消耗额度。
- 结论：Adapter 代码与 OpenAI 协议兼容性有本地上游验证，但不能宣称真实供应商已验证。

## 5. 回归

全浏览器（Edge headless，Mock Agent Core）结果：

| 套件 | 结果 |
| --- | --- |
| functional | 28/28 PASS |
| stage9 | 16/16 PASS |
| stage10 | 9/9 PASS |
| stage11 | 10/10 PASS |
| stage12 | 8/8 PASS |
| stage13 | 6/6 PASS |
| stage13-semantic | 6/6 PASS |
| stage14 | 9/9 PASS |
| stage15 | 7/7 PASS |
| stage16 | 11/11 PASS |
| stage17（拖动） | 10/10 PASS |
| stage17-chat | 8/8 PASS |
| stage19 | 8/8 PASS |
| stage20 | 7/7 PASS |
| stage21 | 6/6 PASS |
| stage23 | 8/8 PASS |
| edge | 7/7 PASS |

知乎直答独立回归：stage9/10/13-semantic/21 中相关链路通过；模型中心的增删/默认切换不影响知乎搜索结果与直答。

## 6. 安全检查

| 检查 | 结果 |
| --- | --- |
| Key 不在 `/models` 响应 | PASS |
| Key 不在 chrome.storage | PASS（stage23 断言） |
| Key 不在日志 | PASS（代码审查；日志不打印请求体） |
| DPAPI 密文 | PASS（本机） |
| 不可用不降级明文 | PASS |
| 只监听 127.0.0.1 | PASS（服务端测试） |
| CORS/Host | PASS（既有 test-server） |
| Base URL SSRF 校验 | PASS（单测） |
| 删除默认保护 | PASS |
| 删除只清本模型凭证 | PASS |
| 知乎独立 | PASS |

## 7. 未覆盖/限制

- Chrome、真实知乎登录页、真实第三方供应商、多用户/并发压力：**NOT TESTED**。
- 重定向到私网逐跳校验：**NOT IMPLEMENTED**（残余风险）。
- 模型能力自动探测：**NOT IMPLEMENTED**；UNKNOWN 显示“未验证”。
- summary/learning/intent 未迁移到 ModelManager。

## 8. 发布包验收

- 发布目录：`release/liu-kanshan-2.0-personal/`，188 文件。
- ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准。
- stage18：**6/6 PASS**（版本 0.23.0、22 个 content scripts、仅 storage 权限、无 `.env`/`.data`/`node_modules`/`tests`；发布扩展加载/聊天/任务/阅读/拖动）。
- package-smoke：**PASS**（0.23.0 扩展可加载；无 Key 时明确“本地 Agent Core 未连接，已使用本地规则摘要”）。
- 发布包包含 9 份阶段二十三文档；不包含 `.data` 与凭证。

## 9. 结论

阶段二十三核心功能通过 Mock、服务端、真实 GLM、本地 OpenAI-Compatible 集成测试；真实第三方 API 未验证，已明确记录。原有桌宠功能全量回归通过。
