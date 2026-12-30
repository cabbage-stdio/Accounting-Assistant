const { shift } = require('../src/domain/ledger.js')

// 固定演示日期即可复现同一份虚构账本。支付渠道和实际账户分别保存。
function demoEntries(anchor) {
  const entries = [];
  const wechat = ["微信零钱", "微信支付"];
  const alipay = ["支付宝余额", "支付宝"];
  const card = ["招商银行", "微信支付"];
  const recent = [
    ["吃饭", "晚餐", 2100, wechat],
    ["网购", "淘宝购物", 7000, alipay],
    ["娱乐", "电影票", 3300, card],
    ["学习", "资料打印", 800, wechat],
    ["网购", "日用品", 4500, alipay],
    ["吃饭", "晚餐", 1800, wechat]
  ];
  const extras = [
    ["网购", "宿舍用品", 8400, alipay],
    ["娱乐", "电影票", 3900, wechat],
    ["学习", "教材", 2800, card],
    ["网购", "运动用品", 10600, alipay],
    ["其他", "理发", 3200, ["现金", "现金"]],
    ["学习", "书店购书", 5600, card]
  ];
  for (let offset = 0; offset < 365; offset++) {
    const date = shift(anchor, -offset);
    function add(time, category, note, fen, [account, channel]) {
      const type = category === "收入" ? "income" : "expense";
      entries.push({ id: `demo-${date}-${time}`, date, time, type, category, note, fen, account, channel });
    }

    if (!offset) {
      add("18:20", "吃饭", "食堂晚饭", 1300, wechat);
      add("15:40", "网购", "淘宝购物", 3950, alipay);
      add("12:10", "吃饭", "食堂午饭", 1200, wechat);
      add("08:10", "交通", "广州地铁", 400, alipay);
      continue;
    }
    if (offset <= recent.length) {
      add("18:30", ...recent[offset - 1]);
      add("12:08", "吃饭", "食堂午饭", [1400, 1600, 1300, 1300, 1300, 1400][offset - 1], wechat);
    } else {
      add("18:16", "吃饭", "晚餐", [1300, 1700, 1500, 1800][offset % 4], alipay);
      if (offset % 3 === 0) add("16:32", ...extras[(offset / 3) % extras.length]);
      add("12:05", "吃饭", "食堂午饭", [1200, 1400, 1600, 1300, 1500][offset % 5], wechat);
      if (offset % 2 === 0) add("08:15", "交通", "广州地铁", 400, alipay);
    }
    if (date.endsWith("-01")) add("07:30", "收入", "生活费", 250000, ["中国银行", "银行卡"]);
  }
  return entries;
}

module.exports = { demoEntries }
