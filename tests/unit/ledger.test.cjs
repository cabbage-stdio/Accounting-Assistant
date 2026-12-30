const assert = require("node:assert/strict");
const test = require("node:test");
const { shift, parseFen, yuan, summary, inPeriod, spendingAnalysis, series, removeLegacySamples, readBook } = require("../../src/domain/ledger.js");
const { demoEntries } = require("../fixtures.cjs");

test("旧版清理只匹配内置编号，手记、未知来源和自定义选项不动", () => {
  const anchor = "2026-12-27";
  const samples = demoEntries(anchor);
  const manual = { ...samples[0], id: "a1072e1b-d90c-4228-a241-875acb7e5687" };
  const other = { id: "sample-user" };
  const old = {
    anchor, graph: "line", extraCategories: ["运动"], imported: true,
    entries: [...samples, manual, { id: "check0" }, { id: "sample-wx" }, { id: "sample-ali" }],
    pending: [{ id: "check1" }, other]
  };
  const cleaned = removeLegacySamples(old);
  assert.deepEqual(cleaned, {
    graph: "line", extraCategories: ["运动"], imported: false, entries: [manual], pending: [other]
  });
  assert.equal(old.entries.length, samples.length + 4);
  assert.deepEqual(removeLegacySamples(cleaned), cleaned);
  const later = { ...cleaned, imported: true, entries: [{ id: "sample-wx" }] };
  assert.deepEqual(removeLegacySamples(later), later);
});

test("读取时校验流水与待核对记录，缺分类不影响入账", () => {
  const row = { id: "one", date: "2024-02-29", time: "00:00", type: "expense", fen: 50, account: "现金", channel: "现金" };
  const read = (entries, pending = []) => readBook({ entries, pending, extraCategories: [] }, ["现金"]);
  assert.equal(read([{ ...row }]).entries[0].category, "未分类");
  assert.equal(read([{ ...row, type: "income" }]).entries[0].category, "收入");
  assert.throws(() => read([row], [{ ...row }]));
  for (const invalid of [null, ...["50", 0, -1, 1.5, 10000000000].map(fen => ({ ...row, fen })),
    { ...row, type: "other" }, { ...row, date: "2025-02-29" }, { ...row, time: "24:00" },
    { ...row, account: "未知" }, { ...row, id: "" }, { ...row, category: 1 }]) {
    assert.throws(() => read([invalid]));
    assert.throws(() => read([], [invalid]));
  }
});

test("输入按整数分计算，拒绝负值、额外小数位和超限金额", () => {
  assert.equal(parseFen("0.10") + parseFen("0.20"), 30);
  assert.equal(parseFen(" 15.5 "), 1550);
  assert.equal(parseFen("99999999.99"), 9999999999);
  for (const invalid of ["", "0", "0.00", "-10", "1e3", "1.002", "1.", "1,230", "100000000", null]) {
    assert.equal(parseFen(invalid), null);
  }
  assert.equal(yuan(-1), "-0.01");
  assert.equal(yuan(0), "0.00");
  assert.equal(yuan(9999999999), "99,999,999.99");
});

test("按交易日含首尾筛选，相同时间同额的两笔不丢失，也不改动原数组", () => {
  const entries = Object.freeze([
    { date: "2026-05-31", time: "23:59", type: "expense", category: "吃饭", fen: 1500 },
    { date: "2026-06-01", time: "12:20", type: "expense", category: "吃饭", fen: 1500 },
    { date: "2026-06-01", time: "12:20", type: "expense", category: "学习", fen: 1500 },
    { date: "2026-06-01", time: "18:00", type: "income", category: "收入", fen: 50000 },
    { date: "2026-06-02", time: "00:00", type: "expense", category: "", fen: 50 }
  ]);
  const first = inPeriod(entries, "2026-06-01", "2026-06-01");
  assert.deepEqual(first, [entries[3], entries[1], entries[2]]);
  assert.deepEqual(summary(first), { incomeFen: 50000, expenseFen: 3000, byCategory: { 吃饭: 1500, 学习: 1500 } });
  assert.equal(summary(entries).byCategory.未分类, 50);
  assert.equal(inPeriod(entries, "2026-05-31", "2026-06-01").length, 4);
  assert.deepEqual(summary([]), { incomeFen: 0, expenseFen: 0, byCategory: {} });
});

test("日期偏移跨年、闰日，62 天按日补零，超过 62 天按月截断首尾", () => {
  assert.equal(shift("2024-01-01", -1), "2023-12-31");
  assert.equal(shift("2024-02-28", 2), "2024-03-01");
  assert.equal(series([], "2024-01-30", "2024-03-31").length, 62);
  assert.deepEqual(series([], "2024-01-02", "2024-01-01"), []);
  const entries = [
    { date: "2024-01-29", type: "expense", fen: 100 },
    { date: "2024-01-30", type: "expense", fen: 220 },
    { date: "2024-01-31", type: "expense", fen: 180 },
    { date: "2024-02-29", type: "income", fen: 1000 },
    { date: "2024-04-01", type: "expense", fen: 3200 },
    { date: "2024-04-02", type: "expense", fen: 500 }
  ];
  assert.deepEqual(series(entries, "2024-01-30", "2024-04-01"), [
    { start: "2024-01-30", end: "2024-01-31", fen: 400 },
    { start: "2024-02-01", end: "2024-02-29", fen: 0 },
    { start: "2024-03-01", end: "2024-03-31", fen: 0 },
    { start: "2024-04-01", end: "2024-04-01", fen: 3200 }
  ]);
});

test("支出环比按相邻区间、上月或上年同期计算，整月和闰日不越界", () => {
  const previous = (...args) => spendingAnalysis([], ...args).previous;
  assert.deepEqual(previous("2026-01-01", "2026-01-07", "week"), ["2025-12-25", "2025-12-31"]);
  assert.deepEqual(previous("2026-03-01", "2026-03-30", "days"), ["2026-01-30", "2026-02-28"]);
  assert.deepEqual(previous("2026-03-01", "2026-03-30", "month"), ["2026-02-01", "2026-02-28"]);
  assert.deepEqual(previous("2024-02-01", "2024-02-29", "month"), ["2024-01-01", "2024-01-31"]);
  assert.deepEqual(previous("2026-01-01", "2026-01-15", "month"), ["2025-12-01", "2025-12-15"]);
  assert.deepEqual(previous("2024-01-01", "2024-02-29", "year"), ["2023-01-01", "2023-02-28"]);
  assert.deepEqual(previous("2025-01-01", "2025-03-01", "year"), ["2024-01-01", "2024-03-01"]);
  assert.deepEqual(previous("2024-03-01", "2024-03-01", "custom"), ["2024-02-29", "2024-02-29"]);
});

test("日均含无消费日，分类排行保留上期独有分类，大额取单笔前五且不合并同额支出", () => {
  const row = { date: "2026-07-02", type: "expense", category: "吃饭", fen: 1500 };
  const entries = Object.freeze([
    { ...row, date: "2026-06-28" }, { ...row, date: "2026-06-29", category: "交通" },
    { ...row, date: "2026-06-30", category: "吃饭", fen: 1000 },
    { ...row, date: "2026-07-01", statsOnly: true }, row,
    { ...row, category: "constructor", fen: 2345 }, ...[1, 2, 3].map(fen => ({ ...row, fen })),
    { ...row, date: "2026-07-03" }, { ...row, type: "income" }, { ...row, type: "transfer" }
  ]);
  const result = spendingAnalysis(entries, "2026-07-01", "2026-07-02", "custom");
  assert.equal(result.days, 2);
  assert.equal(result.averageFen, 2676);
  assert.equal(result.previousFen, 2500);
  assert.equal(result.changeFen, 2851);
  assert.deepEqual(result.ranking, [
    { name: "吃饭", currentFen: 3006, previousFen: 1000 },
    { name: "constructor", currentFen: 2345, previousFen: 0 },
    { name: "交通", currentFen: 0, previousFen: 1500 }
  ]);
  assert.deepEqual(result.largest.map(r => r.fen), [2345, 1500, 1500, 3, 2]);
  const first = spendingAnalysis([row], "2026-07-01", "2026-07-03", "custom");
  assert.equal(first.averageFen, 500);
  assert.equal(first.previousFen, 0);
  assert.equal(first.changeFen, 1500);
});

test("演示账本可复现，图表、分类及明细金额一致", () => {
  const date = "2026-12-27";
  const entries = demoEntries(date);
  assert.deepEqual(entries, demoEntries(date));
  assert.equal(new Set(entries.map(e => e.id)).size, entries.length);
  assert.equal(new Set(entries.map(e => e.date)).size, 365);
  const day = inPeriod(entries, date, date);
  assert.equal(day.length, 4);
  assert.deepEqual(summary(day), {
    incomeFen: 0, expenseFen: 6850, byCategory: { 吃饭: 2500, 网购: 3950, 交通: 400 }
  });
  const week = series(entries, "2026-12-21", date);
  assert.deepEqual(week.map(p => p.fen), [3200, 5800, 2100, 4600, 8600, 3500, 6850]);
  const month = summary(inPeriod(entries, "2026-12-01", date));
  assert.equal(month.expenseFen, 132650);
  assert.equal(month.incomeFen, 250000);
  for (const p of series(entries, "2026-01-01", date)) {
    const totals = summary(inPeriod(entries, p.start, p.end));
    assert.equal(p.fen, totals.expenseFen);
    assert.equal(p.fen, Object.values(totals.byCategory).reduce((sum, fen) => sum + fen, 0));
  }
});
