const goals = [
  ["tech-node", "Node.js 24 的官方发布说明与性能基准数据", "5"],
  ["tech-agent", "AI Agent 的主要技术架构及其局限性", "5"],
];

for (const [label, goal, maxSources] of goals) {
  console.error(`=== ${label} ===`);
  const { execFileSync } = await import("node:child_process");
  try {
    const out = execFileSync(process.execPath, ["scripts/p1-6-b5-real.mjs", label, goal, maxSources], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      timeout: 30 * 60 * 1000,
    });
    const parsed = JSON.parse(out);
    console.error(`${label} done status=${parsed.status} sources=${parsed.sources.length} verified=${parsed.evidence.verified}`);
  } catch (error) {
    console.error(`${label} failed: ${error?.message?.slice(0, 300)}`);
  }
}