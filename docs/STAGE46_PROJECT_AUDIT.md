# 阶段四十六：项目审计（Official Delivery Baseline）

- 审计日期：2026-12-01
- 审计方式：只读检查工作区实际文件（版本号、构建脚本、安装器配置、打包排除规则、目录结构、真实产物哈希）
- 原则：以实际文件为准；不重写已通过模块；不执行 Git 写操作

---

## 1. 版本一致性

| 位置 | 当前值 | 结论 |
| --- | --- | --- |
| `manifest.json` → `version` | 0.40.0 | 一致 |
| `agent-core/package.json` → `version` | 0.40.0 | 一致 |
| `version.json` → `softwareVersion / agentCoreVersion / extensionVersion / installerVersion` | 0.40.0 ×4，`dataSchemaVersion: 1` | 一致 |
| `packaging/installer.iss` → `#define AppVersion` | **"0.39.0"（过期默认值）** | 构建脚本用 `/DAppVersion` 覆盖，但手工直接调用 ISCC 会产出错误版本 → **需修正** |
| `README.md` 版本说明 | 0.40.0 | 一致（阶段四十六需追加） |

`packaging/build-windows.ps1:57-71` 强制校验 manifest / backend / `version.json` 四字段一致，不一致直接 `Fail`，这是正确防线，保留。

## 2. 构建系统（复用为主）

| 文件 | 作用 | 状态 |
| --- | --- | --- |
| `packaging/build-windows.ps1` | 主构建：扩展 → 后端源码 → 内置 Node 20.20.2 → 脚本/文档 → `npm ci --omit=dev` → 扩展 ZIP → ISCC 安装包 → SHA256SUMS | **可用，但存在 2 处缺陷（见 2.1）** |
| `packaging/installer.iss` | Inno Setup 6：`PrivilegesRequired=lowest`、`DefaultDirName={localappdata}\Programs\LiuKanshan`、桌面/快速启动快捷方式、启动器 | 可用；默认版本号过期 |
| `packaging/app/scripts/*` | `launcher.ps1`、`stop.ps1`、诊断等 | 可用 |
| `packaging/cache/node-v20.20.2-win-x64.zip` | 内置 Node 运行时（30.3 MB） | 存在 |
| `C:\Program Files (x86)\Inno Setup 6\ISCC.exe` | 安装器编译器 | **已安装可用** |
| `scripts/build-release.js` | 开发发布目录 `release/liu-kanshan-2.0-personal/` + ZIP + `SHA256.txt` | 可用；同样受根目录文档缺陷影响 |
| `scripts/zip-release.ps1` | Windows 压缩（规避文件占用） | 可用 |

### 2.1 已发现缺陷（必须在构建前修）

| # | 缺陷 | 证据 | 影响 | 最小修法 |
| --- | --- | --- | --- | --- |
| B1 | `build-windows.ps1:112-114` 从**仓库根目录**复制 `VERSIONING.md`、`DATA_MIGRATION.md`、`UPGRADE_GUIDE.md`、`ROLLBACK_GUIDE.md`，但这 4 个文件实际在 `docs/` 下 | `ls VERSIONING.md` → No such file；`ls docs/VERSIONING.md` → 存在 | **安装包构建会直接失败**（`Copy-Item` + `$ErrorActionPreference=Stop`）；说明 0.40 安装包是在文件被移动前构建的 | 改为 `docs/` 优先、根目录兜底 |
| B2 | `build-windows.ps1:112-114` 同段逻辑，若文件缺失无兜底 | 同上 | 同上 | 同上 |
| B3 | `installer.iss:2` 默认 `AppVersion "0.39.0"` | 文件首两行 | 手工编译会产出 0.39 版本号 | 改为与 `version.json` 一致的新版本默认值 |
| B4 | 后端暂存目录会带入 `agent-core/nohup.out`（284 B 运行日志） | `ls -la agent-core/nohup.out` | 泄漏本机运行路径/日志片段到安装包 | `$backendExclude` 增加 `nohup.out`、`*.log` |

> 结论：**不是“重写构建系统”，而是修 4 处硬编码路径/默认值**。

## 3. 打包排除与安全（现有防线）

| 防线 | 位置 | 结论 |
| --- | --- | --- |
| `.env` 不进包 | `build-windows.ps1:37` 的 `Assert-NoForbidden` 显式拒绝 `.env`、`credentials.json`、`api-token`、任何 `\.data\` 路径 | 有效 |
| `node_modules` 不复制源码目录 | 同上 `$backendExclude` | 有效（随后 `npm ci --omit=dev` 重新安装生产依赖） |
| `test/`、`.git` 不打包 | 同上 | 有效 |
| 扩展 ZIP 仅含运行文件 | `manifest.json`、`background.js`、`COPYRIGHT.md`、`README.md`、`css/`、`js/`、`shared/`、`assets/character/` | 合理；`manifest.json` 无 `popup`，`popup/` 目录（空）未打包也正确 |
| 用户数据目录 | 程序 `%LOCALAPPDATA%\Programs\LiuKanshan`，数据 `%LOCALAPPDATA%\LiuKanshan\.data`，卸载默认保留数据 | 与交付要求一致 |
| 扩展权限最小化 | `permissions: storage, activeTab, scripting`；`host_permissions: http://127.0.0.1:3210/*`；content script 仅 `www.zhihu.com`、`zhuanlan.zhihu.com`（33 个 JS） | 合理 |
| 本地服务绑定 | `agent-core/config.js` `HOST=127.0.0.1` | 有效 |
| CORS / Token | `security/local-auth.js` TOFU + `ALLOWED_EXTENSION_IDS` 白名单；`security/windows-acl.js` Token ACL | 阶段四十五已验证 |

## 4. 可直接复用 / 需修改 / 不改

### 4.1 可直接复用（禁止重写）

| 模块 | 路径 | 证据 |
| --- | --- | --- |
| Agent Core 服务与路由 | `agent-core/server.js` | 1367 pass 单测 |
| 模型管理中心 | `agent-core/model-center.js`、`js/model-center.js`、`css/model-center.css` | `test-model-center` 7/7；`stage23` 8/8；0.40 后新增知乎可选卡片 |
| 知乎直答可选服务 | `agent-core/zhihu/assistant.js` | `test-zhihu-assistant` 7/7；`stage46-zhihu-assistant` 5/5 |
| 首启配置引导 | `js/first-run.js`、`css/first-run.css` | `stage44` 11/11；真实首启 5/5 |
| Agent Runtime / DAG | `agent-core/agent/*` | `test-agent-runtime` 14/14、`test-agent-dag` 9/9、`test-agent-lifecycle` 4/4 |
| 研究工作台与执行器 | `agent-core/research/*`、`js/knowledge-workspace.js` | `test-research-executor` 等；`stage37` 8/8 |
| 证据/引用体系 | `agent-core/research/evidence-verify.js`、`report-references.js` | `test-evidence-verify`、`test-citation-verification` |
| 知识库 | `agent-core/kb/*` | 182 用例 + `stage35` 8/8 |
| 长期记忆 | `js/memory.js`、`agent-core/memory*.js` | 单测 + 阶段十三验收 |
| 安全模块 | `agent-core/security/*` | `test-security` 4/4、`test-cors-extension-trust` 7/7、`test-token-acl` 2+1skip |

### 4.2 必须修改（最小范围）

| # | 文件 | 修改 | 理由 |
| --- | --- | --- | --- |
| M1 | `manifest.json` / `agent-core/package.json` / `version.json` | 0.40.0 → 0.41.0（四处一致） | 正式交付版本 |
| M2 | `packaging/installer.iss` | 默认 `AppVersion` 改为 0.41.0 | B3 |
| M3 | `packaging/build-windows.ps1` | 4 份文档从 `docs/` 读取；排除 `nohup.out`/`*.log` | B1/B2/B4 |
| M4 | `README.md` | 追加阶段四十六交付说明与版本 | 交付说明 |
| M5 | `docs/STAGE46_*.md` | 13 份交付文档 | 用户硬性要求 |
| M6 | 新增 `scripts/build-delivery-package.js`（或等价） | 生成源码交付包 + 敏感信息扫描 | 用户要求独立源码包 |
| M7 | `release/0.41.0/` | 新版本产物独立目录（不移动旧文件） | 用户要求新版本独立输出 |

### 4.3 明确不改

模型路由（GLM 主 / 知乎可选 / 本地预设）、DAG 语义、知识库 schema、记忆存储结构、UI 设计系统、`agent-core/.data` 真实用户数据、`agent-core/.env`、0.39/0.40 全部产物。

## 5. 当前风险清单

| 风险 | 等级 | 现状 | 处置 |
| --- | --- | --- | --- |
| 构建脚本引用不存在的根目录文档 | **P0（阻断构建）** | 已确认 | 本轮修复 |
| Chrome 未安装 | P1 | 环境实测无 Chrome | 交付记录 BLOCKED，不做虚假 PASS |
| 安装/升级/卸载闭环未测 | P1 | 阶段四十五 NOT TESTED | 本轮做隔离安装测试（不改真实用户数据） |
| 知乎来源全文受限 | P1 | SUMMARY_ONLY/PARTIAL_TEXT 为主 | 交付材料如实披露，不宣称全文 |
| 研究质量为 partial（24/100） | P1 | 真实任务证据 | 演示脚本按真实状态展示，不美化 |
| `dist/` 旧构建残留 | P2 | `dist/extension` 存在 | 不参与打包；本轮不删除 |
| `agent-core/nohup.out` 混入包 | P2 | 284 B | 构建排除 |
| 工作区未提交改动较多 | P2 | 用户明确保留 | 不执行 Git 写操作 |
| 技术指南（飞书）未读 | P1 | 匿名 302 登录页 | 标 NOT VERIFIED，需用户确认 |

## 6. 正式交付最小修改范围（结论）

1. **版本**：仅改 3 个版本源文件 + 1 个默认值（M1/M2）。
2. **构建**：仅修 4 处路径/排除（M3）——不重构。
3. **源码包**：新增 1 个脚本（M6）。
4. **文档**：13 份阶段四十六文档 + README 追加（M4/M5）。
5. **产物**：写入 `release/0.41.0/`，0.39/0.40 保持原样（M7）。

除此之外不改任何已通过模块的代码。