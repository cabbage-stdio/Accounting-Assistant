(() => {
  "use strict";

  const twoDigits = value => String(value).padStart(2, "0");

  function today() {
    const now = new Date();
    return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
  }

  // 自然日按日历偏移，避免夏令时和本地时区让日期错开一天。
  function shift(date, days) {
    const day = new Date(date + "T00:00:00Z");
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  }

  function parseFen(text) {
    if (typeof text !== "string") return null;
    const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(text.trim());
    if (!match) return null;
    const fen = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
    return fen > 0 ? fen : null;
  }

  const integerFormat = new Intl.NumberFormat("zh-CN");
  function yuan(fen) {
    const amount = Math.abs(fen);
    const whole = integerFormat.format(Math.floor(amount / 100));
    return `${fen < 0 ? "-" : ""}${whole}.${twoDigits(amount % 100)}`;
  }

  function inPeriod(entries, start, end) {
    return entries
      .filter(entry => entry.date >= start && entry.date <= end)
      .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  }

  function summary(entries) {
    let incomeFen = 0;
    let expenseFen = 0;
    const categories = new Map();
    for (const { type, category, fen } of entries) {
      if (type === "income") incomeFen += fen;
      if (type !== "expense") continue;
      expenseFen += fen;
      const name = category || "未分类";
      categories.set(name, (categories.get(name) || 0) + fen);
    }
    return { incomeFen, expenseFen, byCategory: Object.fromEntries(categories) };
  }

  function spendingAnalysis(entries, start, end, range) {
    const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    let previousStart = shift(start, -days);
    let previousEnd = shift(start, -1);
    if (range === "month") {
      previousStart = previousEnd.slice(0, 7) + "-01";
      // 整月对整月，未结束的月份最多比较到上月最后一天。
      const through = shift(previousStart, days - 1);
      if (!shift(end, 1).endsWith("-01") && through < previousEnd) previousEnd = through;
    } else if (range === "year") {
      previousStart = previousEnd.slice(0, 4) + "-01-01";
      const sameDay = previousEnd.slice(0, 4) + end.slice(4);
      // 2 月 29 日在上年不存在时，比较到 2 月 28 日。
      previousEnd = shift(sameDay, 0) === sameDay ? sameDay : shift(sameDay, -1);
    }

    const rows = entries.filter(r => r.type === "expense" && r.date >= start && r.date <= end);
    const current = summary(rows);
    const prior = summary(entries.filter(r => r.date >= previousStart && r.date <= previousEnd));
    const names = new Set([...Object.keys(current.byCategory), ...Object.keys(prior.byCategory)]);
    const ranking = Array.from(names, name => ({
      name,
      currentFen: Object.hasOwn(current.byCategory, name) ? current.byCategory[name] : 0,
      previousFen: Object.hasOwn(prior.byCategory, name) ? prior.byCategory[name] : 0
    })).sort((a, b) => b.currentFen - a.currentFen || b.previousFen - a.previousFen);
    return {
      previous: [previousStart, previousEnd], days,
      averageFen: Math.round(current.expenseFen / days),
      previousFen: prior.expenseFen, changeFen: current.expenseFen - prior.expenseFen,
      ranking, largest: rows.sort((a, b) => b.fen - a.fen).slice(0, 5)
    };
  }

  function series(entries, start, end) {
    if (start > end) return [];
    const monthly = shift(start, 62) <= end;
    const key = date => monthly ? date.slice(0, 7) : date;
    const spending = new Map();
    for (const { date, type, fen } of entries) {
      if (type !== "expense" || date < start || date > end) continue;
      const bucket = key(date);
      spending.set(bucket, (spending.get(bucket) || 0) + fen);
    }

    const points = [];
    let cursor = start;
    while (cursor <= end) {
      let through = cursor;
      if (monthly) {
        const day = new Date(cursor + "T00:00:00Z");
        day.setUTCMonth(day.getUTCMonth() + 1, 0);
        const monthEnd = day.toISOString().slice(0, 10);
        through = monthEnd < end ? monthEnd : end;
      }
      points.push({ start: cursor, end: through, fen: spending.get(key(cursor)) || 0 });
      cursor = shift(through, 1);
    }
    return points;
  }

  // 首版中只有这几种固定编号来自内置样本，手工记账使用独立的 UUID。
  function removeLegacySamples(data) {
    if (!Object.hasOwn(data, "anchor")) return data;
    const keep = row => !/^(?:demo-\d{4}-\d{2}-\d{2}-\d{2}:\d{2}|check[01]|sample-wx|sample-ali)$/.test(row.id);
    const { anchor, ...ledger } = data;
    ledger.entries = data.entries.filter(keep);
    ledger.pending = data.pending.filter(keep);
    ledger.imported = false;
    return ledger;
  }

  function readBook(data, accounts) {
    if (!Array.isArray(data.entries) || !Array.isArray(data.pending) ||
        !Array.isArray(data.extraCategories) || !data.extraCategories.every(name => typeof name === "string" && name.trim())) {
      throw Error("账本结构异常");
    }
    const book = removeLegacySamples(data);
    const ids = new Set();
    for (const row of [...book.entries, ...book.pending]) {
      if (!row || typeof row.id !== "string" || !row.id || ids.has(row.id) ||
          !Number.isSafeInteger(row.fen) || row.fen <= 0 || row.fen > 9999999999 ||
          !["income", "expense"].includes(row.type) || !accounts.includes(row.account) ||
          typeof row.channel !== "string" || !row.channel ||
          typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || shift(row.date, 0) !== row.date ||
          typeof row.time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.time) ||
          (row.category != null && typeof row.category !== "string") ||
          (row.note != null && typeof row.note !== "string")) {
        throw Error("流水字段异常");
      }
      ids.add(row.id);
      // 让汇总、筛选和编辑使用同一个分类值。
      if (!row.category?.trim()) row.category = row.type === "expense" ? "未分类" : "收入";
    }
    return book;
  }

  const api = { today, shift, parseFen, yuan, inPeriod, summary, spendingAnalysis, series, removeLegacySamples, readBook };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else globalThis.Ledger = api;
})();
