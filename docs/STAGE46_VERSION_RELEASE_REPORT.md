# 阶段四十六：版本与发布说明

## 版本决策

| 项 | 0.40.0（上一版） | 0.41.0（本版） | 说明 |
| --- | --- | --- | --- |
| `softwareVersion` | 0.40.0 | **0.41.0** | 次版本号递增；本版是“竞赛交付与可选服务分层”，无破坏性数据变更 |
| `agentCoreVersion` | 0.40.0 | 0.41.0 | 新增 `/zhihu/assistant`、CORS TOFU、Token ACL |
| `extensionVersion` | 0.40.0 | 0.41.0 | 模型中心知乎直答卡片、首启与幂等修复 |
| `installerVersion` | 0.40.0 | 0.41.0 | `packaging/installer.iss` 默认值同步 |
| `dataSchemaVersion` | 1 | **1（不变）** | 未改动数据结构，旧数据可直接读取 |

不使用 1.0.0：产品仍在竞赛验证阶段，1.0.0 会误导“功能冻结”。

## 变更范围（相对 0.40.0）

**新增**
- 模型中心「知乎直答」卡片：配置 / 测试 / 启用 / 停用；`GET/POST /zhihu/assistant`、`POST /zhihu/assistant/test`。
- 本地扩展信任（TOFU）：首次可配对、之后只认已配对扩展；`ALLOWED_EXTENSION_IDS` 可显式收紧。
- Token 文件 ACL 收口（当前用户 + SYSTEM + Administrators，禁继承）。
- 源码包构建脚本 `scripts/build-source-package.js`（敏感扫描、占位符白名单）。
- 首启引导幂等与“深度研究”入口、知识库/工作台若干可视化修复。

**修复**
- 构建脚本从根目录取交付文档导致安装包构建失败（改用 `docs/`）。
- 构建暂存区未清理导致 `package.json` 乱码/损坏（必须先删 staging）。
- `agent-core/.data-p1b` 测试残留被复制进安装包（已清理并在构建时拒绝 `.data*`）。
- 报告引用在证据只挂 `supportingSourceIds` 时永远取不到摘录。

**未变**
- 主模型 GLM-4-Flash、辅模型知乎直答、兜底本地预设的优先级。
- Agent Core 监听 `127.0.0.1`，前端不持有 Key。
- 数据目录与 schema。

## 产物清单（本轮最终）

| 产物 | 路径 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| Windows 安装包 | `release/LiuKanshan-Setup-0.41.0-x64.exe` | 23,190,932 B | `b19b55c24a8ef243b418c198f0bdd1b61e9f597320438dbec0109ef9d47ce595` |
| Chrome/Edge 扩展 | `release/LiuKanshan-Extension-0.41.0.zip` | 2,348,773 B | `641d213a81f068e88cdab0fe602ce63dceef0df44eb3ae9aea7eef24a84fcabd` |
| 源码包 | `release/LiuKanshan-Source-0.41.0.zip` | 21,991,580 B | `7545dcc2552dd116d8c5dffd4b39c822720e982db5a803090cf1411ca4a372c4` |
| 校验清单 | `release/0.41.0/SHA256SUMS.txt` | — | 三行，与上表一致 |

0.39.0 / 0.40.0 产物**原地保留**未覆盖，回滚只需重新安装旧安装包或换用旧扩展 ZIP。

## 构建命令（可复现）

```powershell
# 1) 清理暂存区（必须，否则旧 staging 会污染产物）
Remove-Item -Recurse -Force packaging\build\staging, packaging\build\installer, packaging\build\extension -ErrorAction SilentlyContinue

# 2) 构建安装包 + 扩展
powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build-windows.ps1 -Version 0.41.0

# 3) 构建源码包
node scripts\build-source-package.js

# 4) 汇总校验
cd release\0.41.0 && sha256sum *.exe *.zip > SHA256SUMS.txt
```

## 发布状态

- 产物已生成并完成本机安装/升级/卸载与真实扩展加载验证（见 `STAGE46_INSTALLATION_TEST_REPORT.md`）。
- **未上传、未发布**：按任务书要求，发布与上传由用户自行决定。
- Chrome 未安装 → Chrome 兼容性 BLOCKED（见最终测试报告）。
