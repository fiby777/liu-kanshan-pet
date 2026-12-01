# 阶段四十三 · 安全报告（STAGE43_SECURITY_REPORT）

## 结论摘要
本阶段只做 UI 修复与关系分类增量规则，**未新增网络出口、未新增依赖、未改动凭证与权限代码**；历史数据与 Git 工作区未被覆盖。

## 1. 密钥与凭证
- 前端仍不保存 API Key；Key 仅经后端 `model-center` 写入 DPAPI 凭证（`agent-core/.data/credentials.json`）。
- 本阶段新增代码不读取、不记录 Key；实测 `/health`、`/diagnostics` 输出不含 `apiKey`/`Authorization`/`Bearer`/`sk-`（沿用阶段四十二测试 `test-stage42-health.js` H3）。
- 状态：**PASS**

## 2. 外部内容不可信
- 研究执行链仍将网页/搜索结果作为数据：`evidence-verify.js` 只做文本比对，不执行内容；`web/fetch.js` 有 SSRF 防护（阶段四十）。
- 本阶段未新增 DOM `innerHTML` 注入外部文本：报告/观点仍使用 `textContent`/`createElement`；新增关系行与折叠区只拼接受控字段（关系标签、置信度、来源链接来自后端结构）。
- 状态：**PASS（代码审查）**

## 3. 模型输出与权限
- 模型输出不直接触发文件写入、Shell 或权限变更：Agent 工具白名单未改（本阶段未新增工具）。
- 关系分类为本地规则，不调用模型。
- 状态：**PASS**

## 4. 网络与端口
- Agent Core 仍只监听 `127.0.0.1:3210`；本阶段未修改 `server.js` 监听逻辑。
- 浏览器测试使用本地 Mock，不访问公网（Mock 路由全部本地）；真实 GLM 探针为一次显式低成本请求。
- 状态：**PASS**

## 5. 数据保护
- 未修改历史研究任务（68 个，聚合 `ecc41916e59cddcd5def3bced89a7d02` 未变）。
- 未修改知识库（`a62038dea2f42fb95c1d7445512e98cb`、v1、11 资产、2 关系未变）。
- 未修改长期记忆、用户配置、历史报告。
- 未执行 `git add/commit/push/reset/clean/checkout/restore/stash`；HEAD 保持 `0e8f8db`。
- 状态：**PASS**

## 6. 新增/修改文件的安全面
- `js/knowledge-workspace.js`：新增滚动定位与折叠渲染，无 eval、无动态脚本注入；`scrollTo` 仅作用于容器。
- `agent-core/exploration/relations.js`：纯函数正则与字符串处理；新增正则均在短文本上执行，无回溯风险放大器（模式简单、长度受限）。
- `tests/browser/mock-agent-core.js`：仅测试进程内 Mock，不进入发布产物。
- 状态：**PASS**

## 7. 未覆盖
- 真实恶意网页注入 / 提示词注入对抗测试：**NOT TESTED**
- 真实限流/欠费/取消的云端行为：**NOT TESTED**（沿用阶段四十二结论）
- 扩展在他人电脑上的配对与 CORS 行为：**NOT TESTED**（阶段四十二已记录）