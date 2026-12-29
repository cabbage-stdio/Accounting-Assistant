const {test} = require('node:test')
const assert = require('node:assert/strict')
const {parse} = require('../bill-parser.js')
const Book = require('../book.js')
const Balances = require('../balances.js')
const {summary} = require('../ledger.js')

const manual = {id:'manual',date:'2025-06-02',time:'11:50',account:'招商银行',channel:'微信支付',type:'expense',fen:1500,category:'吃饭',note:'午饭 · 手记'}
const wx = '微信支付账单\n交易时间,收/支,金额(元),支付方式,商品,交易单号\n2025-06-02 11:50,支出,15.00,招商银行(0000),校园餐厅,WX1'
const bank = '交易日期,交易时间,交易金额,交易摘要,交易流水号\n2025-06-02,11:51,-15.00,微信支付,BOC1'
test('账单汇总可单独备份，与余额、收支和明细查重隔离，拒绝损坏的月份或金额',async()=>{
  const original = Book.create()
  delete original.statements
  const book = Book.validate(original)
  assert.deepEqual(book.statements,[])
  const report = require('../bill-parser.js').statement(await parse(new File([wx],'虚构.csv')),'a'.repeat(64))
  book.statements.push(report)
  const restored = Book.validate(JSON.parse(JSON.stringify(book)))
  assert.deepEqual(restored.statements,[report])
  assert.equal(Balances.forAccount(restored,'招商银行').fen,0)
  assert.equal((await ingest(restored,wx,'a')).entries.length,1)
  assert.throws(()=>Book.validate({...book,statements:[report,report]}))
  for (const patch of [{month:'2025-13'},{incomeFen:-1},{expenseFen:1.1},{expenseCount:null}]) {
    const bad = structuredClone(report)
    Object.assign(bad.months[0],patch)
    assert.throws(()=>Book.validate({...book,statements:[bad]}))
  }
})
test('每日导入保留同额独立交易，跳过中性和失败行，重开后各账户余额、差额与更新时间均不变',async()=>{
  const book = Book.create(), hash = 'a'.repeat(64)
  book.checkpoints = ['08:00','12:00'].map(time=>({id:time,account:'零钱通',date:manual.date,time,fen:9000}))
  const before = Book.accounts.map(a=>Balances.forAccount(book,a))
  const csv = '微信支付账单\n交易时间,收/支,金额(元),支付方式,商品,交易单号,当前状态\n'+[
    '11:50,支出,15.00,零钱通,午餐,WX1,支付成功','11:50,支出,15.00,零钱通,午餐,WX2,支付成功',
    '16:00,支出,0.01,招商银行,车票,WX3,支付成功','17:00,收入,80,/,群收款,WX4,已收钱',
    '18:00,/,80,零钱,提现,WX5,交易成功','19:00,支出,1,零钱,零食,WX6,交易关闭'
  ].map(row=>manual.date+' '+row).join('\n')
  const parsed = await parse(new File([csv],'sample.csv'))
  const {entries,pending,batch} = Book.directImport(book,parsed,hash)
  assert.equal(entries.length,4)
  assert.ok(entries.every(r=>r.statsOnly && r.date===manual.date))
  assert.equal(pending.length,0)
  assert.deepEqual(summary(entries),{incomeFen:8000,expenseFen:3001,byCategory:{吃饭:3000,交通:1}})
  book.entries.push(...entries)
  book.imports.push(batch)
  const restored = Book.validate(JSON.parse(JSON.stringify(book)))
  assert.deepEqual(Book.accounts.map(a=>Balances.forAccount(restored,a)),before)
  assert.deepEqual(Balances.checkpoint(restored,{...manual,account:'零钱通'}).countedIds,[])
  assert.equal(Book.directImport(restored,parsed,hash).skipped,4)
  assert.equal((await ingest(restored,wx,'f')).skipped,1)
  assert.throws(()=>Book.validate({...book,entries:[{...entries[0],statsOnly:'yes'}]}))
})

test('补记和导入疑似重合时保留待核对，不重复统计或改余额',async()=>{
  const book = Book.create()
  book.entries.push({...manual})
  const parsed = await parse(new File([wx],'sample.csv'))
  const plan = Book.directImport(book,parsed,'d'.repeat(64))
  assert.equal(plan.entries.length,0)
  assert.equal(plan.pending[0].statsOnly,true)
  book.pending.push(...plan.pending)
  book.imports.push(plan.batch)
  assert.equal(Book.directImport(book,parsed,plan.batch.hash).skipped,1)
  assert.equal(Balances.forAccount(Book.validate(book),'招商银行').fen,-1500)
})

async function ingest(book,text,hash) {
  const parsed = await parse(new File([text],'sample.csv'))
  const account = parsed.source==='微信支付'?'微信零钱':'招商银行'
  const plan = Book.preview(book,parsed,{source:parsed.source,account,hash:hash.repeat(64),through:''})
  const {entries,pending,batch} = plan
  if (entries.length||pending.length) {
    book.entries.push(...entries)
    book.pending.push(...pending)
    book.imports.push(batch)
  }
  Book.validate(book)
  return plan
}

test('A2 · 手记与微信和银行卡导入顺序无关，关联不覆盖备注和分类，重复文件和同号流水均跳过',async()=>{
  for (const files of [[wx,bank],[bank,wx]]) {
    const book = Book.create()
    book.entries.push({...manual})
    for (const [i,text] of files.entries()) {
      const {pending} = await ingest(book,text,String(i))
      assert.equal(pending.length,1)
      assert.equal(pending[0].account,'招商银行')
      Book.resolve(book,pending[0].id,manual.id)
      assert.equal((await ingest(book,text,String(i))).skipped,1)
      assert.equal((await ingest(book,text+'\n',String(i+2))).skipped,1)
    }
    assert.ok(book.imports.every(batch=>batch.links[0][1]===manual.id))
    assert.deepEqual(book.entries,[manual])
    assert.equal(Balances.forAccount(book,'招商银行').fen,-1500)
    assert.equal(Balances.forAccount(book,'微信零钱').fen,0)
    assert.equal(summary(book.entries).expenseFen,1500)
  }
})

test('A3 · 同日同额先待核对，独立购买可分别计入，恢复后仍能查重',async()=>{
  const book = Book.create()
  book.entries.push({...manual})
  await ingest(book,bank,'a')
  assert.equal(summary(book.entries).expenseFen,1500)
  const [row] = book.pending
  assert.equal(row.fen,1500)
  Book.resolve(book,row.id)
  book.entries.push({...row,category:'学习'})
  const restored = Book.validate(JSON.parse(JSON.stringify(book)))
  assert.deepEqual(summary(restored.entries).byCategory,{吃饭:1500,学习:1500})
  assert.equal((await ingest(restored,bank,'b')).skipped,1)
})

test('同一来源交易号不同的同额交易不合并，明细行错误不按零入账，未知方式不能静默扣掉零钱',async()=>{
  const book = Book.create()
  const plan = await ingest(book,wx+'\n2025-06-02 11:50,支出,15.00,招商银行,校园餐厅,WX2\n2025-06-03 10:19,支出,abc,零钱,商户,WX3\n2025-06-04 16:00,支出,12,其他银行,商户,WX4','c')
  assert.equal(plan.entries.length,2)
  assert.equal(plan.issues[0].line,5)
  assert.equal(plan.pending.length,1)
  assert.equal(Balances.forAccount(book,'微信零钱').fen,0)
  assert.equal(Balances.forAccount(book,'招商银行').fen,-3000)
  assert.equal(summary(book.entries).byCategory.吃饭,3000)
})

test('旧手记与分类保留，试用导入样本不会出现在本地账本，备份校验失败不做降级',()=>{
  const old = {entries:[manual,{...manual,id:'sample-wx'}],pending:[],extraCategories:['运动'],account:'现金',channel:'现金',imported:true}
  const book = Book.validate(old,true)
  assert.deepEqual(book.entries,[manual])
  assert.deepEqual(book.extraCategories,['运动'])
  assert.throws(()=>Book.validate({...book,version:2},true))
  assert.throws(()=>Book.validate({...book,transfers:null}))
  assert.throws(()=>Book.validate({...book,imports:[{}]}))
})

test('不同卡内容相同的文件需要核对，不能直接丢弃；同一交易号与原始金额冲突也须核对',async()=>{
  const book = Book.create()
  await ingest(book,bank,'a')
  const parsed = await parse(new File([bank],'另一张卡.csv'))
  const other = Book.preview(book,parsed,{source:'银行卡',account:'中国银行',hash:'a'.repeat(64),through:''})
  assert.equal(other.pending.length,1)
  assert.equal(other.skipped,0)
  assert.equal((await ingest(book,bank.replace('15.00','17.00'),'b')).pending.length,1)
})

test('无法确认对应存款账户的零钱通和信用卡都先核对',async()=>{
  const book = Book.create()
  for (const [index,method] of ['零钱通','招商银行信用卡(0000)'].entries()) {
    const result = await ingest(book,wx.replace('招商银行(0000)',method).replace('WX1','w'+index),String(index))
    assert.equal(result.pending.length,1)
    assert.equal(result.entries.length,0)
  }
})

const groupBill = '微信支付账单\n交易时间,交易类型,收/支,金额,支付方式,商品,交易单号\n'+
  '2025-06-30 11:30,商户消费,支出,15,零钱通,午餐,X1\n'+
  '2025-06-30 11:35,群收款,支出,15,零钱通,晚餐,X2\n'+
  '2025-07-01 10:05,群收款,收入,5,/,活动,X3\n'+
  '2025-07-01 11:30,转账,收入,10,/,转账,X4\n'+
  '2025-07-01 12:00,退款,收入,3,零钱通,退款,X5\n'+
  '2025-07-01 12:01,商户消费,支出,4,零钱通,超市,'

test('微信分组只处理唯一疑点为账户且有凭据的明细，选定前保持待核对',async()=>{
  const book = Book.create()
  const plan = await ingest(book,groupBill,'a')
  assert.equal(plan.pending.length,6)
  const groups = Book.reviewGroups(book,book.pending)
  assert.deepEqual(groups.map(g=>[g.key,g.rows.length]),[['fund',2],['collection',1]])
  assert.equal(Book.reviewChoice(book,plan.pending,'').entries.length,0)
  const first = Book.reviewChoice(book,groups[0].rows,'零钱通')
  assert.equal(first.entries.length,2)
  const income = Book.reviewChoice(book,groups[1].rows,'微信零钱')
  const moved = [...first.entries,...income.entries]
  assert.ok(moved.every(r=>!r.reason && r.channel==='微信支付'))
  assert.deepEqual(summary(moved),{incomeFen:500,expenseFen:3000,byCategory:{吃饭:3000}})
  assert.equal(book.entries.length,0)
  book.entries.push(...moved)
  book.pending = book.pending.filter(r=>!moved.some(m=>m.id===r.id))
  assert.equal(Balances.forAccount(book,'零钱通').fen,-3000)
  assert.equal(Balances.forAccount(book,'微信零钱').fen,500)
  assert.equal((await ingest(book,groupBill,'b')).skipped,5)
  assert.equal((await ingest(book,groupBill,'a')).skipped,6)
})

test('已有待核对可按原凭据确认，补记、另一侧互转和凭据丢失会阻止批处理',async()=>{
  const book = Book.create()
  await ingest(book,groupBill,'c')
  for (const row of book.pending) delete row.wxGroup
  const groups = Book.reviewGroups(book,book.pending)
  assert.deepEqual(groups.map(g=>g.key),['fund','receipt'])
  const rows = groups[0].rows
  book.entries.push({...manual,date:rows[0].date})
  assert.equal(Book.reviewChoice(book,rows,'零钱通').entries.length,0)
  book.entries = []
  book.transfers.push({id:'t',date:rows[0].date,time:'11:30',fen:1500,from:'零钱通',to:'微信零钱',note:''})
  assert.equal(Book.reviewChoice(book,rows,'零钱通').entries.length,0)
  assert.equal(Book.reviewChoice(book,rows,'微信零钱').entries.length,2)
  book.imports = []
  assert.equal(Book.reviewGroups(book,book.pending).length,0)
})

test('预览、取消和调整勾选只影响本次选择，未选记录及其查重凭据均不写入',async()=>{
  const book = Book.create()
  const original = structuredClone(book)
  const parsed = await parse(new File([wx+'\n2025-06-03 13:05,收入,3.00,零钱,入账,WX2\n2025-06-03 16:05,支出,12,其他银行,商户,WX3'],'账单.csv'))
  const params = {source:'微信支付',account:'微信零钱',hash:'a'.repeat(64),through:'2025-06-04'}
  const plan = Book.preview(book,parsed,params)
  const before = structuredClone(plan)
  assert.deepEqual(Book.selectImport(plan,new Set()),{entries:[],pending:[],batch:null})
  const selected = Book.selectImport(plan,new Set([plan.entries[1].id,plan.pending[0].id]))
  assert.deepEqual(selected.entries,[plan.entries[1]])
  assert.deepEqual(selected.pending,plan.pending)
  assert.equal(selected.batch.partial,true)
  assert.equal(selected.batch.through,'')
  assert.deepEqual(selected.batch.links,plan.batch.links.slice(1))
  assert.deepEqual(plan,before)
  assert.deepEqual(book,original)
  book.entries.push(...selected.entries)
  book.pending.push(...selected.pending)
  book.imports.push(selected.batch)
  Book.resolve(book,selected.pending[0].id)
  const retry = Book.preview(Book.validate(book),parsed,params)
  assert.equal(retry.skipped,2)
  assert.deepEqual(retry.duplicates.map(r=>r.line),[4,5])
  assert.ok(retry.duplicates.every(r=>r.reason && r.date && r.time && r.fen && r.account && r.channel && r.type && r.category && r.note))
  assert.deepEqual(retry.entries.map(r=>r.line),[3])
  assert.deepEqual(retry.pending,[])
  const complete = Book.selectImport(retry,new Set([retry.entries[0].id]))
  assert.equal(complete.batch.through,params.through)
  book.imports.push(complete.batch)
  assert.equal(Book.preview(book,parsed,params).duplicates.length,3)
})

test('部分导入无交易号账单只跳过已选行，同额独立流水和其他账户仍可检查',async()=>{
  const book = Book.create()
  const parsed = await parse(new File(['交易日期,交易时间,交易金额,交易摘要\n2025-06-02,11:20,-15,买书\n2025-06-02,11:20,-15,午餐'],'账单.csv'))
  const params = {source:'银行卡',account:'招商银行',hash:'b'.repeat(64),through:'2025-06-03'}
  const first = Book.preview(book,parsed,params)
  const {entries,batch} = Book.selectImport(first,new Set([first.entries[0].id]))
  book.entries.push(...entries)
  book.imports.push(batch)
  const retry = Book.preview(book,parsed,params)
  assert.deepEqual(retry.duplicates.map(r=>r.note),['买书'])
  assert.deepEqual(retry.pending.map(r=>r.note),['午餐'])
  assert.doesNotMatch(retry.pending[0].reason,/其他来源或账户/)
  const other = Book.preview(book,parsed,{...params,account:'中国银行'})
  assert.equal(other.skipped,0)
  assert.equal(other.pending.length,2)
  assert.ok(other.pending.every(r=>r.reason.includes('其他来源或账户')))
})

test('旧版全文件凭据仍可识别，解析错误时全选也不更新截止日',async()=>{
  const book = Book.create()
  const parsed = await parse(new File([bank+'\n2025-06-02,13:00,abc,商户,BOC2'],'账单.csv'))
  const params = {source:'银行卡',account:'招商银行',hash:'c'.repeat(64),through:'2025-06-05'}
  const plan = Book.preview(book,parsed,params)
  assert.equal(Book.selectImport(plan,new Set([plan.entries[0].id])).batch.through,'')
  book.imports.push({...params,links:[]})
  const retry = Book.preview(Book.validate(book),parsed,params)
  assert.equal(retry.issues.length,1)
  assert.equal(retry.skipped,1)
  assert.equal(retry.duplicates[0].line,2)
  assert.equal(retry.duplicates[0].fen,1500)
})
