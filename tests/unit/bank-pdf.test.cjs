const assert = require('node:assert/strict')
const test = require('node:test')
const Book = require('../../src/domain/book.js')
const {parse} = require('../../src/import/bill-parser.js')

function page(number,amount,kind='网上快捷支付') {
  const items = []
  function add(str,x,y,height=9,width=str.length*height) {
    items.push({str,x:x-width/2,y,width,height})
  }
  add('中国银行账本明细清单',400,540,20)
  add('交易日期： 2025-01-01 至 2025-02-28',110,485)
  add('总收入： '+(amount.startsWith('-')?'0.00':amount),550,485)
  add('总支出： '+(amount.startsWith('-')?amount.slice(1):'0.00'),720,485)
  const centers = [65,145,225,332,390,445,495,585,685,769]
  const headers = ['交易卡号/账号','记账日期时间','币种','交易金额','交易类型','交易分类','交易渠道','交易附言及备注','对方卡号/账号','对方账户名称']
  headers.forEach((s,i)=>add(s,centers[i],454))
  const date = number===1?'2025-01-31 23:59:12':'2025-02-01 00:01:09'
  const cells = ['1111******2222',date,'人民币元',amount,kind,'餐饮','银企对接','附言：微信支付-小吃店','3333******4444','测试收款人']
  cells.forEach((s,i)=>add(s,centers[i],441,7,i===3?36:s.length*4))
  add('备注：不可保存的编号',585,432,7)
  add('水印',145,441,12)
  add('页数：',720,39)
  add(number+' / 2',765,39)
  return {width:842,height:595,items:items.reverse()}
}
const sample = ()=>[page(1,'-1,234.56'),page(2,'0.01','网上快捷退款')]
async function read(pages) {
  globalThis.PdfReader = {read:async()=>pages}
  try { return await parse(new File(['test'],'示例.PDF')) }
  finally { delete globalThis.PdfReader }
}

test('中国银行 PDF 逐页校验，跨月区分正负、退款和支付渠道，保留原页位置',async()=>{
  const parsed = await read(sample())
  assert.deepEqual(parsed.errors,[])
  assert.equal(parsed.account,'中国银行')
  assert.equal(parsed.source,'银行卡')
  assert.equal(parsed.through,'')
  assert.deepEqual(parsed.rows.map(r=>[r.page,r.line,r.date,r.time,r.fen,r.type]),[
    [1,1,'2025-01-31','23:59',123456,'expense'],[2,2,'2025-02-01','00:01',1,'income']
  ])
  assert.doesNotMatch(JSON.stringify(parsed),/1111|3333|测试收款人|不可保存/)
  const plan = Book.preview(Book.create(),parsed,{source:parsed.source,account:parsed.account,through:'',hash:'a'.repeat(64)})
  assert.equal(plan.entries.length,1)
  assert.equal(plan.entries[0].account,'中国银行')
  assert.equal(plan.entries[0].channel,'微信支付')
  assert.equal(plan.entries[0].category,'吃饭')
  assert.match(plan.pending[0].reason,/退款/)
  const direct = Book.directImport(Book.create(),parsed,'a'.repeat(64))
  assert.deepEqual(direct.entries.map(r=>[r.type,r.fen]),[['expense',123456],['income',1]])
  assert.ok(direct.entries.every(r=>r.statsOnly && r.account==='中国银行'))
})

test('PDF 部分导入按文件和全局行号查重，手记或微信同日同额保留待核对',async()=>{
  const parsed = await read(sample())
  const book = Book.create()
  const preview = ()=>Book.preview(book,parsed,{source:'银行卡',account:parsed.account,through:'',hash:'b'.repeat(64)})
  const first = preview()
  const selected = Book.selectImport(first,new Set([first.entries[0].id]))
  book.imports.push(selected.batch)
  book.entries.push(...selected.entries)
  assert.equal(preview().skipped,1)
  assert.equal(preview().pending[0].line,2)
  book.imports = []
  book.entries[0].source = '微信支付'
  assert.match(preview().pending[0].reason,/可能重复/)
})

test('缺页、错页、异币、混卡、错位、日期或合计有误时整份拒绝，不返回半份账单',async()=>{
  for (const [from,to,reason] of [
    ['2 / 2','1 / 2',/页码/],['人民币元','美元',/人民币/],
    ['1111******2222','9999******8888',/多张|多个/],
    ['0.01','0.02',/合计/],['总收入： 0.01','总收入： 0.00',/合计/],
    ['记账日期时间','其他表头',/表头/],['2025-02-01 00:01:09','2025-02-30 00:01:09',/日期/],
    ['0.01','',/金额/],['0.01','-0.01',/合计/]
  ]) {
    const pages = sample()
    pages[1].items.find(a=>a.str===from).str = to
    const result = await read(pages)
    assert.equal(result.rows.length,0)
    assert.match(result.errors[0].message,/第 2 页/)
    assert.match(result.errors[0].message,reason)
  }
  assert.match((await read(sample().slice(0,1))).errors[0].message,/页码/)
  assert.match((await read([{items:[]}])).errors[0].message,/中国银行/)
})
