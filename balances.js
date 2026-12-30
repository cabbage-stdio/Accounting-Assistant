(() => {
  "use strict";

  const { shift } = typeof module !== "undefined" && module.exports ? require("./ledger.js") : globalThis.Ledger;
  const stamp = item => item.date + "T" + item.time;
  const validId = id => typeof id === "string" && id.trim().length > 0;

  // 先由 Ledger.readBook 校验收支。旧账本没有核对与转账记录，显式损坏的字段不能当作空数组。
  function validate(book, accountNames) {
    if (!Object.hasOwn(book, "checkpoints")) book.checkpoints = [];
    if (!Object.hasOwn(book, "transfers")) book.transfers = [];
    if (!Array.isArray(book.checkpoints) || !Array.isArray(book.transfers)) throw Error("账户记录异常");
    const ids = new Set([...book.entries, ...(book.pending || [])].map(row => row.id));
    function check(row) {
      if (!row || !validId(row.id) || ids.has(row.id) ||
          !Number.isSafeInteger(row.fen) || Math.abs(row.fen) > 9999999999 ||
          typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || shift(row.date, 0) !== row.date ||
          typeof row.time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.time)) {
        throw Error("账户记录字段异常");
      }
      ids.add(row.id);
    }
    for (const point of book.checkpoints) {
      check(point);
      const counted = point.countedIds;
      if (!accountNames.includes(point.account) || (counted !== undefined &&
          (!Array.isArray(counted) || !counted.every(validId) || new Set(counted).size !== counted.length))) {
        throw Error("余额核对记录异常");
      }
    }
    for (const row of book.transfers) {
      check(row);
      if (row.fen <= 0 || row.from === row.to || !accountNames.includes(row.from) ||
          !accountNames.includes(row.to) || typeof row.note !== "string") {
        throw Error("转账记录异常");
      }
    }
    return book;
  }

  function checkpoint(book, { id, account, date, time, fen }) {
    const countedIds = [];
    const remember = row => {
      if (row.date === date && row.time === time) countedIds.push(row.id);
    };
    for (const row of book.entries) if (!row.statsOnly && row.account === account) remember(row);
    for (const row of book.transfers || []) if (row.from === account || row.to === account) remember(row);
    return { id, account, date, time, fen, countedIds };
  }

  function transfer({ id, from, to, date, time, fen, note = "" }) {
    return { id, from, to, date, time, fen, note };
  }

  function forAccount(book, account, throughId) {
    // 同一分钟多次核对，按追加顺序处理。每笔流水只归到首个已包含它的核对区间。
    const points = (book.checkpoints || []).filter(p => p.account === account)
      .map(point => ({ point, at: stamp(point), counted: point.countedIds && new Set(point.countedIds), deltaFen: 0 }))
      .sort((a, b) => a.at.localeCompare(b.at));
    let last = null;
    let afterFen = 0;
    // 只在打开明细时收集该段，避免按日期再筛一次而漏掉同分钟的先后顺序。
    const interval = throughId && { rows: [], incomeFen: 0, expenseFen: 0, inFen: 0, outFen: 0 };
    function record(row, deltaFen, kind) {
      const at = stamp(row);
      if (!last || at >= stamp(last)) last = row;
      let lo = 0, hi = points.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (points[mid].at < at) lo = mid + 1;
        else hi = mid;
      }
      // 历史账单和没有先后信息的旧核对记录包含该分钟。新手记与转账按核对时已存在的编号判断。
      while (lo < points.length && points[lo].at === at && !row.source &&
             points[lo].counted && !points[lo].counted.has(row.id)) lo++;
      if (lo === points.length) {
        afterFen += deltaFen;
        return;
      }
      points[lo].deltaFen += deltaFen;
      if (interval && points[lo].point.id === throughId) {
        interval.rows.push({ row, kind, deltaFen });
        interval[kind + "Fen"] += row.fen;
      }
    }
    for (const row of book.entries) {
      if (!row.statsOnly && row.account === account) record(row, row.type === "income" ? row.fen : -row.fen, row.type);
    }
    for (const row of book.transfers || []) {
      if (row.from === account) record(row, -row.fen, "out");
      if (row.to === account) record(row, row.fen, "in");
    }

    // 首次录入只建立起点。之后每段独立计算差额，历史补记可消除当段差额，不会再次改变当前余额。
    const differences = [];
    let checkpoint = null;
    for (const { point, deltaFen } of points) {
      if (checkpoint) {
        const expectedFen = checkpoint.fen + deltaFen;
        const fen = point.fen - expectedFen;
        if (point.id === throughId) Object.assign(interval, { from: checkpoint, to: point, expectedFen });
        if (fen) differences.push({ id: point.id, date: point.date, time: point.time, fen });
      }
      checkpoint = point;
    }
    const result = { fen: (checkpoint?.fen ?? 0) + afterFen, checkpoint, differences, last };
    if (interval?.from) result.interval = interval;
    return result;
  }

  const api = { validate, checkpoint, transfer, forAccount };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else globalThis.Balances = api;
})();
