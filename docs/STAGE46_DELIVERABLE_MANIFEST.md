# 阶段四十六：交付清单

## 1. 竞赛必交项

| 官方要求 | 本项目交付物 | 位置 | 状态 |
| --- | --- | --- | --- |
| 可运行体验（桌面端需可下载安装包 + 运行说明 + 确保评委可完成安装与全流程） | Windows 安装包 + 运行说明 | `release/LiuKanshan-Setup-0.41.0-x64.exe`、`README_INSTALL.md`（安装包内）、本仓库 `docs/INSTALL.md` | PASS（本机已验证；评委机器未验证） |
| 产品说明计划书 | 面向评委的申报文档 | **`STAGE46_PRODUCT_PROPOSAL.md`**（主文档），辅以 `STAGE46_PRODUCT_POSITIONING.md`、`STAGE46_INNOVATION_POINTS.md`、`STAGE46_FEATURE_EVIDENCE_MATRIX.md`、`docs/AI_ARCHITECTURE.md` | PASS（文档，可导出 PDF/Word） |
| 可运行体验（浏览器扩展） | MV3 扩展 ZIP | `release/LiuKanshan-Extension-0.41.0.zip` | PASS（Edge 已验，Chrome BLOCKED） |
| 选交：代码仓库 | 源码包 | `release/LiuKanshan-Source-0.41.0.zip`（1223 条目，无密钥/无数据） | PASS |
| 选交：演示视频 | 录制指南 + 分镜脚本 | `STAGE46_VIDEO_RECORDING_GUIDE.md`、`docs/DEMO_SCRIPT.md` | 待用户录制 |

## 2. 目录结构（交付包内）

安装包（`%LOCALAPPDATA%\Programs\LiuKanshan`）：

```
app/                    后端 + 扩展 + 内置 Node 20
  runtime/node.exe      内置 Node（无需用户安装 Node）
  agent-core/           Agent Core 源码与依赖
  extension/            MV3 扩展
  scripts/              启动/停止/诊断脚本
README_INSTALL.md / README_DATA.txt
version.json            四个版本字段
unins000.exe            卸载入口
```

数据目录（`%LOCALAPPDATA%\LiuKanshan`，安装包**不包含**）：模型配置、DPAPI 凭证、对话、任务、知识库、研究报告、备份。

## 3. 证据文件（评测可复核）

| 证据 | 路径 |
| --- | --- |
| 后端全量测试 | `tests/backend-stage46.log`（1375 用例，1374 通过 / 1 跳过 / 0 失败） |
| 浏览器 Mock 回归 | `tests/browser/stage46-regression.log`（stage44/37/35/38/stage45-demo/functional/edge-cases） |
| 安装包扩展真实加载 | `tests/browser/result-stage46-installed-extension.json`（5/5） |
| 真实工作台 | `tests/browser/result-stage37-real.json` |
| 真实首启 | `tests/browser/results-stage45p1-firstrun.json`（5/5） |
| 真实演示 | `tests/browser/result-stage45p1-real-demo.json` |
| 生命周期刷新 | `tests/browser/stage46-regression.log` 中 stage38-lifecycle |
| 数据完整性 | `tests/stage45p1-data-integrity-diff.json`、`tests/stage46-data-baseline.json` |
| 截图 | `tests/browser/shots/46-*.png` |

## 4. 不随包发布的内容

- `.env`、`credentials.json`、`api-token`、`.data`、`node_modules`（源码包除外）、测试日志、个人截图。
- 已在构建脚本中以 `Assert-NoForbidden` 与源码包 forbidden 扫描双重拦截，扫描结果 0 命中。

## 5. 回滚方式

1. 卸载 0.41.0（保留数据）。
2. 安装 `release/LiuKanshan-Setup-0.40.0-x64.exe`（0.40 产物未被覆盖）。
3. 扩展侧：加载 `release/LiuKanshan-Extension-0.40.0.zip` 解压目录。
4. 数据 schema 未变（v1），无需迁移。
