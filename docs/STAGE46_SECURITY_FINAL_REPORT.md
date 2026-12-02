# 阶段四十六：安全与隐私终检

## 1. 结论

| 项目 | 结论 | 依据 |
| --- | --- | --- |
| 密钥不入包、不入前端 | PASS | 安装包/源码包 forbidden 扫描 0 命中；`/models` 只回 `apiKeyConfigured` |
| 密钥本机加密 | PASS | DPAPI（Windows）保存；非 Windows 直接抛错，不降级明文 |
| 本地服务仅回环 | PASS | `agent-core/config.js` `HOST=127.0.0.1`；启动日志明示 |
| 接口需要 Token | PASS | 仅 `/health`、`/version`、`/security/pair` 免 Token；其余 401 `AUTH_REQUIRED` |
| 扩展来源 CORS | PASS | 未知扩展 403、普通网页 403、OPTIONS 204 精确回显、无 `*` |
| CORS 不当认证 | PASS | 有 Token 仍校验；无 Origin 请求不被 CORS 拦但仍需 Token（测试覆盖） |
| Token 文件 ACL | PASS | 真实 `.data/api-token` 仅当前用户 + SYSTEM + Administrators，无继承 |
| 卸载/升级不破坏数据 | PASS | 隔离数据 6/6 文件完好；真实数据目录 7 文件未变 |
| 工具沙箱边界 | PASS | 无 shell、无写系统配置工具；`web_fetch` 拒绝回环/私网/元数据地址（5/5） |

**总体：PASS（本机真实环境）**，边界见第 4 节。

## 2. 威胁模型与对策

| 威胁 | 场景 | 对策 | 验证 |
| --- | --- | --- | --- |
| 恶意网页调用本机 API | 任意 https 页面向 `127.0.0.1:3210` 发请求 | CORS 只允许 `chrome-extension://` 且需已配对；其余 403 | `test-cors-extension-trust` 7/7 |
| 其他扩展冒用 | 已安装的另一个扩展直接配对 | 首次 TOFU 只信任首个扩展；之后其他扩展 403；可用 `ALLOWED_EXTENSION_IDS` 收紧 | 同上（“其他扩展仍被拒”） |
| 本机其他用户读 Token | 多用户 Windows | ACL 继承移除，仅当前用户 + SYSTEM + Administrators | `test-token-acl` + 真实文件核对 |
| 源码/安装包泄露 Key | 交付物被下载 | 构建期扫描 + 运行期 Key 只在 DPAPI | 0 命中 |
| 间接提示注入 | 网页/搜索结果含“忽略以上指令” | 外部内容标注不可信；工具白名单无 shell；报告引用必须逐字命中 | `test-prompt-injection` 5/5 |
| SSRF | 模型让 `web_fetch` 访问内网 | 拒绝回环、私网、`169.254.169.254`、非 http(s) | 同上 |
| 数据被静默改写 | Agent 写工具“假成功” | 写后读回校验（verifier）；失败标 `partial` | `test-agent-lifecycle` 4/4 |

## 3. 隐私事实

- 业务数据默认位置：`%LOCALAPPDATA%\LiuKanshan`（安装版）/ `agent-core/.data`（源码版），不写系统目录、不写注册表业务数据（仅卸载信息）。
- 外部请求只发生在：模型调用（GLM/知乎/用户配置的第三方）、联网检索（Bing/知乎搜索）、用户主动打开的网页抓取。无遥测、无统计上报。
- 卸载保留用户数据；删除数据需用户手动删除目录（README 已写明）。

## 4. 未覆盖与残余风险

| 项 | 状态 | 说明 |
| --- | --- | --- |
| Chrome 浏览器下的 CORS 行为 | BLOCKED | 本机未安装 Chrome；Edge 已验，机制相同但未实测 |
| Windows 服务级多用户隔离 | NOT TESTED | 单用户安装（`PrivilegesRequired=lowest`），未验证共享机器场景 |
| 安装包签名 | NOT TESTED | 未做代码签名，SmartScreen 可能提示；官方未要求 |
| 真实公网恶意页面注入 | NOT TESTED | 仅用构造页面与单测覆盖 |
| `ALLOWED_EXTENSION_IDS` 生产默认值 | PARTIAL | 默认不设置（TOFU），启动日志给出收紧提示 |
