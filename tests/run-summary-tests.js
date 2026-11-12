"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const cases = require("./fixtures/summary-cases.js");

function loadApi(file) {
  const context = { window: {}, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
  return context.window.LiuKanshanSummary;
}

const oldApi = loadApi(path.join(__dirname, "fixtures", "legacy-summary.js"));
const newApi = loadApi(path.join(__dirname, "..", "js", "summary.js"));

function normalizeForSearch(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

function phraseCoverage(summaryText, phrases) {
  if (!phrases || phrases.length === 0) {
    return null;
  }
  const haystack = normalizeForSearch(summaryText);
  const hits = phrases.filter((phrase) =>
    haystack.includes(normalizeForSearch(phrase))
  ).length;
  return hits / phrases.length;
}

function splitSummarySentences(text) {
  return String(text || "")
    .replace(/([。！？!?；;])\s*/g, "$1\n")
    .replace(/\.\s+(?=[A-Z"“])/g, ".\n")
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function bigramSet(text) {
  const clean = normalizeForSearch(text);
  const set = new Set();
  if (clean.length <= 2) {
    if (clean) {
      set.add(clean);
    }
    return set;
  }
  for (let index = 0; index < clean.length - 1; index += 1) {
    set.add(clean.slice(index, index + 2));
  }
  return set;
}

function jaccard(left, right) {
  if (left.size === 0 || right.size === 0) {
    return 0;
  }
  let intersection = 0;
  left.forEach((value) => {
    if (right.has(value)) {
      intersection += 1;
    }
  });
  return intersection / (left.size + right.size - intersection);
}

function duplicateRatio(summary) {
  const sentences = [];
  summary.forEach((paragraph) => {
    splitSummarySentences(paragraph).forEach((sentence) => {
      sentences.push(sentence);
    });
  });
  if (sentences.length < 2) {
    return 0;
  }
  const sets = sentences.map(bigramSet);
  let duplicatePairs = 0;
  let totalPairs = 0;
  for (let left = 0; left < sets.length; left += 1) {
    for (let right = left + 1; right < sets.length; right += 1) {
      totalPairs += 1;
      if (jaccard(sets[left], sets[right]) >= 0.75) {
        duplicatePairs += 1;
      }
    }
  }
  return totalPairs === 0 ? 0 : duplicatePairs / totalPairs;
}

function sectionCoverage(summaryText, markers) {
  if (!markers || markers.length === 0) {
    return null;
  }
  const haystack = normalizeForSearch(summaryText);
  const hits = markers.filter((marker) =>
    haystack.includes(normalizeForSearch(marker))
  ).length;
  return hits / markers.length;
}

function coherence(summary) {
  if (summary.length === 0) {
    return 0;
  }
  const complete = summary.filter((paragraph) =>
    /[。！？!?；;.”"')）】]$/.test(paragraph)
  ).length;
  return complete / summary.length;
}

function orderPreserved(summary, source) {
  const haystack = normalizeForSearch(source);
  let lastIndex = 0;
  for (const paragraph of summary) {
    const needle = normalizeForSearch(paragraph);
    if (!needle) {
      continue;
    }
    // 从上一段结束位置继续查找，兼容原文中重复出现的句子。
    const index = haystack.indexOf(needle, lastIndex);
    if (index < 0) {
      return false;
    }
    lastIndex = index + needle.length;
  }
  return true;
}

function isSubsetOfSummary(points, summary) {
  const haystack = normalizeForSearch(summary.join(""));
  return points.every((point) =>
    haystack.includes(normalizeForSearch(point))
  );
}

function countPhrases(text, phrases) {
  const haystack = normalizeForSearch(text);
  return (phrases || []).filter((phrase) =>
    haystack.includes(normalizeForSearch(phrase))
  ).length;
}

function run(api, testCase, fixedNow) {
  const start = process.hrtime.bigint();
  const result = api.generateLocalSummary(
    {
      title: testCase.title,
      content: testCase.content,
      sourceType: testCase.sourceType,
      truncated: false,
    },
    fixedNow ? { now: fixedNow } : undefined
  );
  const end = process.hrtime.bigint();
  return { result, timeMs: Number(end - start) / 1e6 };
}

function evaluate(testCase, result) {
  const summaryText = (result.summary || []).join("");
  return {
    ok: Boolean(result.ok),
    chars: summaryText.length,
    coverage: phraseCoverage(summaryText, testCase.expectedPhrases),
    duplicate: duplicateRatio(result.summary || []),
    sectionCoverage: sectionCoverage(summaryText, testCase.sectionMarkers),
    coherence: coherence(result.summary || []),
    order: orderPreserved(result.summary || [], testCase.content),
    tangentHits: countPhrases(summaryText, testCase.tangentPhrases),
    summary: summaryText,
  };
}

function lengthInRange(testCase, chars) {
  if (!testCase.lengthRange) {
    return true;
  }
  const [min, max] = testCase.lengthRange;
  return chars >= min * 0.8 && chars <= max * 1.15;
}

const failures = [];
const rows = [];
const fixedNow = 1700000000000;

cases.forEach((testCase) => {
  const oldRun = run(oldApi, testCase);
  const newRun = run(newApi, testCase, fixedNow);
  const oldEval = evaluate(testCase, oldRun.result);
  const newEval = evaluate(testCase, newRun.result);

  rows.push({
    id: testCase.id,
    name: testCase.name,
    old: oldEval,
    new: newEval,
    oldTime: oldRun.timeMs,
    newTime: newRun.timeMs,
  });

  try {
    if (testCase.expectFailure) {
      assert.strictEqual(
        newRun.result.ok,
        false,
        `${testCase.id}: 应明确失败，而不是生成摘要`
      );
      return;
    }

    assert.strictEqual(newRun.result.ok, true, `${testCase.id}: 应生成摘要`);
    assert.ok(newRun.result.summary.length > 0, `${testCase.id}: 摘要不能为空`);

    if (testCase.expectedPhrases) {
      assert.ok(
        newEval.coverage >= testCase.minCoverage,
        `${testCase.id}: 核心信息覆盖率 ${newEval.coverage.toFixed(
          2
        )} < ${testCase.minCoverage}`
      );
    }
    if (testCase.maxDuplicateRatio !== undefined) {
      assert.ok(
        newEval.duplicate <= testCase.maxDuplicateRatio,
        `${testCase.id}: 重复度 ${newEval.duplicate.toFixed(2)} > ${
          testCase.maxDuplicateRatio
        }`
      );
    }
    if (testCase.maxTangentHits !== undefined) {
      assert.ok(
        newEval.tangentHits <= testCase.maxTangentHits,
        `${testCase.id}: 无关内容命中 ${newEval.tangentHits} 处`
      );
    }
    assert.ok(
      lengthInRange(testCase, newEval.chars),
      `${testCase.id}: 摘要长度 ${newEval.chars} 超出预期 ${JSON.stringify(
        testCase.lengthRange
      )}`
    );
    assert.ok(
      newEval.order,
      `${testCase.id}: 摘要没有保持原文顺序`
    );
    assert.ok(
      isSubsetOfSummary(newRun.result.keyPoints, newRun.result.summary),
      `${testCase.id}: 观点句必须来自摘要原文`
    );

    const normalizedSource = normalizeForSearch(testCase.content);
    newRun.result.summary.forEach((paragraph) => {
      assert.ok(
        normalizedSource.includes(normalizeForSearch(paragraph)),
        `${testCase.id}: 摘要段落包含原文之外的内容`
      );
    });

    const second = run(newApi, testCase, fixedNow);
    assert.deepStrictEqual(
      second.result,
      newRun.result,
      `${testCase.id}: 相同输入应产生相同结果`
    );
  } catch (error) {
    failures.push(error.message);
  }
});

function average(values) {
  const valid = values.filter((value) => value !== null && value !== undefined);
  if (valid.length === 0) {
    return null;
  }
  return valid.reduce((sum, value) => sum + value, 0) / valid.length;
}

function percent(value) {
  return value === null ? "-" : (value * 100).toFixed(1) + "%";
}

console.log("\n逐篇结果（旧算法 -> 新算法）");
console.log(
  "ID".padEnd(22) +
    "覆盖率".padEnd(16) +
    "重复度".padEnd(16) +
    "章节".padEnd(14) +
    "长度".padEnd(14) +
    "耗时(ms)"
);
rows.forEach((row) => {
  console.log(
    row.id.padEnd(22) +
      `${percent(row.old.coverage)} -> ${percent(row.new.coverage)}`.padEnd(16) +
      `${percent(row.old.duplicate)} -> ${percent(row.new.duplicate)}`.padEnd(16) +
      `${percent(row.old.sectionCoverage)} -> ${percent(
        row.new.sectionCoverage
      )}`.padEnd(14) +
      `${row.old.chars} -> ${row.new.chars}`.padEnd(14) +
      `${row.oldTime.toFixed(2)} -> ${row.newTime.toFixed(2)}`
  );
});

const validRows = rows.filter((row) => !cases.find((item) => item.id === row.id).expectFailure);
console.log("\n汇总（仅统计有效文章）");
console.log(
  JSON.stringify(
    {
      coverage: {
        old: percent(average(validRows.map((row) => row.old.coverage))),
        new: percent(average(validRows.map((row) => row.new.coverage))),
      },
      duplicate: {
        old: percent(average(validRows.map((row) => row.old.duplicate))),
        new: percent(average(validRows.map((row) => row.new.duplicate))),
      },
      sectionCoverage: {
        old: percent(average(validRows.map((row) => row.old.sectionCoverage))),
        new: percent(average(validRows.map((row) => row.new.sectionCoverage))),
      },
      coherence: {
        old: percent(average(validRows.map((row) => row.old.coherence))),
        new: percent(average(validRows.map((row) => row.new.coherence))),
      },
      avgTimeMs: {
        old: average(validRows.map((row) => row.oldTime)).toFixed(2),
        new: average(validRows.map((row) => row.newTime)).toFixed(2),
      },
    },
    null,
    2
  )
);

if (failures.length > 0) {
  console.error("\n未通过：");
  failures.forEach((message) => console.error("- " + message));
  process.exitCode = 1;
} else {
  console.log("\n全部新算法断言通过。");
}
