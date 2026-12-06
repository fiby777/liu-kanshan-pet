# competition-site · 参赛作品展示站

一个**纯静态**的展示入口，用来把 `submission/` 里的全部公开资料放进同一个页面：
作品介绍、核心能力、真实截图、下载中心、完整文件浏览器、GLM-4-Flash 体验说明与边界声明。

- 不使用 GitHub / GitHub Pages / GitHub Releases；部署走 Cloudflare Pages 的 **Direct Upload**（Dashboard 拖拽上传）。
- 不修改 `submission/` 里的任何文件：目录结构、文件名、安装包、扩展包与计划书都保持原样。
- 原生 HTML / CSS / JavaScript，无 React / Vue / Electron，无远程 CDN，无 npm 依赖。

## 目录

```
competition-site/
├─ index.html                 页面骨架（文案、锚点导航、预览弹层）
├─ assets/
│  ├─ styles.css              设计系统（暖纸底 + 墨色 + 蓝色强调，沿用扩展视觉）
│  └─ app.js                  文件树、搜索、预览、返回顶部（原生 JS）
├─ tools/
│  ├─ audit-submission.mjs    只读审计 submission/（导出 scanSubmission，CLI 可直接跑）
│  ├─ submission-audit.json   最近一次审计结果
│  └─ test-site.mjs           HTTP + Edge headless 真实测试
├─ build.mjs                  构建 dist/（站点文件 + 公开资料 + file-manifest.json）
├─ serve.mjs                  本地预览服务器
├─ dist/                      构建产物（上传的就是这个目录，或 dist.zip）
├─ dist.zip                   与 dist/ 内容一致的 ZIP，便于 Dashboard 直接上传
├─ DEPLOY_CLOUDFLARE_PAGES.md 逐步部署教程（不需要 Git）
└─ README.md                  本文件
```

## 为什么构建时不复制一份手工维护的 submission

`build.mjs` 每次都重新扫描 `submission/`，把**当前真实存在**的公开文件复制到 `dist/submission/`，
同时生成 `dist/file-manifest.json`。页面只读清单，不写死任何文件名，因此：

- 清单里的每个链接都对应磁盘上的真实文件（构建结束会逐个校验存在性与字节数）；
- 后期替换安装包或补一份文档，只要重新构建，页面自动同步，不会出现「页面写着有、实际 404」；
- 审计规则只有一份（`tools/audit-submission.mjs`），构建与审计不会各说各话。

`dist/` 是构建产物，可以随时删除重建；它不是第二份资料源。

## 构建与本地预览

```bash
# 1) 只读审计（生成 tools/submission-audit.json，不改任何 submission 文件）
node competition-site/tools/audit-submission.mjs

# 2) 构建 dist/（加 --zip 同时产出 dist.zip）
node competition-site/build.mjs --zip

# 3) 真实测试：HTTP 22 个文件 + Edge headless 页面交互 + 安全检查
node competition-site/tools/test-site.mjs

# 4) 本地预览（默认 4310 端口）
node competition-site/serve.mjs 4310
# 打开 http://127.0.0.1:4310/
```

构建成功时会打印文件数、目录数、总字节数；任何清单与磁盘不一致都会以非 0 退出。

## 安全边界

- 构建时排除敏感文件（`.env`、`credentials.json`、`api-token`、`.log`、疑似密钥文本），
  当前审计结果：**排除 0 个**（`submission/` 本身就是干净的公开材料）。
- 页面不包含任何真实 API Key，不调用第三方接口，不收集访问者数据。
- 提供的是「说明 + 下载」，不做「免 Key 在线试用」：那需要在服务端长期保存可计费 Key 并承担限流与滥用责任，
  本次交付没有部署这类服务（详见页面「GLM-4-Flash 怎么体验」一节）。

## 部署

见 [`DEPLOY_CLOUDFLARE_PAGES.md`](DEPLOY_CLOUDFLARE_PAGES.md)。你需要一个 Cloudflare 账号，
全程在浏览器 Dashboard 里拖拽上传，**不需要 Git、不需要连接 GitHub**。

## 测试记录

`node competition-site/tools/test-site.mjs` 的最近一次结果：**26 项全部 PASS**，
明细写入 `tests/competition-site-test.json`（HTTP 层、浏览器层、安全检查分开记录）。