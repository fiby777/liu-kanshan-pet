# 阶段三十三实现报告

## 新增

- `agent-core/knowledge/schema.js`
- `agent-core/knowledge/prompts.js`
- `agent-core/knowledge/engine.js`
- `agent-core/test/test-knowledge-engine.js`
- `agent-core/test/test-knowledge-server.js`
- `js/knowledge.js`
- `css/knowledge.css`
- `tests/browser/stage33.js`

## 修改

- `agent-core/server.js`：`/knowledge/analyze|compare|report|evidence`，512KB 限制，缓存来源读取。
- `agent-core/agent/config.js`、`agent-core/agent/tools.js`：4 个只读知识工具，总数 13。
- `js/agent-api.js`、`background.js`：知识分析消息、130s 超时、响应解包。
- `js/content.js`：聊天工具栏“知识”入口、mount/close。
- `manifest.json`：0.33.0，加载 knowledge JS/CSS。
- `tests/browser/mock-agent-core.js`：`/knowledge/analyze|compare` Mock。
- 测试脚本、构建脚本、版本与文档。

## 关键修复

- `knowledge.js` 根节点误用 class 选择器作为 ID → 补 `id="lks-knowledge"`。
- knowledge 脚本加载顺序调整到 `content.js` 之前。
- `background.js` 缺少 `KNOWLEDGE_TIMEOUT_MS`，导致请求未发出。
- `handleKnowledgeAnalyze/Multi` 未解包 `requestAgentCore` 的 `{ok,data:{success,data}}`，导致所有请求被误报不可用。

## 使用

- 任意知乎页面 → 页面辅助 → “知识” → 分析当前页面。
- 多观点：输入 2–5 个已打开并缓存的知乎回答/文章链接 → 比较。
- 结果可保存为本地知识报告；只保留分析结果，不保留全文/Key。

## 限制

- 真实模型/真实知乎端到端未验收。
- 无自主搜索、自动补资料、知识库（属于后续阶段）。
