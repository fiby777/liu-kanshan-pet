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

---

## 0.41.1 补丁版（2026-12-02）

| 项 | 0.41.0 | 0.41.1 |
| --- | --- | --- |
| `softwareVersion` | 0.41.0 | **0.41.1** |
| `agentCoreVersion` | 0.41.0 | 0.41.1 |
| `extensionVersion` | 0.41.0 | 0.41.1 |
| `installerVersion` | 0.41.0 | 0.41.1 |
| `dataSchemaVersion` | 1 | 1（不变） |

补丁内容（全部为缺陷修复与交互优化，无破坏性变更）：
1. **性能回归修复**：鉴权中间件不再每个请求执行 PowerShell ACL 校验；研究任务列表改为并发读取。
   鉴权接口从 2.2 s 级降到毫秒级（详见 `docs/STAGE46_PERFORMANCE_REGRESSION_FIX.md`）。
2. **聊天预算**：GLM 聊天请求与队列等待 12 s → 20 s；调用方显式超时仍然优先。
3. **僵尸研究任务**：服务启动把残留非终态任务标为 `interrupted`，前端提供“继续研究”，不再无限轮询。
4. **报告列表行内删除**：每条报告行直接删除，不必进入详情（详见 `docs/STAGE46_REPORT_LIST_DELETE.md`）。

产物（`release/0.41.1/`）：

| 产物 | 文件 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| Windows 安装包 | `LiuKanshan-Setup-0.41.1-x64.exe` | 23,194,807 B | `317b0d6352e91d426dc4a1a2bed54155e740eb1e109039eee7a54e2d98061335` |
| 扩展包 | `LiuKanshan-Extension-0.41.1.zip` | 2,350,356 B | `832b323f677bd7c7085c3cbf9d9e1a37e0baf1a509b8bb6adba9a8197130f89c` |
| 源码包 | `LiuKanshan-Source-0.41.1.zip` | 23,247,865 B | `862e7f28c985ac836b6317ff6413b399e55f4cb96aa8483d52e0a82477730c93` |

0.41.0 与更早产物保持不变，可回滚。

---

## 0.41.2 补丁版（2026-12-02）

| 项 | 0.41.1 | 0.41.2 |
| --- | --- | --- |
| `softwareVersion` | 0.41.1 | **0.41.2** |
| `agentCoreVersion` | 0.41.1 | 0.41.2 |
| `extensionVersion` | 0.41.1 | 0.41.2 |
| `installerVersion` | 0.41.1 | 0.41.2 |
| `dataSchemaVersion` | 1 | 1（不变） |

补丁内容（仅交互修复，无破坏性变更、无数据迁移）：
1. **工作台“查看研究报告”直达正文**：报告详情在长列表下方，跳转后自动滚动到正文并高亮该行，
   不再需要手动往下滚（详见 `docs/STAGE46_REPORT_LIST_DELETE.md` 第 5 节）。

产物（`release/0.41.2/`）：

| 产物 | 文件 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| Windows 安装包 | `LiuKanshan-Setup-0.41.2-x64.exe` | 23,195,932 B | `604af61804b9bc99342862f58af26f0b4c38b5c7a46dcade50bda98e6a080e1a` |
| 扩展包 | `LiuKanshan-Extension-0.41.2.zip` | 2,350,589 B | `ee41f2b4a1d425e55191899bd5ef3758de32bef9b10faaefed924f4381ea8c4c` |
| 源码包 | `LiuKanshan-Source-0.41.2.zip` | 23,394,654 B | `4df02c5e9ad797321be05a00e0edc2af822fe4b3f5c9da4639f2baa39b000fdd` |

0.41.1 及更早产物保持不变，可回滚。

---

## 0.41.3 补丁版（2026-12-02）

| 项 | 0.41.2 | 0.41.3 |
| --- | --- | --- |
| `softwareVersion` | 0.41.2 | **0.41.3** |
| `agentCoreVersion` | 0.41.2 | 0.41.3 |
| `extensionVersion` | 0.41.2 | 0.41.3 |
| `installerVersion` | 0.41.2 | 0.41.3 |
| `dataSchemaVersion` | 1 | 1（不变） |

补丁内容（交互统一，无破坏性变更、无数据迁移）：
1. **三个报告入口统一**：工作台按钮、报告列表行、最近研究行都由 `openTask()` 处理，
   有报告就直达正文并高亮；没有报告的任务回到工作台执行记录（可继续/取消）。
2. **去掉空报告闪烁**：改为先拉完整任务再渲染详情。

产物（`release/0.41.3/`）：

| 产物 | 文件 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| Windows 安装包 | `LiuKanshan-Setup-0.41.3-x64.exe` | 23,197,394 B | `2f92c5765a83babc63bb9234cdde4d32eb403c7c3deb65188c068d8c39894e2d` |
| 扩展包 | `LiuKanshan-Extension-0.41.3.zip` | 2,350,959 B | `2a5da4e10a0a1c4815f357c8fb3603b46368add9ac266070f5f15b24cb4cdfc8` |
| 源码包 | `LiuKanshan-Source-0.41.3.zip` | 23,699,583 B | `b2a18c3aaf619aa816c5c4470391d240a1ccd01853b4a8bf94ca025d8848c8ec` |

0.41.2 及更早产物保持不变，可回滚。

---

## 0.41.4 补丁版（2026-12-02）

| 项 | 0.41.3 | 0.41.4 |
| --- | --- | --- |
| `softwareVersion` | 0.41.3 | **0.41.4** |
| `agentCoreVersion` | 0.41.3 | 0.41.4 |
| `extensionVersion` | 0.41.3 | 0.41.4 |
| `installerVersion` | 0.41.3 | 0.41.4 |
| `dataSchemaVersion` | 1 | 1（不变） |

补丁内容（真机 bug 修复，无数据结构变更、无迁移）：
1. 报告跳转序号比较修正（`undefined` → 统一按数字比较）。
2. 先等报告列表加载完再定位正文，避免列表重建把滚动位置夹回顶部。
3. 即时滚动 + 偏差重试（最多 10 次），覆盖渲染竞态。
4. 「查看研究报告」按钮补 `id`，配套真实环境回归用例。

产物（`release/0.41.4/`）：

| 产物 | 文件 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| Windows 安装包 | `LiuKanshan-Setup-0.41.4-x64.exe` | 23,195,155 B | `3e6c2dff08d260232708c839d722a3d90ed9682f7f97f4708d3fb68619bdc01c` |
| 扩展包 | `LiuKanshan-Extension-0.41.4.zip` | 2,351,395 B | `b234dd33e8a7799beda2c21125c27afdce033aa7ef688356a4c3a5c2a27d3745` |
| 源码包 | `LiuKanshan-Source-0.41.4.zip` | 24,361,349 B | `e2d1fbe022bbbf0c8ccb2bc91909b2e3df121bb45842bc882531a0d184219b65` |

0.41.3 及更早产物保持不变，可回滚。
