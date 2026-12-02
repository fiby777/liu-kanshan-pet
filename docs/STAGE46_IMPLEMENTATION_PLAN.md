# 阶段四十六：实施计划（Official Delivery Plan）

- 制定日期：2026-12-01
- 依据：`docs/STAGE46_OFFICIAL_REQUIREMENTS_AUDIT.md`、`docs/STAGE46_PROJECT_AUDIT.md`
- 原则：增量升级；复用 `packaging/build-windows.ps1` 与 `packaging/installer.iss`；不重写任何已通过模块；不执行 Git 写操作

---

## 1. 版本决策

| 项 | 决策 | 理由 |
| --- | --- | --- |
| 正式交付版本 | **0.41.0** | 0.40.0 之后新增：知乎直答可选辅助服务、CORS TOFU/白名单、Token ACL、配对自愈、研究来源与引用修复。属“向后兼容的功能增量”，按现有 `docs/VERSIONING.md` 的次版本号推进，不跳号到 1.0 |
| 旧版本 | 0.39.0 / 0.40.0 产物原地保留 | 用户要求不覆盖、保留回滚 |
| 产物位置 | `release/0.41.0/`（新目录）+ `release/` 根下同名文件（构建脚本原有行为） | 满足“新版本独立”，不移动旧文件 |
| 数据 schema | 保持 `dataSchemaVersion: 1` | 本轮无数据结构变更 |

## 2. 执行顺序与产出

| 步 | 动作 | 产出 | 判定 |
| --- | --- | --- | --- |
| 1 | 官方规则审计 | `docs/STAGE46_OFFICIAL_REQUIREMENTS_AUDIT.md` | 已完成 |
| 2 | 项目审计 | `docs/STAGE46_PROJECT_AUDIT.md` | 已完成 |
| 3 | 产品定位 / 创新点 / 证据矩阵 | 3 份文档 | 待写 |
| 4 | 版本与发布策略 | 4 个版本源文件 + 安装器默认值 | 本轮 |
| 5 | 修构建缺陷 B1–B4 | `packaging/build-windows.ps1`、`installer.iss` | 本轮 |
| 6 | 构建 Windows 安装包 | `LiuKanshan-Setup-0.41.0-x64.exe` | 本轮 |
| 7 | 构建扩展包 | `LiuKanshan-Extension-0.41.0.zip` | 本轮 |
| 8 | 构建源码包 | `LiuKanshan-Source-0.41.0.zip` + 敏感扫描 | 本轮 |
| 9 | 安装 / 升级 / 卸载验证 | 隔离用户数据目录 | 本轮 |
| 10 | 安全与隐私终检 | `STAGE46_SECURITY_FINAL_REPORT.md` | 本轮 |
| 11 | 截图 + 录制指南 + 视频脚本 | 截图、`STAGE46_VIDEO_RECORDING_GUIDE.md` | 本轮 |
| 12 | 最终回归 | 后端 + 浏览器 + 真实链路 | 本轮 |
| 13 | 交付清单与最终报告 | `STAGE46_DELIVERABLE_MANIFEST.md`、`STAGE46_FINAL_DELIVERY_REPORT.md` | 本轮 |

## 3. 安装/升级/卸载测试方案（不碰真实用户数据）

| 测试 | 方法 | 隔离手段 | 判定标准 |
| --- | --- | --- | --- |
| 干净安装 | `LiuKanshan-Setup-0.41.0-x64.exe /VERYSILENT /SUPPRESSMSGBOXES /LOG=...` | 安装到独立目录（`/DIR=` 覆盖到临时路径） | 退出码 0；`{app}` 内文件齐全；`/health` 200 |
| 升级 | 先用 0.40.0 安装到临时目录 → 在**隔离数据目录**写测试数据（模型配置、任务、KB）→ 覆盖安装 0.41.0 | `LKS_DATA_DIR` 指向临时目录；不触碰 `%LOCALAPPDATA%\LiuKanshan` | 退出码 0；数据文件哈希不变；`version.json` = 0.41.0 |
| 卸载 | `unins000.exe /VERYSILENT` | 同上 | 程序目录移除；数据目录保留 |
| Chrome | — | 环境无 Chrome | **BLOCKED**，不伪造 |

> 使用 Inno Setup 的 `/DIR=` 与 `/VERYSILENT`，避免污染真实 `%LOCALAPPDATA%\Programs\LiuKanshan`。

## 4. 源码包规则

- 包含：`agent-core/`（排除 `.data`、`node_modules`、`.env`、`nohup.out`、`*.log`）、`js/`、`css/`、`shared/`、`assets/`、`packaging/`、`scripts/`、`docs/`（含测试报告）、`manifest.json`、`background.js`、`README.md`、`version.json`、`package-lock.json`
- 排除：`.env*`、`.data*`、`credentials.json`、`api-token`、`*.log`、`node_modules`、`release/`、`dist/`、`.git`
- 扫描：正则检查 `sk-[A-Za-z0-9]{16,}`、`ZHIHU_ACCESS_SECRET=...`、`Bearer [A-Za-z0-9._-]{20,}`、`.lksbak`、私钥头、`api-token` 值
- 论：源码包**不代替**官方“代码仓库链接”（选交），是否开源由用户决定

## 5. 明确不做

- 不重写 Agent Core / 模型中心 / DAG / 知识库
- 不换主模型、不把知乎直答变必填
- 不覆盖 0.40.0 产物、不移动旧文件
- 不生成/剪辑竞赛视频
- 不执行任何 Git 写操作
- 不进入阶段四十七