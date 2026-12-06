/**
 * GitHub Pages 部署前检查（只读，使用公开 REST API，不需要 Token）。
 *
 * 检查项：
 *  1. 仓库是否公开（私有仓库的 Pages 需要付费计划）。
 *  2. 默认分支是否 main（工作流监听 main）。
 *  3. Pages 是否已经启用（GET /repos/{owner}/{repo}/pages，404 = 未启用）。
 *  4. 若已启用，站点 URL 是否可访问、返回什么状态码。
 *  5. 发布产物依赖的关键文件是否真的在仓库里（CI 无法拿到本地未提交文件）。
 *
 * 只做 GET，不创建、不修改任何远端资源。
 */
import fs from "node:fs";
import path from "node:path";

const OWNER = "fiby777";
const REPO = "liu-kanshan-pet";
const API = "https://api.github.com";
const REQUIRED_IN_REPO = [
  "submission/demo/LiuKanshan-Setup-0.42.0-x64.exe",
  "submission/demo/LiuKanshan-Extension-0.42.0.zip",
  "submission/documents/PRODUCT_PLAN.md",
  "competition-site/build.mjs",
  ".github/workflows/pages.yml",
];

async function getJson(url) {
  const res = await fetch(url, {
    headers: { "user-agent": "liu-kanshan-pet-pages-check", accept: "application/vnd.github+json" },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, headers: res.headers, body };
}

async function main() {
  const report = { checkedAt: new Date().toISOString(), repository: `${OWNER}/${REPO}`, checks: [], status: "UNKNOWN" };

  const repo = await getJson(`${API}/repos/${OWNER}/${REPO}`);
  if (repo.status !== 200) {
    report.checks.push({ id: "repo", status: "BLOCKED", detail: `仓库不可读：HTTP ${repo.status}`, evidence: repo.body?.message });
    report.status = "BLOCKED";
  } else {
    report.checks.push({
      id: "repo",
      status: repo.body.private ? "FAIL" : "PASS",
      detail: repo.body.private
        ? "仓库是私有仓库：GitHub Pages 需要付费计划或改为公开"
        : "仓库公开，可启用 GitHub Pages（免费计划支持公开仓库）",
      evidence: { private: repo.body.private, default_branch: repo.body.default_branch, size_kb: repo.body.size },
    });
    report.checks.push({
      id: "branch",
      status: repo.body.default_branch === "main" ? "PASS" : "FAIL",
      detail: `默认分支 ${repo.body.default_branch}，工作流只监听 main`,
      evidence: repo.body.default_branch,
    });
    report.repoUrl = repo.body.html_url;
    report.defaultBranch = repo.body.default_branch;

    const pages = await getJson(`${API}/repos/${OWNER}/${REPO}/pages`);
    if (pages.status === 200) {
      const url = pages.body.html_url || `https://${OWNER}.github.io/${REPO}/`;
      const head = await fetch(url, { redirect: "follow" }).then((r) => r.status).catch((error) => `error: ${error.message}`);
      report.checks.push({ id: "pages-enabled", status: "PASS", detail: `Pages 已启用：${url}`, evidence: { build_type: pages.body.build_type, status: pages.body.status } });
      report.checks.push({
        id: "pages-reachable",
        status: head === 200 ? "PASS" : "FAIL",
        detail: `访问 ${url} 返回 ${head}`,
        evidence: head,
      });
      report.siteUrl = url;
      report.status = head === 200 ? "READY" : "PARTIAL";
    } else if (pages.status === 404) {
      report.checks.push({
        id: "pages-enabled",
        status: "BLOCKED",
        detail: "Pages 未启用（GET /repos/{owner}/{repo}/pages 返回 404）；需要在 Settings → Pages 选择 Source: GitHub Actions",
        evidence: 404,
      });
      report.status = "BLOCKED";
    } else {
      report.checks.push({ id: "pages-enabled", status: "NOT TESTED", detail: `无法确认 Pages 状态：HTTP ${pages.status}`, evidence: pages.body?.message });
      report.status = "PARTIAL";
    }

    for (const rel of REQUIRED_IN_REPO) {
      const file = await getJson(`${API}/repos/${OWNER}/${REPO}/contents/${rel.split("/").map(encodeURIComponent).join("/")}?ref=${repo.body.default_branch}`);
      report.checks.push({
        id: `file:${rel}`,
        status: file.status === 200 ? "PASS" : "FAIL",
        detail: file.status === 200
          ? `仓库中存在（${(file.body.size / 1024 / 1024).toFixed(2)} MB）`
          : `仓库中缺失：HTTP ${file.status}；CI 构建会失败`,
        evidence: file.status === 200 ? { bytes: file.body.size, sha: String(file.body.sha).slice(0, 12) } : file.body?.message,
      });
      if (file.status !== 200 && report.status !== "BLOCKED") report.status = "FAIL";
    }
  }

  const outPath = path.join("tests", "github-pages-check.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");

  const symbols = { PASS: "✔", FAIL: "✘", BLOCKED: "■", "NOT TESTED": "·" };
  for (const check of report.checks) {
    console.log(`${symbols[check.status] || "·"} [${check.status}] ${check.id} — ${check.detail}`);
  }
  console.log(`\n总体状态：${report.status}`);
  console.log(`截图/结果：${outPath}`);
  return report;
}

main().catch((error) => {
  console.error("检查失败：", error.message);
  process.exit(1);
});