# SUBMISSION_WEB_AUDIT_REPORT.md

- 审计对象：`liu-kanshan-pet/submission/`
- 审计日期：2026-12-06
- 审计方式：只读扫描（脚本 `competition-site/tools/audit-submission.mjs`，结果 `competition-site/tools/submission-audit.json`）
- 审计结论：**22 个文件全部可公开、0 个需要排除、0 个损坏、0 个重复；全部文件小于 Cloudflare Pages 单文件上限，可直接静态托管。**
- 原始目录是否被修改：**没有**。本次只新增 `competition-site/`，`submission/` 内的文件、文件名、层级、字节与 SHA-256 均未变化。

---

## 1. 目录与文件总览

| 指标 | 数值 |
| --- | --- |
| 文件夹 | 5 个（`demo/`、`documents/`、`reports/`、`screenshots/`、`video/`） |
| 文件 | 22 个 |
| 总大小 | 26,408,690 B（约 25.19 MiB） |
| 可公开展示 | 22 个 |
| 需排除的敏感文件 | **0 个** |
| 空文件 | 0 个 |
| 重复文件（SHA-256 相同） | 0 组 |
| 损坏/不可读文件 | 0 个（ZIP 结构可读、EXE 具备 MZ 头、PNG 可解码） |

## 2. 文件清单（原始相对路径）

| 文件 | 类型 | 字节 | 展示方式 | SHA-256 前 12 位 |
| --- | --- | --- | --- | --- |
| `demo/LiuKanshan-Extension-0.42.0.zip` | ZIP（MV3 扩展包） | 2,353,022 | 下载 | `634caf679ae7` |
| `demo/LiuKanshan-Setup-0.42.0-x64.exe` | PE（Windows 安装包） | 23,198,213 | 下载 | `5520b16d9a9b` |
| `demo/RUNNING_GUIDE.md` | Markdown | 8,100 | 在线阅读 / 下载 | `2de0cb50bbcc` |
| `demo/USER_GUIDE.md` | Markdown | 18,586 | 在线阅读 / 下载 | `fdbbeb437d4b` |
| `documents/PRODUCT_PLAN.md` | Markdown（产品计划书） | 15,927 | 在线阅读 / 下载 | `5f15b3bee1a0` |
| `FINAL_SUBMISSION_REPORT.md` | Markdown | 6,617 | 在线阅读 / 下载 | `7028d8753135` |
| `README.md` | Markdown（交付索引） | 3,193 | 在线阅读 / 下载 | `8671dd817c52` |
| `reports/SUBMISSION_AUDIT_REPORT.md` | Markdown | 10,040 | 在线阅读 / 下载 | `5f250bb2374f` |
| `reports/SUBMISSION_TEST_REPORT.md` | Markdown | 7,106 | 在线阅读 / 下载 | `0f457693f606` |
| `screenshots/01-pet-home.png` | PNG | 27,399 | 在线预览 / 下载 | `76a6a53f1a00` |
| `screenshots/02-chat-real.png` | PNG | 46,152 | 在线预览 / 下载 | `6b3a4274c7c3` |
| `screenshots/03-panel-home.png` | PNG | 58,111 | 在线预览 / 下载 | `fdcecb9e817b` |
| `screenshots/04-workspace-home.png` | PNG | 78,906 | 在线预览 / 下载 | `c3e5b6f70634` |
| `screenshots/05-agent-tasks.png` | PNG | 79,055 | 在线预览 / 下载 | `e735e1b345cf` |
| `screenshots/06-research-report.png` | PNG | 124,819 | 在线预览 / 下载 | `1aee65c9deed` |
| `screenshots/07-evidence-chain.png` | PNG | 126,982 | 在线预览 / 下载 | `c81bf0221a7f` |
| `screenshots/08-settings-security.png` | PNG | 97,926 | 在线预览 / 下载 | `ee94526c7e65` |
| `screenshots/10-report-direct.png` | PNG | 136,215 | 在线预览 / 下载 | `fd838b070507` |
| `screenshots/capture-meta.json` | JSON | 121 | 在线查看 / 下载 | `5c7d0b627cf5` |
| `screenshots/README.md` | Markdown | 2,085 | 在线阅读 / 下载 | `12d160a04851` |
| `SUBMISSION_CHECKLIST.md` | Markdown | 4,752 | 在线阅读 / 下载 | `b4f86a523f13` |
| `video/DEMO_VIDEO_GUIDE.md` | Markdown（录制脚本） | 5,363 | 在线阅读 / 下载 | `0488132a84ab` |

### 关键资料识别

- **Windows 安装包**：`demo/LiuKanshan-Setup-0.42.0-x64.exe`（唯一，最新）
- **浏览器扩展包**：`demo/LiuKanshan-Extension-0.42.0.zip`（同一份 MV3 包，Chrome 与 Edge 通用；**没有**再单独出 Chrome/Edge 两个包）
- **产品计划书**：`documents/PRODUCT_PLAN.md`
- **安装/使用说明**：`demo/RUNNING_GUIDE.md`、`demo/USER_GUIDE.md`
- **测试与审计报告**：`reports/SUBMISSION_AUDIT_REPORT.md`、`reports/SUBMISSION_TEST_REPORT.md`
- **演示材料**：`video/DEMO_VIDEO_GUIDE.md`（分镜与口播脚本）
- **PDF**：0 个；**视频文件**：0 个；**DOCX/PPTX**：0 个

> 说明：任务书里列举的 “Chrome 扩展包 / Edge 扩展包 / PDF / 演示视频” 在本项目中分别对应
> 「同一份 MV3 扩展包」「计划书的 Markdown 版」「仅录制脚本（视频由作者本人录制）」。
> 展示页按真实文件呈现，没有为了凑齐类别而编造文件。

## 3. 安全检查

| 检查项 | 结果 | 说明 |
| --- | --- | --- |
| `.env` 文件 | 0 | 未出现在 `submission/` |
| API Key 文本 | 0 | 扫描 `sk-…`、`Bearer …`、`ghp_…`、`"apiKey":"…"` 模式 |
| Cookie / Token / 密码 | 0 | 无凭据文件；`capture-meta.json` 仅含采集时间与 Mock 标记 |
| 聊天记录 | 0 | 无 `conversations/`、无对话导出 |
| 长期记忆数据 | 0 | 无 `memories/`、无记忆导出 |
| 内部日志 | 0 | 无 `.log`、无 `nohup` 输出 |
| 本机绝对路径 | 0 | 文档中未出现 `C:\Users\...` 路径 |
| 真实用户数据 | 0 | 截图为本机演示数据；不含评测者或第三方隐私 |

若后续新增资料，重新执行 `node competition-site/tools/audit-submission.mjs` 即可复核；
构建脚本 `build.mjs` 会在复制后再次自检，发现敏感文件被复制就中止构建。

## 4. 托管平台限制核对（官方文档）

| 限制 | Cloudflare Pages Free | 本项目 |
| --- | --- | --- |
| 单文件大小 | 25 MiB | 最大 23,198,213 B ≈ **22.12 MiB** ✅ |
| 文件数量 | 20,000 / 站点 | 27 个（22 份资料 + 4 个站点文件 + 清单）✅ |
| 上传方式 | Dashboard **Direct Upload**（文件夹或 ZIP） | 使用 ZIP ✅ |
| 是否必须 Git | 否 | 不接 Git ✅ |
| 免费 HTTPS / 默认域名 | 有（`*.pages.dev`） | 可用 ✅ |
| 大文件/第二托管 | 不需要 | 不需要 ✅ |

官方来源：<https://developers.cloudflare.com/pages/platform/limits/>（页面标注更新于 2026-11-28）。

**结论：无需 R2、无需网盘、无需付费；26 MB 全量静态托管在免费额度内。**

## 5. 展示站点实现

| 新增文件 | 作用 |
| --- | --- |
| `competition-site/index.html` | 首页：作品定位、核心能力、真实截图、下载中心、完整资料浏览器、GLM-4-Flash 说明、边界声明 |
| `competition-site/assets/styles.css` | 设计系统（暖纸底/墨色/蓝色强调，桌面与手机自适应） |
| `competition-site/assets/app.js` | 文件树、搜索、预览弹层（Markdown 渲染、图片、PDF、视频）、返回顶部 |
| `competition-site/tools/audit-submission.mjs` | 只读审计，导出 `scanSubmission()` 供构建复用 |
| `competition-site/tools/test-site.mjs` | HTTP + Edge headless 真实测试（26 项） |
| `competition-site/build.mjs` | 生成 `dist/`：站点 + 公开资料 + `file-manifest.json`，并自检 |
| `competition-site/serve.mjs` | 本地预览服务器（拦截 `_headers`，不泄露平台配置） |
| `competition-site/DEPLOY_CLOUDFLARE_PAGES.md` | 逐步部署教程（Dashboard 拖拽，不需要 Git） |
| `competition-site/README.md` | 构建/测试/预览/安全边界说明 |
| `competition-site/dist/`、`dist.zip` | 可直接上传的产物（27 个文件，ZIP 25,816,006 B，SHA-256 `3e44ed778002d5ba37821366068f644758256a314bf5ad9f3a3cee9373913b2c`；已用 PowerShell 解压校验与 `dist/` 完全一致） |

设计要点：

- **单一真相**：页面不写死文件名，全部来自构建时扫描 `submission/` 生成的 `file-manifest.json`；
- **不做精选项**：22 个文件全部展示，保持原始目录层级与文件名；
- **格式分流**：Markdown 在线阅读、图片在线预览、PDF 内嵌预览（本期无 PDF）、ZIP/EXE 下载；
- **无外部资源**：不引 CDN、不引统计脚本、不引字体，断网也能打开；
- **GLM 说明诚实**：只给「自备 Key 在本机配置」的路径，明确不提供免 Key 云端代理，不产生费用。

## 6. 真实测试结果

命令：`node competition-site/tools/test-site.mjs`（结果 `tests/competition-site-test.json`）

| 层 | 覆盖 | 结果 |
| --- | --- | --- |
| HTTP | 首页、清单、22 个文件逐个下载且字节数一致、EXE MZ 头 + attachment、ZIP PK 头、404 | 8/8 PASS |
| 安全 | dist 内无 Key 形态字符串、无本机绝对路径、无 `.env`/凭据/日志 | 3/3 PASS |
| 浏览器（Edge headless 真实加载） | 标题、22 个文件行、6 个目录节点、5 张下载卡、安装包链接、搜索「计划书」命中 1、清空恢复 22、Markdown 预览渲染 6298 字、图片真实加载、关闭弹层、返回顶部、390px 无横向溢出、移动端卡片在视口内、控制台 0 错误、网络 0 失败 | 15/15 PASS |
| **合计** | | **26/26 PASS** |

截图：`tests/browser/shots/site-hero.png`、`site-desktop.png`、`site-mobile.png`。

## 7. 部署状态

| 项 | 状态 |
| --- | --- |
| 本地构建 | **PASS**（27 个文件，26,408,690 B 资料） |
| 本地真实测试 | **PASS**（26/26） |
| 上传部署 | **NOT TESTED / 待执行** —— 需要你的 Cloudflare 账号在 Dashboard 上传 `dist.zip` |
| 公开 HTTPS 链接 | **暂无**（未部署就不能声称有链接） |
| 外网访问与下载 | **NOT TESTED**（同上） |
| 自定义域名 | 未绑定（`*.pages.dev` 足以参赛） |

我没有账号授权，也没有代你注册/上传，因此这里不写「已部署」。按 `DEPLOY_CLOUDFLARE_PAGES.md` 操作后，
大约 3 分钟即可得到形如 `https://liu-kanshan-pet.pages.dev/` 的链接。

## 8. 风险与后续

| 风险 | 影响 | 处置 |
| --- | --- | --- |
| 安装包未签名 | 评委下载后被 SmartScreen 拦一次 | 页面已明确提示「未知发布者」；计划书与 README 也说明 |
| 免费域名被墙/限速 | 评委打开慢 | 可在 Cloudflare 绑自定义域名；静态体积小，国内一般可直连 |
| 直接双击 `index.html` | `file://` 下 `fetch` 清单被浏览器拦截，页面显示“清单读取失败” | 必须通过 HTTP(S) 访问；本地用 `node competition-site/serve.mjs` |
| 更换安装包后页面未更新 | 页面仍指向旧文件 | 重新 `build.mjs` 并上传新部署 |
| 演示视频尚未录制 | 页面只有录制脚本 | 按要求不代录；录好后放进 `submission/video/` 并重新构建即可 |

## 9. 未改变的东西（可复核）

- `submission/` 22 个文件的路径、字节数、SHA-256 与审计前一致（见第 2 节表格）；
- 0.40.0 与 0.41.x 的历史发布包未被覆盖或删除；
- 未执行任何 Git 写操作（无 add/commit/push/reset/clean/restore）；
- 未上传任何内容到第三方平台；
- 未修改安装包、扩展包、计划书或 `submission/README.md`。