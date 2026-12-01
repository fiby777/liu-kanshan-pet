# 阶段四十五 P1：实现报告

- 日期：2026-12-01
- 范围：只修复阶段四十五验收暴露的 P1 项；未重写已通过模块，未改模型链、未引入新依赖、未改历史数据。

## 1. 研究来源与质量

### 1.1 Web 搜索可用性（`agent-core/web/search.js`）
- Bing 改直连 `https://cn.bing.com/search`（`www.bing.com` 在本网络 302 到 cn）。
- 新增 `normalizeSearchQuery()`：去引号/中文标点、压缩空白、最多 3 词、保持原词序（实测中英重排更差）。
- 新增 `looksLikeDictionary()`：识别“首词被当成词条”的字典退化页（百科/汉典/笔顺类标题与域名）。
- 新增 `bingRetryQueries()`：命中字典退化时按“前 2 词 → 中文词组合”顺序重试，成功后返回 `retriedQuery` 供诊断。
- DuckDuckGo 保留为后备；本网络不可达时如实失败，不伪造结果。

### 1.2 配额与来源结构（`agent-core/research/executor.js`）
- `webSlotsUnused()`：当 Web 从未成功产出、但确实尝试过时，不再为 Web 预留槽位，知乎可用满 `sourceLimit`（修复“只有 2 个来源”）。
- `webBootstrap`：来源偏好全部判成知乎时，首轮仍强制走一次 Web 检索（否则整个研究只会有摘要型来源，引用永远无法验证）；失败照常记录，不重试风暴。
- `enrichEvidenceExcerpts()`：证据条目按 `supportingSourceIds/opposingSourceIds/sourceIds` 找到真实来源，从正文定位真实摘录回填；原摘录来自搜索摘要时替换并标 `excerptReplacedFromSnippet`。
- 报告阶段预算：单次 120s、总 240s，剩余不足 30s 直接走本地报告，避免 12 分钟卡死。

### 1.3 质量与部分完成原因
- `exploration/quality.js`：新增 `sourceNotes`（无来源 / 无全文两类提示）。
- `research/report-sections.js`：新增 `source_insufficient`（medium），独立来源少于 `minIndependentSources`（默认 4）时写入 `partialReasons`，不把“来源不足”伪装成完成。

## 2. 安全

### 2.1 Token ACL（`agent-core/security/windows-acl.js` + `local-auth.js`）
- 用 PowerShell 取当前用户 SID（Git Bash 的 `whoami` 不支持 `/user`）。
- `icacls /inheritance:r /grant:r *<sid>:F *S-1-5-18:F *S-1-5-32-544:F` 收口；创建即收紧，旧文件在启动时自愈。
- `verifyAcl` 校验：无继承、必须有当前用户与 SYSTEM、Users/Everyone/Authenticated 不得有写权限。
- 失败抛 `ACL_RESTRICT_FAILED`，不静默降级为明文/宽松权限。

### 2.2 CORS 扩展信任（`local-auth.js` + `server.js`）
- 普通网页 Origin 一律 403；扩展 Origin 需在信任列表（TOFU：首次 `POST /security/pair` 后记录，最多 10 个）。
- `ALLOWED_EXTENSION_IDS` 可显式白名单，配置后只认白名单。
- `Access-Control-Allow-Origin` 精确回显，永不 `*`；`OPTIONS` 未授权 403、受信 204。

## 3. 数据目录统一

- `agent-core/server.js`：KB、学习、研究正文、研究任务、Agent 任务、知乎缓存全部改用 `resolveDataDir()`；`/security/status.dataDir` 也返回真实路径。
- 隔离验收不再污染 `agent-core/.data`（新增 `test/test-data-dir.js` 回归）。

## 4. 新增/修改文件

新增：
- `agent-core/security/windows-acl.js`
- `agent-core/test/test-token-acl.js`
- `agent-core/test/test-cors-extension-trust.js`
- `agent-core/test/test-data-dir.js`
- `agent-core/test/test-stage45p1-sources.js`
- `agent-core/scripts/stage45p1-firstrun-run.mjs`
- `agent-core/scripts/stage45p1-research-run.mjs`
- `agent-core/scripts/stage45p1-demo-report.mjs`
- `tests/browser/stage45p1-real-firstrun.js`

修改：
- `agent-core/web/search.js`、`agent-core/research/executor.js`、`agent-core/research/report-sections.js`
- `agent-core/exploration/quality.js`、`agent-core/security/local-auth.js`、`agent-core/server.js`
- `agent-core/package.json`（测试清单）

## 5. 约束遵守
- 未改模型链（GLM-4-Flash → 知乎直答 → 本地预设），未把知乎直答当普通模型。
- 未引入第三方搜索/依赖，未改动历史研究、KB、记忆、聊天与 `.env`。
- 未执行任何 Git 写操作；未重建 0.40.0 交付物。
