// 相同的虚构账本与编辑操作，只测内存中的解析、校验、修改和序列化。
const assert = require('node:assert/strict')
const Book = require('../../src/domain/book.js')
const BookStore = require('../../src/storage/book-store.js')
const Transactions = require('../../src/domain/transactions.js')

async function compare(count) {
  const book = Book.create()
  for (let i=0;i<count;i++) {
    book.entries.push({id:String(i),date:'2026-06-02',time:'12:00',fen:100+i,type:'expense',
      category:'吃饭',note:'虚构午餐',account:'招商银行',channel:'微信支付'})
  }
  const input = JSON.stringify(book)
  let output
  const repo = BookStore.create({
    navigator:{locks:{request:(_,commit)=>commit()}},
    localStorage:{getItem:()=>input,setItem:(_,value)=>{output=value}}
  })
  const row = book.entries.at(-1)
  const edit = Transactions.entryChange(book,{row})
  const change = draft=>edit(draft,{...row,fen:1234})
  // 1.8 在重读后对账本做完整深拷贝。用相同的校验和业务逻辑隔离这一步的成本。
  function copied() {
    const draft = structuredClone(repo.read().book)
    assert.equal(change(draft),undefined)
    output = JSON.stringify(Book.validate(draft))
  }
  async function current() {
    const result = await repo.update(change)
    assert.equal(result.error,undefined)
  }
  copied()
  const expected = output
  assert.notEqual(expected,input)
  const times = [[],[]]
  for (let i=0;i<9;i++) {
    for (const method of i%2?[1,0]:[0,1]) {
      output = null
      const start = performance.now()
      if (method) await current()
      else copied()
      if (i>=2) times[method].push(performance.now()-start)
      assert.equal(output,expected)
    }
  }
  const [before,after] = times.map(t=>t.sort((a,b)=>a-b)[3].toFixed(1))
  console.log(count+' 笔，单笔编辑中位数（7 次）　整本复制 '+before+' ms　锁内草稿 '+after+' ms')
}

async function main() {
  for (const count of [1000,10000,30000]) await compare(count)
}
main().catch(error=>{console.error(error);process.exitCode=1})
