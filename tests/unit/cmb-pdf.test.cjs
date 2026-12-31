const assert = require('node:assert/strict')
const test = require('node:test')
const {parse,statement} = require('../../src/import/bill-parser.js')
const Book = require('../../src/domain/book.js')
const {forAccount} = require('../../src/domain/balances.js')
const {cmbPage:page} = require('../fixtures.cjs')

async function read(pages=[page(1),page(2)]) {
  globalThis.PdfReader = {read:async()=>pages}
  try { return await parse(new File(['test'],'示例.pdf')) }
  finally { delete globalThis.PdfReader }
}
const hash = 'a'.repeat(64)

test('招行 PDF 跨页按记账日和金额正负汇总，忽略换行对手信息及敏感字段',async()=>{
  const parsed = await read()
  assert.deepEqual(parsed.errors,[])
  assert.deepEqual([parsed.source,parsed.account,parsed.through,parsed.pdfPages],['银行卡','招商银行','',2])
  assert.deepEqual(parsed.rows.map(r=>[r.page,r.position,r.line,r.date,r.type,r.fen,r.note]),[
    [1,1,1,'2025-01-31','expense',1500,'消费'],
    [2,1,2,'2025-02-01','income',800,'退款'],
    [2,2,3,'2025-02-01','expense',1,'消费']
  ])
  assert.ok(parsed.rows.every(r=>r.dateOnly && !r.externalId))
  assert.doesNotMatch(JSON.stringify(parsed),/虚构|123456789012|TESTCODE|1,085|108500/)
  const {months} = statement(parsed,hash)
  assert.deepEqual(months.map(m=>[m.month,m.incomeFen,m.expenseFen]),[['2025-01',0,1500],['2025-02',800,1]])
})

test('招行仅统计不改余额，重导跳过，明细核对保留退款和同额微信流水',async()=>{
  const parsed = await read(), book = Book.create()
  const direct = Book.directImport(book,parsed,hash)
  assert.equal(direct.entries.length,3)
  assert.ok(direct.entries.every(e=>e.statsOnly && e.account==='招商银行'))
  const saved = Book.validate((await Book.prepareImport(direct))(book))
  assert.equal(forAccount(saved,'招商银行').fen,0)
  assert.equal(Book.directImport(saved,parsed,hash).skipped,3)
  book.entries.push({...direct.entries[0],source:'微信支付',channel:'微信支付',statsOnly:false})
  const plan = Book.preview(book,parsed,{source:'银行卡',account:'招商银行',through:'',hash})
  assert.deepEqual(plan.entries.map(e=>e.fen),[1])
  assert.match(plan.pending[0].reason,/可能重复/)
  assert.match(plan.pending[1].reason,/退款/)
})

test('招行 PDF 错页、错列、异币、异常日期或跨页余额差一分时整份拒绝',async()=>{
  for (const [from,to] of [
    ['2/2','1/2'],['交易金额','其他列'],['CNY','USD'],['2025-02-01','2025-02-30'],
    ['2025-02-01','2025-03-01'],['1,093.00',''],['8.00','8.01'],['-0.01','-0.001'],['8.00',null]
  ]) {
    const pages = [page(1),page(2)]
    const item = pages[1].items.find(a=>a.str===from)
    if (to===null) item.x += 35
    else item.str = to
    const result = await read(pages)
    assert.equal(result.rows.length,0,from)
    assert.match(result.errors[0].message,/第 2 页/,from)
  }
  assert.match((await read([page(1)])).errors[0].message,/页码|缺页/)
})

test('招行单页按分核对零余额和负余额，保留核对当日缺少时间的交易',async()=>{
  const single = page(1)
  single.items.find(a=>a.str==='1/2').str = '1/1'
  single.items.find(a=>a.str==='1,085.00').str = '0.00'
  const one = await read([single])
  assert.equal(one.rows.length,1)
  const first = single.items.filter(a=>a.y===538).sort((a,b)=>a.x-b.x)
  const next = ['2025-01-31','CNY','-15.00','-15.00','消费']
  single.items.push(...first.map((a,i)=>({...a,y:500,str:next[i]})))
  const parsed = await read([single])
  assert.deepEqual(parsed.errors,[])
  const book = Book.create()
  const daily = Book.directImport(book,parsed,hash)
  assert.equal(daily.entries.length,1)
  assert.match(daily.pending[0].reason,/同额/)
  book.checkpoints.push({account:'招商银行',date:'2025-01-31',time:'12:00',fen:2000,id:'point'})
  const plan = Book.preview(book,parsed,{source:'银行卡',account:'招商银行',through:'',hash})
  assert.equal(plan.entries.length,0)
  assert.equal(plan.pending.length,2)
  assert.ok(plan.pending.every(row=>row.reason.includes('核对当日交易时间')))
})

test('招行流水不混入第二份账单，明细区出现分隔线不能静默漏行',async()=>{
  for (const extra of [{str:'账号：另一个账户',x:261,y:808},{str:'————————',x:35,y:720}]) {
    const pages = [page(1),page(2)]
    pages[1].items.push({...extra,width:120,height:10})
    const result = await read(pages)
    assert.equal(result.rows.length,0)
    assert.match(result.errors[0].message,/第 2 页/)
    assert.doesNotMatch(result.errors[0].message,/另一个账户/)
  }
})
