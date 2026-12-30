const test = require("node:test");
const assert = require("node:assert/strict");
const { inPeriod, summary } = require("../../src/domain/ledger.js");
const { validate, checkpoint, transfer, forAccount } = require("../../src/domain/balances.js");

const accounts = ["中国银行", "招商银行", "微信零钱", "支付宝余额"];
const [bank, card, wechat, alipay] = accounts;
const date = "2026-06-01", time = "12:00";
const empty = () => validate({ entries: [], pending: [] }, accounts);
const entry = (id, account, fen, day = date) => ({
  id, account, date: day, time, type: "expense", category: "吃饭", fen
});
function confirm(book, account, fen, day = date, clock = time) {
  const id = "point-" + book.checkpoints.length;
  const point = checkpoint(book, { id, account, date: day, time: clock, fen });
  book.checkpoints.push(point);
  return point;
}

test("A1 · 首次录入只建起点，补历史账单按原日期统计，待核对不影响余额", () => {
  const book = empty();
  const point = confirm(book, card, 100000);
  const lunch = entry("lunch", card, 3000, "2026-06-02");
  book.entries.push(lunch, entry("old", card, 1500, "2026-05-31"));
  book.pending.push(entry("unclear", card, 3000, "2026-06-03"));
  assert.deepEqual(forAccount(book, card), { fen: 97000, checkpoint: point, differences: [], last: lunch });
  assert.equal(summary(inPeriod(book.entries, "2026-05-01", "2026-05-31")).expenseFen, 1500);
  assert.equal(summary(inPeriod(book.entries, date, "2026-06-30")).expenseFen, 3000);
});

test("A4 · 转账两侧一起生效，一起撤销，按各自核对时点先后计算", () => {
  const book = empty();
  confirm(book, bank, 50000);
  confirm(book, card, 10000);
  const row = transfer({ id: "transfer", from: bank, to: card, date, time, fen: 20000 });
  book.transfers.push(row);
  const balances = () => [bank, card].map(account => forAccount(book, account).fen);
  assert.deepEqual(balances(), [30000, 30000]);
  assert.deepEqual(summary(book.entries), { incomeFen: 0, expenseFen: 0, byCategory: {} });
  assert.equal(forAccount(book, card).last, row);
  book.transfers.pop();
  assert.deepEqual(balances(), [50000, 10000]);
  book.transfers.push(row);
  confirm(book, bank, 30000);
  assert.deepEqual(balances(), [30000, 30000]);
  assert.deepEqual(forAccount(book, bank).differences, []);
});

test("A5 · 实际余额优先，晚到的午餐只修正所属核对区间，后续收支不抵销差额", () => {
  const book = empty();
  confirm(book, card, 100000);
  book.entries.push(entry("earlier", card, 3000, "2026-06-02"));
  confirm(book, card, 95000, "2026-06-03", "14:00");
  const check = () => forAccount(book, card);
  assert.deepEqual(check().differences, [{ id: "point-1", date: "2026-06-03", time: "14:00", fen: -2000 }]);
  assert.equal(check().fen, 95000);
  book.entries.push(entry("later", card, 2000, "2026-06-04"));
  assert.equal(check().differences[0].fen, -2000);
  assert.equal(check().fen, 93000);
  confirm(book, card, 93500, "2026-06-05");
  assert.deepEqual(check().differences.map(d => d.fen), [-2000, 500]);
  book.entries.push(entry("lunch", card, 2000, "2026-06-03"));
  assert.deepEqual(check().differences.map(d => d.fen), [500]);
  assert.equal(check().fen, 93500);
  assert.equal(summary(book.entries).byCategory.吃饭, 7000);
});

test("A5 · 差额明细只列相邻核对间真实变动，互转本金与收支分列", () => {
  const book = empty();
  confirm(book, bank, 10000, "2026-05-31");
  const start = confirm(book, bank, 9000);
  book.entries.push(entry("lunch", bank, 1500), { ...entry("pay", bank, 800), type: "income" },
    { ...entry("statistics", bank, 500), statsOnly: true }, entry("other", card, 900));
  book.pending.push(entry("pending", bank, 600));
  book.transfers.push(transfer({ id: "out", from: bank, to: card, date, time, fen: 500 }),
    transfer({ id: "in", from: wechat, to: bank, date, time, fen: 200 }));
  const end = confirm(book, bank, 7900);
  book.entries.push(entry("after", bank, 250), { ...entry("old", bank, 300), source: "银行卡" });
  const state = forAccount(book, bank, end.id);
  assert.equal(state.fen, 7650);
  assert.deepEqual(state.differences.map(d => d.fen), [-700, -100]);
  const { from, to, expectedFen, incomeFen, expenseFen, inFen, outFen, rows } = state.interval;
  assert.deepEqual([from, to, expectedFen], [start, end, 8000]);
  assert.deepEqual([incomeFen, expenseFen, inFen, outFen], [800, 1500, 200, 500]);
  assert.deepEqual(rows.map(({row, deltaFen}) => [row.id, deltaFen]),
    [["lunch", -1500], ["pay", 800], ["out", -500], ["in", 200]]);
  assert.equal(forAccount(book, card, end.id).interval, undefined);
  assert.equal(forAccount(book, bank, "point-0").interval, undefined);
});

test("A6 · 各账户分别取最后核对和末笔交易，统计含首尾日", () => {
  const book = empty();
  confirm(book, wechat, 10000);
  confirm(book, alipay, 20000);
  book.entries.push(
    { ...entry("income", alipay, 50000, "2026-06-02"), type: "income", category: "收入" },
    entry("lunch", wechat, 1500, "2026-06-03"),
    { ...entry("book", wechat, 2000, "2026-06-04"), category: "学习" }
  );
  assert.equal(accounts.reduce((sum, account) => sum + forAccount(book, account).fen, 0), 76500);
  assert.equal(forAccount(book, alipay).last.date, "2026-06-02");
  assert.equal(forAccount(book, wechat).last.date, "2026-06-04");
  assert.deepEqual(summary(inPeriod(book.entries, "2026-06-02", "2026-06-03")), {
    incomeFen: 50000, expenseFen: 1500, byCategory: { 吃饭: 1500 }
  });
  assert.equal(summary(book.entries).expenseFen, 3500);
});

test("同分钟核对两次，手记不丢失或重复，补导同分钟旧账不再扣款", () => {
  const book = empty();
  book.entries.push(entry("before", bank, 500));
  confirm(book, bank, 10000);
  book.entries.push(entry("between", bank, 1500));
  assert.equal(forAccount(book, bank).fen, 8500);
  confirm(book, bank, 8500);
  book.entries.push(entry("after", bank, 200), { ...entry("old", bank, 300), source: "银行卡" });
  assert.equal(forAccount(book, bank).fen, 8300);
  assert.deepEqual(forAccount(book, bank).differences, []);
  book.entries[1].fen = 1300;
  assert.equal(forAccount(book, bank).differences[0].fen, -200);
  assert.equal(forAccount(book, bank).fen, 8300);
  assert.deepEqual(forAccount(validate(JSON.parse(JSON.stringify(book)), accounts), bank), forAccount(book, bank));
});

test("旧账本无起点时沿用收支净额，旧核对默认包含整分钟，按日期排序且不改变输入", () => {
  const row = entry("manual", card, 30);
  const book = { entries: [row], pending: [] };
  assert.deepEqual(forAccount(book, card), { fen: -30, checkpoint: null, differences: [], last: row });
  validate(book, accounts);
  const latest = confirm(book, card, 0);
  delete latest.countedIds;
  confirm(book, card, 30, "2026-05-31");
  Object.freeze(book.checkpoints);
  assert.deepEqual(forAccount(book, card), { fen: 0, checkpoint: latest, differences: [], last: row });
});

test("读取时拒绝无效账户、转账、时间、金额和冲突编号，余额允许零与负数", () => {
  const point = { id: "p", account: bank, date, time, fen: -1 };
  const row = transfer({ id: "t", from: bank, to: card, date, time, fen: 1 });
  const read = (checkpoints, transfers) => validate({ entries: [entry("existing", bank, 1)], checkpoints, transfers }, accounts);
  read([point], [row]);
  for (const bad of [null, {}, 0, [null]]) {
    assert.throws(() => read(bad, []));
    assert.throws(() => read([], bad));
  }
  for (const fields of [{ date: "2026-02-29" }, { time: "24:00" }, { fen: "1" }, { fen: 0.1 },
    { fen: 10000000000 }, { id: "existing" }, { id: " " }]) {
    assert.throws(() => read([{ ...point, ...fields }], []));
    assert.throws(() => read([], [{ ...row, ...fields }]));
  }
  for (const fields of [{ account: "未知" }, { countedIds: null }, { countedIds: ["x", "x"] }, { countedIds: [1] }]) {
    assert.throws(() => read([{ ...point, ...fields }], []));
  }
  for (const fields of [{ from: "未知" }, { to: bank }, { fen: 0 }, { fen: -1 }, { note: 1 }, { id: point.id }]) {
    assert.throws(() => read([point], [{ ...row, ...fields }]));
  }
});
