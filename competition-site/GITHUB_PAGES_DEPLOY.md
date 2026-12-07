# GitHub Pages 部署清单（比赛作品统一入口）

> 本文只描述**需要你本人执行**的步骤。Agent 不执行任何 Git 写操作，也不会启用/修改远端仓库设置。
> 当前状态：**已上线** —— `https://fiby777.github.io/liu-kanshan-pet/`，2026-12-07 部署成功（workflow run `47724489326`，commit `d362909`）。仓库公开、`main` 分支正常。

## 0. 为什么用 Actions 而不是提交 dist

- 站点内容由 `competition-site/build.mjs` 从 `submission/` 真实扫描生成（22 个文件、SHA-256 清单、确定性文件树）。
- 若把 `dist/` 提交进仓库，`submission/` 会多出一份 26 MB 的二进制副本，且每次改资料都要重新提交，容易与源文件不一致。
- 因此用 `.github/workflows/pages.yml` 在 CI 里构建并发布；仓库里只有**生成器**和**原始 submission**，没有第二份资料。

## 1. 提交新增文件（你来执行）

```bash
cd liu-kanshan-pet
git status --short          # 先确认只有下面这些新增/修改
git add .github/workflows/pages.yml \
        competition-site/ \
        SUBMISSION_WEB_AUDIT_REPORT.md
git commit -m "chore: add GitHub Pages showcase (build from submission, no duplication)"
git push origin main
```

本次涉及的文件：

| 路径 | 作用 |
| --- | --- |
| `.github/workflows/pages.yml` | CI：Node 20 → `node competition-site/build.mjs` → 密钥扫描 → 发布 `competition-site/dist` |
| `competition-site/index.html` | 首页：概览、6 张能力卡、截图、下载、全部资料、GLM 说明、源码仓库、边界 |
| `competition-site/assets/{styles.css,app.js}` | 原生样式与逻辑（文件树、搜索、预览、下载卡） |
| `competition-site/build.mjs` | 构建 `dist/`：站点 + 22 个公开文件 + `file-manifest.json` + `_headers` |
| `competition-site/tools/{audit-submission,zip,test-site,check-pages}.mjs` | 只读审计、ZIP 写入、32 项真实测试、Pages 就绪检查 |
| `competition-site/serve.mjs` | 本地预览服务器（`--check` 校验清单） |
| `competition-site/GITHUB_PAGES_DEPLOY.md` | 本文 |
| `SUBMISSION_WEB_AUDIT_REPORT.md` | 审计与实现报告 |

`submission/` 本身**零改动**，不需要提交。

## 2. 启用 Pages（你来执行，约 1 分钟）

1. 打开 <https://github.com/fiby777/liu-kanshan-pet/settings/pages>。
2. **Build and deployment → Source** 选择 **GitHub Actions**（不要选 Deploy from a branch）。
3. 不需要填目录、不需要建 `gh-pages` 分支。
4. 保存后，去 **Actions** 页确认 `Deploy competition showcase to GitHub Pages` 已触发；若没有，点 `Run workflow`。

## 3. 首次发布后的验收（4 项）

发布地址形如 `https://fiby777.github.io/liu-kanshan-pet/`（入口是 `index.html`）。

```bash
BASE=https://fiby777.github.io/liu-kanshan-pet
curl -sI "$BASE/" | head -1                                   # 期望 200
curl -s  "$BASE/file-manifest.json" | head -c 120             # 期望 JSON，files 共 22 条
curl -sI "$BASE/submission/demo/LiuKanshan-Setup-0.42.0-x64.exe" | grep -i -E "^(HTTP|content-length)"
curl -sI "$BASE/submission/demo/LiuKanshan-Extension-0.42.0.zip" | grep -i -E "^(HTTP|content-length)"
```

再打开页面确认：文件树 22 行、搜索「计划书」命中 1、安装包与扩展包均可下载、手机宽度无横向滚动。

## 4. 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| Actions 报 `Pages site not found` | Pages 还没启用，先做第 2 步 |
| `Deploy` 步骤 403 | Settings → Actions → General → Workflow permissions 需要 `Read and write` + 允许 Pages 部署；本工作流已声明 `pages: write` |
| 页面 404 但构建成功 | 发布的 artifact 是 `competition-site/dist`；确认没有在 Pages 里选成了分支目录模式 |
| 安装包下载变成 HTML | 说明落到了 404 页面；核对 `file-manifest.json` 中的路径与仓库是否一致（CI 构建读的就是仓库里的 `submission/`） |
| 想改资料后更新 | 只改 `submission/`，提交推送即可；工作流监听 `submission/**` 自动重建，不需要手工同步任何副本 |
| 中途想回滚 | Pages 部署历史保留 10 次构建，Actions 里选上一次成功的 run 重新部署 |

## 5. 与 Cloudflare Pages 的关系

`competition-site/dist.zip`（每次构建产出）是同一份站点的打包，可直接拖进 Cloudflare Pages 的 Direct Upload。两条托管路线共用同一套源码，互不冲突；先上哪条由你决定。

## 6. 当前真实状态（截至 2026-12-06）

| 检查 | 结果 |
| --- | --- |
| 仓库公开 | PASS（`private: false`） |
| 默认分支 main | PASS |
| 工作流文件在仓库中 | FAIL（本地已创建，**尚未提交**） |
| `competition-site/build.mjs` 在仓库中 | FAIL（本地已创建，**尚未提交**） |
| GitHub Pages 已启用 | BLOCKED（404，需你按第 2 步启用） |
| 站点已上线可用 | NOT TESTED（不存在上线地址，不编造） |

提交并启用后，运行 `node competition-site/tools/check-pages.mjs`，它会用公开 API 重新核对并把结果写进 `tests/github-pages-check.json`。