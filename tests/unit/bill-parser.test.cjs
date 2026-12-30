const assert = require('node:assert/strict')
const test = require('node:test')
const {parse,statement,totals} = require('../../src/import/bill-parser.js')
const csv = data=>parse(new File([data],'账单.csv'))

test('微信表头前的说明与账单截止日，处理 UTF-8 BOM、换行备注及千位金额',async()=>{
  const result = await csv('\uFEFF微信支付账单明细\r\n起始时间：[2025-03-01 00:00:00] 终止时间：[2025-03-31 23:59:59]\r\n' +
    '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注,\r\n' +
    '2025-03-05 11:12:13,商户消费,食堂,饭,支出,"¥1,234.56",招商银行(0000),支付成功,004030201\t,000,"包含,逗号\n和""引号""",\r\n'+
    '2025-03-06 11:13:22,转账,甲,/,支出,￥23.80,零钱,对方已收钱,000003,/,/,')
  assert.equal(result.source,'微信支付')
  assert.equal(result.through,'2025-03-31')
  assert.deepEqual(result.errors,[])
  assert.deepEqual(result.rows[0],{
    line:4,date:'2025-03-05',time:'11:12',type:'expense',fen:123456,
    externalId:'004030201',method:'招商银行(0000)',note:'食堂 · 饭 · 包含,逗号\n和"引号"',category:'商户消费',reason:''
  })
  assert.equal(result.rows[1].line,6)
  assert.match(result.rows[1].reason,/待确认/)
})

test('支付宝 GB18030 交易号按文本保留，末笔日期不代表覆盖时间',async()=>{
  // 虚构交易：食堂午饭，金额 12.59 元。固定 GB18030 字节，测试不依赖转码库。
  const bytes = Buffer.from('1qe4trGmvbvS18P3z7gNCr270tfKsbzkLL270te31sDgLL270te21Le9LMnMxrfLtcP3LMrVL9anLL3wtu4sytUvuLa/7re9yr0svbvS19e0zKwsvbvS17aptaW6xQ0KMjAyNS0wMy0wNCAxMjozNDo1NiyyzdL7w8DKsyzKs8zDLM7nt7ks1qez9iwxMi41OSzVy7un0+C27iy9u9LXs8m5piw0MDAwMDAwMDAwMDAwMDAwMDAwMTIzNDU2CQ==','base64')
  const result = await csv(bytes)
  assert.equal(result.source,'支付宝')
  assert.equal(result.through,'')
  assert.deepEqual(result.errors,[])
  assert.deepEqual(result.rows[0],{
    line:3,date:'2025-03-04',time:'12:34',type:'expense',fen:1259,
    externalId:'4000000000000000000123456',method:'账户余额',note:'食堂 · 午饭',category:'餐饮美食',reason:''
  })
})

test('银行借贷双列、正负号、分列时间、币种及方向冲突',async()=>{
  const result = await csv('交易时间,交易日期,贷方发生额,借方发生额,摘要,币种\n' +
    '101030,20250302,100,0,工资,人民币\n' +
    '9:41,2025/03/03,-,0.01,公交,CNY\n' +
    '12:00,20250303,1,2,,CNY\n12:00,20250303,,5,,USD')
  assert.equal(result.source,'银行卡')
  assert.deepEqual(result.rows.map(r=>[r.type,r.date,r.time,r.fen,r.reason]),[
    ['income','2025-03-02','10:10',10000,''],['expense','2025-03-03','09:41',1,'']
  ])
  assert.deepEqual(result.errors.map(e=>e.line),[4,5])
  const signed = await csv('交易日期,交易金额（元）,借贷标志\n2025-03-01,-6.50,\n2025-03-02,+0.02,\n2025-03-03,0.01,\n2025-03-04,-5,贷')
  assert.deepEqual(signed.rows.map(r=>[r.type,r.fen,r.dateOnly,!!r.reason]),[
    ['expense',650,true,false],['income',2,true,false],['expense',1,true,true],['income',500,true,true]
  ])
})

test('通用文件不猜重复或未决状态，坏行不影响其余行且无原始值泄漏',async()=>{
  const result = await csv('交易时间,收支,金额,支付方式,分类,备注,交易单号,状态\n'+
    '2025-02-28,支出,0.10,现金,吃饭,,,\n2025-02-28,支出,0.10,现金,吃饭,,,\n'+
    '2025-02-28,收入,5.60,,,,,退款成功\n2025-02-28,支出,5.60,,,,,交易关闭\n'+
    '2025-02-29,收入,5,,,,,\n2025-02-20,支出,不能打印的值,,,,,\n'+
    '2025-02-28 24:10,收入,5,,,,,\n2025-02-28,支出,5.001,,,,,\n2025-02-28,收入,0,,,,,')
  assert.equal(result.source,'通用')
  assert.deepEqual(result.rows.map(r=>[r.fen,!!r.reason]),[[10,false],[10,false],[560,true],[560,true]])
  assert.deepEqual(result.errors.map(e=>e.line),[6,7,8,9,10])
  assert.doesNotMatch(JSON.stringify(result.errors),/不能打印的值/)
})

test('缺少必填列、重名、引号损坏、错误文件扩展及大小明确提示',async()=>{
  for (const text of ['金额,分类\n12,学习','交易日期,账户\n20250304,现金','交易日期,金额,金额\n20250304,5,2','日期,金额\n20250304,"3']) {
    const result = await csv(text)
    assert.equal(result.rows.length,0)
    assert.equal(result.errors[0].line,0)
  }
  assert.match((await parse(new File(['text'],'旧版.xls'))).errors[0].message,/CSV/)
  assert.match((await parse({size:17*1024*1024})).errors[0].message,/16/)
})

test('不把漏引号的千位金额当作 1 元，组合扣款和占位符方向留待核对',async()=>{
  const result = await csv('交易日期,收支,金额,支付方式,备注,\n'+
    '2025-01-01,支出,1,200,现金,买书,\n2025-01-02,支出,12,零钱+招商银行,,\n2025-01-03,-,8,零钱,,')
  assert.deepEqual(result.errors.map(e=>e.line),[2])
  assert.deepEqual(result.rows.map(r=>[r.fen,!!r.reason]),[[1200,true],[800,true]])
})

test('原件按日和月汇总零钱通、群收款、转账和退款，不保存单笔内容',async()=>{
  const parsed = await csv('微信支付账单\n交易时间,交易类型,收/支,金额,支付方式,商品,当前状态,交易单号\n'+
    '2025-02-01 09:01,群收款,收入,7.05,/,活动,已收款,PRIVATE1\n'+
    '2025-01-31 12:02,商户消费,支出,0.10,零钱通,午餐,支付成功,PRIVATE2\n'+
    '2025-01-31 12:02,商户消费,支出,0.20,零钱通,午餐,支付成功,PRIVATE3\n'+
    '2025-02-04 00:01,转账,支出,10,零钱,转账,对方已收钱,PRIVATE4\n'+
    '2025-02-01 09:00,退款,收入,0.01,零钱通,退款,退款成功,PRIVATE5\n'+
    '2025-02-02 09:00,零钱通转入,/,50,零钱,充值,已完成,PRIVATE6\n'+
    '2025-02-02 09:01,商户消费,支出,66,零钱,饭,交易关闭,PRIVATE7')
  assert.deepEqual(parsed.errors,[])
  const before = structuredClone(parsed)
  const hash = 'a'.repeat(64)
  const report = statement(parsed,hash)
  assert.deepEqual(report,{hash,source:'微信支付',start:'2025-01-31',end:'2025-02-04',months:[
    {month:'2025-01',incomeFen:0,expenseFen:30,incomeCount:0,expenseCount:2,neutralCount:0,failedCount:0,unknownCount:0},
    {month:'2025-02',incomeFen:706,expenseFen:1000,incomeCount:2,expenseCount:1,neutralCount:1,failedCount:1,unknownCount:0}
  ],days:[
    {date:'2025-01-31',incomeFen:0,expenseFen:30,incomeCount:0,expenseCount:2,neutralCount:0,failedCount:0,unknownCount:0},
    {date:'2025-02-01',incomeFen:706,expenseFen:0,incomeCount:2,expenseCount:0,neutralCount:0,failedCount:0,unknownCount:0},
    {date:'2025-02-02',incomeFen:0,expenseFen:0,incomeCount:0,expenseCount:0,neutralCount:1,failedCount:1,unknownCount:0},
    {date:'2025-02-04',incomeFen:0,expenseFen:1000,incomeCount:0,expenseCount:1,neutralCount:0,failedCount:0,unknownCount:0}
  ]})
  assert.deepEqual(totals(report.days),totals(report.months))
  assert.deepEqual(totals(report.months),{incomeFen:706,expenseFen:1030,incomeCount:2,expenseCount:3,neutralCount:1,failedCount:1,unknownCount:0})
  assert.deepEqual(parsed,before)
})

test('兼容仅有月份的旧汇总，拒绝日期错乱、非法数值和每日合计与月份不符的备份',async()=>{
  const Book = require('../../src/domain/book.js')
  const parsed = await csv('交易日期,收支,金额\n2024-02-28,收入,5\n2024-02-29,支出,1\n2024-03-01,,8')
  const report = statement(parsed,'d'.repeat(64))
  const {days,...legacy} = report
  const restore = entry=>Book.validate({...Book.create(),statements:[entry]}).statements[0]
  assert.deepEqual(restore(legacy),legacy)
  assert.deepEqual(restore(report),report)
  for (const invalid of [
    null,[],days.slice(1),days.slice(0,-1),[days[1],days[0],days[2]],
    ...['2024-02-28','2024-02-30','2024-04-01'].map(date=>[days[0],{...days[1],date},days[2]]),
    ...[NaN,-1,1.2,'0',null,Number.MAX_SAFE_INTEGER+1].map(n=>[{...days[0],expenseFen:n},...days.slice(1)])
  ]) assert.throws(()=>restore({...report,days:invalid}))
  for (const key of Object.keys(totals(days))) {
    assert.throws(()=>restore({...report,days:[{...days[0],[key]:days[0][key]+1},...days.slice(1)]}))
  }
})

test('中性、未支付、方向冲突和无方向金额不参与收支，逐笔待核对原因仍可用',async()=>{
  const parsed = await csv('交易日期,收支,金额,分类,状态\n'+
    '2025-01-02,中性交易,30,零钱提现,成功\n2025-01-02,不计收支,+5,退款,已到账\n'+
    '2025-01-02,不计入收支,10,充值,已完成\n2025-01-02,收入,-7,退款,退款成功\n'+
    '2025-01-02,,90,转账,已完成\n2025-01-02,支出,70,消费,支付失败\n'+
    '2025-01-02,支出,5,消费,未支付\n2025-01-02,,+1.11,,\n2025-01-02,,-2.20,,\n'+
    '2025-01-02,支出,not-a-number,,')
  assert.deepEqual(parsed.errors.map(e=>e.line),[11])
  assert.match(parsed.rows[3].reason,/退款/)
  assert.match(parsed.rows[4].reason,/资金流向/)
  assert.deepEqual(totals(statement(parsed,'b'.repeat(64)).months),{
    incomeFen:111,expenseFen:220,incomeCount:1,expenseCount:1,neutralCount:3,failedCount:2,unknownCount:2
  })
})

test('银行借贷方向采用原列，借贷矛盾和负数贷方不参与合计',async()=>{
  const parsed = await csv('交易日期,收支,借方金额,贷方金额,摘要\n'+
    '2025-01-02,,20,,转账\n2025-01-02,,,35,转账\n2025-01-02,收入,10,,退款\n2025-01-02,,,-7,退款')
  assert.deepEqual(totals(statement(parsed,'c'.repeat(64)).months),{
    incomeFen:3500,expenseFen:2000,incomeCount:1,expenseCount:1,neutralCount:0,failedCount:0,unknownCount:2
  })
})
