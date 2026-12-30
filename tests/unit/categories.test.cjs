const {test} = require('node:test')
const assert = require('node:assert/strict')
const Book = require('../../src/domain/book.js')
const Balances = require('../../src/domain/balances.js')
const {summary} = require('../../src/domain/ledger.js')

const note = '虚构咖啡'
const hash = 'a'.repeat(64)
const parsed = {source:'微信支付',errors:[],rows:[
  {note},{note:note+'分店'},{note,category:'网购'},{note,type:'income'},{note:'甲'.repeat(61)}
].map((row,i)=>({line:i+2,externalId:'WX'+i,date:'2026-06-01',time:'12:00',method:'零钱',fen:101+i,type:'expense',...row}))}
const preview = book=>Book.preview(book,parsed,{source:parsed.source,account:'微信零钱',through:'',hash})

test('记忆仅匹配后续导入的完整备注，不覆盖明确分类、收入或已有记录',()=>{
  const book = Book.create()
  book.extraCategories.push('聚会')
  assert.equal(preview(book).entries[0].category,'吃饭')
  assert.equal(Book.setCategoryRule(book,note,'聚会'),undefined)
  Book.setCategoryRule(book,'甲'.repeat(60),'娱乐')
  const restored = Book.validate(JSON.parse(JSON.stringify(book)))
  for (const result of [preview(restored),Book.directImport(restored,parsed,hash)]) {
    assert.deepEqual(result.entries.map(row=>row.category),['聚会','吃饭','网购','收入','未分类'])
  }
  const {entries,batch} = preview(restored)
  restored.entries.push(...entries)
  restored.imports.push(batch)
  assert.equal(Book.setCategoryRule(restored,note,null,'聚会'),undefined)
  assert.equal(restored.entries[0].category,'聚会')
  assert.equal(preview(restored).duplicates.length,5)
  assert.equal(preview(restored).duplicates[0].category,'吃饭')
})

test('分类记忆拒绝无效类别、空备注、重复记录和过期的变更',()=>{
  const book = Book.create()
  assert.ok(Book.setCategoryRule(book,note,'不存在'))
  assert.ok(Book.setCategoryRule(book,' ','吃饭'))
  Book.setCategoryRule(book,note,'其他')
  assert.ok(Book.setCategoryRule(book,note,'交通'))
  assert.ok(Book.setCategoryRule(book,note,null,'交通'))
  assert.deepEqual(book.categoryRules,[{note,category:'其他'}])
  assert.throws(()=>Book.validate({...book,categoryRules:[...book.categoryRules,...book.categoryRules]}))
})

test('批量改分类仅更新确认过的支出，不改关联、备注、余额、记忆或仅统计标记',()=>{
  const book = Book.create()
  const {entries,batch} = preview(book)
  entries[1].statsOnly = true
  book.entries.push(...entries)
  book.imports.push(batch)
  Book.setCategoryRule(book,note,'学习')
  const before = structuredClone(book)
  const expected = structuredClone(book)
  for (const row of expected.entries.slice(0,2)) row.category = '交通'
  assert.equal(Book.recategorize(book,before.entries.slice(0,2),'交通'),undefined)
  assert.deepEqual(book,expected)
  assert.equal(summary(book.entries).expenseFen,summary(before.entries).expenseFen)
  assert.equal(Balances.forAccount(book,'微信零钱').fen,Balances.forAccount(before,'微信零钱').fen)
  assert.equal(preview(book).duplicates.length,5)
})

test('批量改分类遇到任意一笔变化、移除、收入或目标分类失效时整批拒绝',()=>{
  const book = Book.create()
  book.entries = preview(book).entries
  const [first,second,,income] = structuredClone(book.entries)
  const before = structuredClone(book)
  for (const changed of [{...second,note:'新备注'},{...second,category:'学习'},{...second,id:'已删除'},income]) {
    assert.ok(Book.recategorize(book,[first,changed],'交通'))
    assert.deepEqual(book,before)
  }
  assert.ok(Book.recategorize(book,[first],'已移除'))
  assert.deepEqual(book,before)
})
