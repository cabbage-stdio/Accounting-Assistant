const {test} = require('node:test')
const assert = require('node:assert/strict')
const Book = require('../../src/domain/book.js')
const Balances = require('../../src/domain/balances.js')
const Transactions = require('../../src/domain/transactions.js')

const fields = {date:'2026-06-30',time:'23:59',fen:1500,account:'招商银行',channel:'微信支付',
  type:'expense',category:'吃饭',note:'校园餐厅'}
const imported = {...fields,id:'wx',source:'微信支付',line:3,hasId:true}
const pending = {...imported,id:'bank',source:'银行卡',date:'2026-07-01',time:'00:01',reason:'跨日可能重复'}

test('只提供日期的银行流水核对和编辑时可留空，补填午夜后保留准确时间',()=>{
  const original = Book.create()
  const row = {...pending,time:'00:00',dateOnly:true,hasId:false}
  original.pending.push(row)
  const draft = structuredClone(original)
  const input = {...fields,date:row.date,time:''}
  assert.equal(Transactions.entryChange(original,{pending:row})(draft,input),undefined)
  assert.equal(draft.entries[0].dateOnly,true)
  const edit = Transactions.entryChange(draft,{row:draft.entries[0]})
  const changed = structuredClone(draft)
  assert.equal(edit(changed,{...input,note:'已核对'}),undefined)
  assert.equal(changed.entries[0].dateOnly,true)
  assert.equal(changed.entries[0].time,'00:00')
  assert.equal(edit(draft,{...input,time:'00:00'}),undefined)
  assert.equal(draft.entries[0].dateOnly,undefined)
  assert.equal(draft.entries[0].time,'00:00')
})

test('仅统计核对和修改保留来源及记账方式，不能篡改账户或变成互转',()=>{
  const book = Book.create()
  const row = {...pending,statsOnly:true}
  book.pending.push(row)
  const draft = structuredClone(book)
  assert.ok(Transactions.saveTransfer(draft,{...fields,from:'招商银行',to:'现金'},{pending:row}))
  assert.deepEqual(draft,book)
  const confirm = Transactions.entryChange(book,{pending:row})
  assert.equal(confirm(draft,{...fields,account:'现金'}),undefined)
  const saved = draft.entries[0]
  assert.equal(saved.account,'招商银行')
  assert.equal(saved.statsOnly,true)
  assert.equal(saved.source,'银行卡')
  assert.equal(saved.line,3)
  assert.equal(saved.id,row.id)
  assert.equal(draft.pending.length,0)
  assert.equal(draft.account,book.account)
  const edited = structuredClone(draft)
  assert.equal(Transactions.entryChange(draft,{row:saved})(edited,{...fields,fen:1700,remember:true}),undefined)
  assert.equal(edited.entries[0].fen,1700)
  assert.equal(edited.entries[0].statsOnly,true)
  assert.equal(Balances.forAccount(edited,'招商银行').fen,0)
  assert.equal(edited.categoryRules[0].category,'吃饭')
})

test('补记二次确认只对当前候选生效，另一窗口改了候选则再次提示',()=>{
  const book = Book.create()
  book.entries.push(imported)
  const add = Transactions.entryChange(book)
  const draft = structuredClone(book)
  assert.match(add(draft,fields),/同日/)
  draft.entries[0].note = '修改候选'
  assert.match(add(draft,fields),/同日/)
  assert.equal(draft.entries.length,1)
  assert.equal(add(draft,fields),undefined)
  assert.equal(draft.entries.length,2)
  assert.equal(Balances.forAccount(draft,'招商银行').fen,-3000)
})

test('跨日新增候选和同额互转会拦截过期核对，不相关修改仍允许保存',()=>{
  const book = Book.create()
  book.pending.push(pending)
  const confirm = Transactions.entryChange(book,{pending})
  for (const extra of [
    {entries:[imported]},
    {transfers:[{id:'t',date:pending.date,time:pending.time,fen:1500,from:'招商银行',to:'现金',note:''}]}
  ]) {
    const draft = structuredClone({...book,...extra})
    const before = structuredClone(draft)
    assert.ok(confirm(draft,pending))
    assert.deepEqual(draft,before)
  }
  const next = structuredClone(book)
  next.entries.push({...imported,fen:1000})
  assert.equal(confirm(next,pending),undefined)
  assert.equal(next.entries.length,2)
})

test('修改与删除按原行检查冲突，删除不撤销凭据或改动另一笔',()=>{
  const book = Book.create()
  book.entries.push(imported,{...fields,id:'other'})
  book.imports.push({source:'微信支付',account:'微信零钱',hash:'a'.repeat(64),through:'',
    links:[['wx-id',imported.id,'2026-06-30/expense/1500']]})
  const draft = structuredClone(book)
  const edit = Transactions.entryChange(book,{row:imported})
  assert.equal(edit(draft,{...fields,fen:2000}),undefined)
  assert.equal(edit(draft,fields),Transactions.conflict)
  assert.equal(Transactions.deleteEntry(draft,imported),Transactions.conflict)
  assert.equal(Transactions.deleteEntry(draft,draft.entries[0]),undefined)
  assert.deepEqual(draft.entries,[book.entries[1]])
  assert.deepEqual(draft.imports,book.imports)
})

test('另一窗口修改了关联目标或转账候选时保留原待核对',()=>{
  const book = Book.create()
  book.pending.push(pending)
  book.entries.push(imported)
  const draft = structuredClone(book)
  draft.entries[0].fen = 1700
  assert.equal(Transactions.link(draft,pending,imported),Transactions.conflict)
  assert.deepEqual(draft.pending,book.pending)
  draft.transfers.push({id:'t',date:pending.date,time:'12:01',from:'招商银行',to:'现金',fen:1500,note:''})
  const transfer = {from:'招商银行',to:'现金',fen:1500,date:pending.date,time:pending.time,note:''}
  assert.ok(Transactions.saveTransfer(draft,transfer,{pending,similar:[]}))
  assert.deepEqual(draft.pending,book.pending)
  assert.equal(draft.transfers.length,1)
})
