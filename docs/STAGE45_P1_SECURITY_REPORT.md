# 阶段四十五 P1：安全收口报告（CORS 扩展信任 + Windows Token ACL）

- 日期：2026-12-01
- 范围：仅处理阶段四十五安全审计遗留的两个 P1（CORS 扩展 ID 限制、Token 文件 ACL），不改认证模型、不引入新依赖。
- 结论：**PASS**（真实服务 + 真实 Windows ACL 验证；未做 Chrome 实机复测，见后文）。

## 1. CORS 扩展 ID 限制（PASS）

### 实现
- 新增 TOFU（首次配对即信任）机制：`agent-core/security/local-auth.js`
  - 信任文件：`<dataDir>/extension-origins.json`，最多 10 个 ID，原子写。
  - `extensionOriginDecision(origin)` 返回三态：
    - `allow`：Origin 的扩展 ID 在信任列表内；
    - `bootstrap`：信任列表为空（全新安装），或该 ID 尚未配对；只允许 `POST /security/pair`；
    - `deny`：已配置 `ALLOWED_EXTENSION_IDS` 且不在白名单。
  - 配置 `ALLOWED_EXTENSION_IDS`（逗号分隔）时进入严格模式：只允许白名单，其他扩展即使首次也拒绝配对。
  - `pair()` 在非严格模式下把配对成功的扩展 ID 写入信任文件。
- `agent-core/server.js` CORS 中间件：
  - 显式 Origin 白名单（`allowedOrigins`）优先；`Access-Control-Allow-Origin` 精确回显，**永不输出 `*`**。
  - 扩展 Origin 必须 `allow`；`bootstrap` 仅放行 `POST /security/pair`；其余 403 `{code:"ORIGIN_NOT_ALLOWED"}`。
  - 无 Origin 的本机进程请求（curl/测试/健康检查）不受 CORS 拦截，但仍需 `X-LKS-Token`。
  - OPTIONS 预检：允许的 Origin → 204 + 精确回显 + `Allow-Headers: Content-Type, X-LKS-Token`；未知 Origin → 403。
- CORS 仍只负责浏览器同源策略，不是身份认证：所有业务请求继续要求本地 Token。

### 真实服务验证（127.0.0.1:3210）
| 场景 | 结果 |
| --- | --- |
| 无 Origin + Token | 200 |
| 无 Origin、无 Token | 401 `AUTH_REQUIRED` |
| 未知扩展 Origin + Token | 403 |
| `POST /security/pair`（扩展 A） | 200，A 进入信任列表 |
| A 再请求业务接口 | 200 |
| 扩展 B（未配对）+ Token | 403 |
| B 调用配对接口 | 200（重装/换浏览器可重新配对） |
| B 配对后业务接口 | 200 |
| `https://evil.example` + Token | 403 |
| OPTIONS 未授权扩展 | 403 |
| OPTIONS 受信扩展 | 204，`Access-Control-Allow-Origin: chrome-extension://aaaa…aaaa` |

### 自动化测试
- 新增 `agent-core/test/test-cors-extension-trust.js`（7 例，全部 PASS）：
  1. 首次只允许配对，配对后信任；
  2. 其他扩展业务接口 403、可走配对接口；
  3. 普通网页 Origin 403 且响应头无 `*`；
  4. OPTIONS 204/精确回显、陌生 Origin 403；
  5. 无 Origin 请求不被 CORS 拦、仍需 Token；
  6. 重启后信任持久；
  7. 白名单模式只允许指定 ID。
- 回归：`test-security` 4/4、`test-server` 56/56。

## 2. Windows Token 文件 ACL（PASS）

### 实现
- 新增 `agent-core/security/windows-acl.js`：
  - `currentUserSid()`：调用系统 PowerShell（`powershell.exe -NoProfile -ExecutionPolicy Bypass`）取当前用户 SID。**不用** MSYS 的 `whoami`：Git Bash 的 GNU whoami 不支持 `/user`，且中文用户名在 icacls 输出中受代码页影响，按名字比对会误判。
  - `restrictFileToCurrentUser(file)`：`icacls <file> /inheritance:r /grant:r *<用户SID>:F /grant:r *S-1-5-18:F /grant:r *S-1-5-32-544:F`；失败抛 `ACL_RESTRICT_FAILED`。
  - `verifyAcl(file)`：只用 SID 判定；要求当前用户 SID 与 `S-1-5-18`（SYSTEM）存在、无继承条目、`Users(S-1-5-32-545)`/`Everyone(S-1-1-0)`/`Authenticated Users(S-1-5-11)` 无写权限。
- `createLocalAuth()`：Token 一创建就收紧 ACL；启动时读到的旧 Token 也会校验并在不合规时收紧（自愈），失败则抛错，不静默降级为宽松权限。

### 真实文件验证（`agent-core/.data/api-token`）
修复前（继承自目录，含异常 SID `S-1-4-2988687-421440308`）：

```
S-1-5-18 FullControl (I)
S-1-5-21-...-1002 FullControl (I)
S-1-5-32-15 FullControl (I)
S-1-4-2988687-421440308 FullControl (I)
```

修复后（服务重启自动收紧）：

```
S-1-5-18                FullControl  -
S-1-5-32-544            FullControl  -
S-1-5-21-...-1002       FullControl  -
```

`verifyAcl` 返回 `ok=true`、`problems=[]`；Token 内容未写入任何日志。

### 自动化测试
- `agent-core/test/test-token-acl.js`：Win 下 2 例 PASS（创建即收口、未收紧文件能被识别并修复），非 Windows 1 例按平台 skip。
- 已把 `test-token-acl.js`、`test-cors-extension-trust.js` 加入 `agent-core/package.json` 的 `node --test` 列表。

## 3. 未完成 / 限制
- Chrome 未安装：CORS 行为在 Edge 扩展与 curl 上验证，Chrome 实机 **NOT TESTED**。
- 未测：安装包首次安装后的 ACL 继承（安装目录 ACL 由 Inno Setup 创建，当前安装包未重装验证）→ **NOT TESTED**。
- CORS 仍默认允许“已配对扩展”，若用户希望“只允许某一 ID”，需要手动设置 `ALLOWED_EXTENSION_IDS`；启动日志已有提示。
