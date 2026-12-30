const {test} = require('node:test')
const assert = require('node:assert/strict')
const Book = require('../../src/domain/book.js')
const BookStore = require('../../src/storage/book-store.js')

const key = 'accounting-assistant:preview:1'
const json = (...extraCategories)=>JSON.stringify({...Book.create(),extraCategories})

function storage() {
  const data = new Map()
  return {
    getItem:name=>data.get(name)??null,
    setItem:(name,value)=>{data.set(name,String(value))},
    removeItem:name=>{data.delete(name)}
  }
}
function environment(ledgerStore) {
  const env = {crypto,localStorage:storage(),sessionStorage:storage(),
    navigator:{locks:{request:(_,commit)=>Promise.resolve().then(commit)}}}
  if (ledgerStore) env.chrome = {webview:{hostObjects:{sync:{ledgerStore}}}}
  return env
}

test('在锁内取得最新账本，写入时保留排队期间其他窗口的修改',async()=>{
  const env = environment()
  env.localStorage.setItem(key,json())
  const repo = BookStore.create(env)
  const result = repo.update(draft=>{draft.extraCategories.push('聚会')})
  env.localStorage.setItem(key,json('旅行'))
  const saved = await result
  assert.equal(saved.error,undefined)
  assert.deepEqual(saved.book.extraCategories,['旅行','聚会'])
  assert.deepEqual(JSON.parse(env.localStorage.getItem(key)),saved.book)
})

test('普通写入遇到损坏的浏览器账本或缺失但有历史的桌面账本时停止，不回退到其他存储',async()=>{
  const browser = environment()
  browser.localStorage.setItem(key,'{')
  let writes = 0
  const desktop = environment({Read:()=>'',ReadPrevious:()=>json('历史'),Write:()=>{writes++;return true}})
  desktop.localStorage.setItem(key,json('旧手记'))
  for (const env of [browser,desktop]) {
    const before = env.localStorage.getItem(key)
    let changed = false
    const result = await BookStore.create(env).update(()=>{changed=true})
    assert.ok(result.error)
    assert.equal(changed,false)
    assert.equal(env.localStorage.getItem(key),before)
  }
  assert.equal(writes,0)
})

test('试用账本迁移等锁期间出现正式账本或历史副本时，不能覆盖或重建主文件',async()=>{
  const legacy = JSON.stringify({account:'现金',channel:'现金',extraCategories:['旧手记'],entries:[],pending:[]})
  let disk = '', history = '', writes = 0
  const env = environment({Read:()=>disk,ReadPrevious:()=>history,Write:()=>{writes++;return true}})
  env.localStorage.setItem(key,legacy)
  const repo = BookStore.create(env)
  const current = repo.read()
  assert.equal(current.legacy,legacy)
  const first = repo.migrate(current.legacy)
  disk = json('新账本')
  await first
  assert.equal(writes,0)
  assert.deepEqual(repo.read().book.extraCategories,['新账本'])

  disk = ''
  const second = repo.migrate(repo.read().legacy)
  history = json('历史')
  await assert.rejects(second,/历史版本/)
  assert.equal(writes,0)
  assert.equal(env.localStorage.getItem(key),legacy)
})

test('清空前的临时副本写不进去时，不尝试改写浏览器主账',async()=>{
  const env = environment()
  const backup = json('旅行')
  env.localStorage.setItem(key,backup)
  let writes = 0
  env.localStorage.setItem = ()=>{writes++}
  env.sessionStorage.setItem = ()=>{throw new DOMException('test','QuotaExceededError')}
  const repo = BookStore.create(env)
  const result = await repo.update(()=>({book:Book.create(),backup}))
  assert.ok(result.error)
  assert.equal(writes,0)
  assert.equal(repo.rawBook(),backup)
  assert.equal(repo.previous(),null)
})

test('首次清空主账写入失败时，撤回本次临时副本，避免显示无效恢复入口',async()=>{
  const env = environment()
  const backup = json('旅行')
  env.localStorage.setItem(key,backup)
  env.localStorage.setItem = ()=>{throw new DOMException('test','QuotaExceededError')}
  const repo = BookStore.create(env)
  const result = await repo.update(()=>({book:Book.create(),backup}))
  assert.ok(result.error)
  assert.equal(repo.rawBook(),backup)
  assert.equal(repo.previous(),null)
})

test('业务拒绝和浏览器写入失败都不发布已改动的草稿',async()=>{
  const env = environment()
  env.localStorage.setItem(key,json('旅行'))
  const repo = BookStore.create(env)
  const original = repo.read()
  const rejected = await repo.update(draft=>{draft.extraCategories.pop();return '记录已变化'})
  assert.equal(rejected.error,'记录已变化')
  assert.deepEqual(repo.read(),original)
  env.localStorage.setItem = ()=>{throw new DOMException('test','QuotaExceededError')}
  const failed = await repo.update(draft=>{draft.extraCategories.push('聚会')})
  assert.ok(failed.error)
  for (const result of [rejected,failed]) {
    if (result.book) assert.deepEqual(result.book,original.book)
  }
  assert.deepEqual(repo.read(),original)
})

test('桌面文件比较失败后返回外部修改的最新版本，不自动重复提交',async()=>{
  const original = json('旅行')
  let disk = original
  const expected = []
  const env = environment({Read:()=>disk,ReadPrevious:()=>'',
    Write:raw=>{expected.push(raw);disk=json('旅行','运动');return false}})
  const result = await BookStore.create(env).update(draft=>{draft.extraCategories.push('聚会')})
  assert.ok(result.error)
  assert.deepEqual(expected,[original])
  assert.deepEqual(result.book,JSON.parse(disk))
})

test('桌面文件已写入时，窗口通知失败仍报告成功',async()=>{
  let disk = json(), notices = 0
  const env = environment({Read:()=>disk,ReadPrevious:()=>'',
    Write:(_,next)=>{disk=next;return true}})
  env.localStorage.setItem = ()=>{notices++;throw new DOMException('test','QuotaExceededError')}
  const result = await BookStore.create(env).update(draft=>{draft.extraCategories.push('旅行')})
  assert.equal(notices,1)
  assert.equal(result.error,undefined)
  assert.deepEqual(result.book,JSON.parse(disk))
  assert.deepEqual(result.book.extraCategories,['旅行'])
})

test('旧版读入只升级内存，恢复时比较确认前的原始快照，不能用规范化结果替代',async()=>{
  const env = environment()
  const legacy = {...Book.create(),version:1}
  delete legacy.categoryRules
  const raw = JSON.stringify(legacy)
  env.localStorage.setItem(key,raw)
  const repo = BookStore.create(env)
  const current = repo.read()
  assert.equal(current.raw,raw)
  assert.equal(current.book.version,2)
  assert.equal(env.localStorage.getItem(key),raw)
  const replacement = JSON.parse(json('旅行'))
  env.localStorage.setItem(key,json())
  assert.ok((await repo.restore(replacement,raw)).error)
  assert.equal(env.localStorage.getItem(key),json())
  env.localStorage.setItem(key,raw)
  const saved = await repo.restore(replacement,raw)
  assert.equal(saved.error,undefined)
  assert.deepEqual(repo.read().book,replacement)
})

test('确认过的损坏账本可以恢复，确认期间内容变化则拒绝',async()=>{
  const env = environment()
  const repo = BookStore.create(env)
  env.localStorage.setItem(key,'{')
  assert.ok((await repo.restore(Book.create(),'[')).error)
  assert.equal(env.localStorage.getItem(key),'{')
  const result = await repo.restore(Book.create(),'{')
  assert.equal(result.error,undefined)
  assert.deepEqual(repo.read().book,Book.create())
})

test('排队期间关闭表单，更新和恢复均不执行',async()=>{
  const env = environment()
  env.localStorage.setItem(key,json('旅行'))
  const repo = BookStore.create(env)
  let active = true, changed = false
  const update = repo.update(()=>{changed=true},()=>active)
  const restore = repo.restore(Book.create(),json('旅行'),()=>active)
  active = false
  assert.equal(await update,undefined)
  assert.equal(await restore,undefined)
  assert.equal(changed,false)
  assert.equal(env.localStorage.getItem(key),json('旅行'))
})
