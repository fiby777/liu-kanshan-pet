# 部署到 Cloudflare Pages（Direct Upload，不需要 Git）

本教程只做一件事：把 `competition-site/dist/`（或 `competition-site/dist.zip`）上传到 Cloudflare Pages，
拿到一个公开 HTTPS 链接。**不需要 GitHub，不需要连仓库，不需要命令行登录。**

> 现状：截至本文件写入时，站点已在本地构建并通过 26 项真实测试，但**尚未上传部署**。
> 上传需要你的 Cloudflare 账号，部署完成后再把链接填进参赛表单。

## 一、为什么是 Cloudflare Pages

| 对比项 | Cloudflare Pages（Free） | Netlify Drop |
| --- | --- | --- |
| 上传方式 | Dashboard 直接上传文件夹 / ZIP | 拖拽文件夹到网页 |
| 是否需要 Git | 不需要 | 不需要 |
| 单文件上限 | **25 MiB** | 以官网为准（本次未实测） |
| 文件数上限 | **20,000 / 站点** | 以官网为准（本次未实测） |
| 免费 HTTPS + 默认域名 | 有（`*.pages.dev`） | 有（`*.netlify.app`） |
| 本项目占用 | 27 个文件、最大单文件 **22.12 MiB**（安装包） | 同左 |

本项目所有文件都在 25 MiB 以内，**不需要第二家文件托管、不需要付费**。
官方限额来源：<https://developers.cloudflare.com/pages/platform/limits/>。

## 二、上传前自检（本地，1 分钟）

```bash
node competition-site/build.mjs --zip
node competition-site/tools/test-site.mjs
```

期望：

- 构建打印 `files: 22`、`bytes: 26408690`，并生成 `competition-site/dist.zip`；
- 测试打印 `PASS=26 FAIL=0`。

确认 `competition-site/dist/` 里**没有** `.env`、`credentials.json`、`api-token`、日志文件。

## 三、Dashboard 上传步骤

1. 打开 <https://dash.cloudflare.com/> 并登录（没有账号先注册，免费）。
2. 左侧选择 **Workers & Pages** → 右上角 **Create** → 选 **Pages** 标签页。
3. 选择 **Upload assets**（Direct Upload），不要选 “Connect to Git”。
4. 项目名填一个唯一名字，例如 `liu-kanshan-pet`，点 **Create project**。
5. 上传方式二选一：
   - 把 `competition-site/dist` 整个文件夹拖进上传区域；
   - 或点 “select a file” 选择 `competition-site/dist.zip`（更稳，避免拖动漏文件）。
6. 等待上传完成（约 26 MB，视网速 1–3 分钟），点 **Deploy site**。
7. 部署成功后页面顶部会给出正式地址，形如：

   ```
   https://liu-kanshan-pet.pages.dev/
   ```

8. 打开该地址做一次人工验收（见下一节），把链接填进参赛表单。

> 如果 48 小时内新建项目被临时限制，是 Cloudflare 对新账号的防滥用策略，等待窗口过去即可，不影响已部署站点。

## 四、上线后验收清单（逐项点一遍）

| 检查 | 期望 |
| --- | --- |
| 首页 | 标题、赛道信息、22 个文件的统计正常显示 |
| 下载 Windows 安装包 | 能下载，文件名 `LiuKanshan-Setup-0.42.0-x64.exe`，约 22 MB |
| 下载扩展包 | 能下载 `LiuKanshan-Extension-0.42.0.zip`，约 2.2 MB |
| 全部资料 | 目录树有 `demo/ documents/ reports/ screenshots/ video/`，展开后 22 个文件 |
| 搜索 | 输入「计划书」只剩 1 个文件；清空后恢复 22 个 |
| Markdown 预览 | 点 `PRODUCT_PLAN.md` 能在线阅读，有目录层级 |
| 图片预览 | 点任意 `.png` 能放大查看 |
| 下载后校验 | 见下方 SHA-256 |
| 手机访问 | 用手机打开同一链接，无横向滚动，下载按钮可点 |
| 控制台 | 浏览器控制台无报错 |

下载文件校验（与仓库 `release/SHA256SUMS.txt` 一致）：

```
5520b16d9a9b34ea82870da9ed8761ae9177089022e8752b30b8510625467cdd  LiuKanshan-Setup-0.42.0-x64.exe
634caf679ae7641978f4a1f59c99cf32db58a9ddddb62ea4310d95048e222443  LiuKanshan-Extension-0.42.0.zip
```

Windows 上校验：`certutil -hashfile <文件> SHA256`。

## 五、更新站点（改了资料之后）

1. 本地重新 `node competition-site/build.mjs --zip`；
2. Dashboard → 你的 Pages 项目 → **Create new deployment** → 上传新的 `dist.zip`；
3. 部署完成后旧版本仍可回滚（Deployments 列表里选择历史版本 → Rollback）。

不需要删除项目，也不需要改域名。

## 六、可选：绑定自定义域名

若你已有域名并托管在 Cloudflare：项目 → **Custom domains** → **Set up a domain** → 按提示加 CNAME。
免费计划支持 HTTPS；不绑定域名也能用 `*.pages.dev` 直接参赛。

## 七、如果不上 Cloudflare

备选是 Netlify Drop：打开 <https://app.netlify.com/drop>，把 `competition-site/dist` 文件夹拖进去即可得到临时站点。
但免费站点的保留策略与限额以官网为准，本仓库没有实测过，**若采用请在提交前自行核对**。

## 八、我不会替你做的事

- 不代你注册账号、不代你勾选条款、不代你上传（需要你的账号授权）；
- 不把站点部署到任何第三方免费图床/网盘再套 iframe（会带来广告、限速与失效风险）；
- 不承诺“已部署”——本文件只是操作步骤，实际状态以上传后的链接为准。