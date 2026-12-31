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

// 招行两页虚构文字层，第一页的对手信息跨行。
function cmbPage(number) {
  const items = [], x = [36,99,156,235,308,418], y = number===1?587:790
  const add = (str,x,y)=>items.push({str,x,y,width:str.length*6,height:10})
  const line = (cells,baseline)=>cells.forEach((text,i)=>add(text,x[i],baseline))
  if (number===1) {
    add('招商银行交易流水',258,780)
    add('2025-01-01 -- 2025-02-28',239,743)
    add('账号：123456789012',261,705)
    add('验证码：TESTCODE',261,630)
  }
  line(['记账日期','货币','交易金额','联机余额','交易摘要','对手信息'],y)
  line(['Date','Currency','Transaction','Balance','Transaction Type','Counter Party'],y-23)
  add('Amount',156,y-29)
  if (number===1) {
    line(['2025-01-31','CNY','-15.00','1,085.00','消费'],y-49)
    add('虚构收款人',418,y-43)
    add('虚构账号',418,y-55)
  } else {
    line(['2025-02-01','CNY','8.00','1,093.00','退款','虚构付款人'],y-49)
    line(['2025-02-01','CNY','-0.01','1,092.99','消费'],y-78)
    add('————————————————————',35,80)
    add('说明',35,70)
  }
  add(number+'/2',540,30)
  return {width:595,height:842,items:items.reverse()}
}

module.exports = { demoEntries, cmbPage }
