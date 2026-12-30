(() => {
  'use strict'
  const ledger = typeof module === 'undefined' ? Ledger : require('./ledger.js')
  const balances = typeof module === 'undefined' ? Balances : require('./balances.js')
  const methods = {微信零钱:'微信支付', 零钱通:'微信支付', 支付宝余额:'支付宝', 招商银行:'银行卡', 中国银行:'银行卡', 现金:'现金'}
  const accounts = Object.keys(methods)
  const categories = ['吃饭','网购','交通','娱乐','学习','其他']
  const sources = ['微信支付','支付宝','银行卡','通用']
  function create() {
    return {version:2,entries:[],pending:[],account:'微信零钱',channel:'微信支付',
      extraCategories:[],categoryRules:[],checkpoints:[],transfers:[],imports:[],statements:[]}
  }

  // 原件汇总独立保存，不生成流水、余额或明细查重凭据。
  function validateStatements(statements) {
    const fail = ()=>{throw Error('账单汇总异常')}
    if (!Array.isArray(statements)) fail()
    const date = d=>typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d) && ledger.shift(d,0)===d
    const hashes = new Set()
    const keys = ['incomeFen','expenseFen','incomeCount','expenseCount','neutralCount','failedCount','unknownCount']
    for (const s of statements) {
      if (!s || !sources.includes(s.source) || typeof s.hash!=='string' || !/^[a-f0-9]{64}$/.test(s.hash) ||
          hashes.has(s.hash) || !date(s.start) || !date(s.end) || s.start>s.end ||
          !Array.isArray(s.months) || !s.months.length) fail()
      hashes.add(s.hash)
      let previous = '', total = 0
      for (const m of s.months) {
        if (!m || typeof m.month!=='string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month) || m.month<=previous) fail()
        previous = m.month
        for (const key of keys) {
          const n = m[key]
          if (!Number.isSafeInteger(n) || n<0) fail()
          total += n
        }
      }
      if (!Number.isSafeInteger(total) || s.months[0].month!==s.start.slice(0,7) || previous!==s.end.slice(0,7)) fail()
      // 1.6 只保存月合计。新版逐日核减对应月份，各项都必须恰好归零。
      if (!Object.hasOwn(s,'days')) continue
      if (!Array.isArray(s.days) || s.days[0]?.date!==s.start || s.days.at(-1)?.date!==s.end) fail()
      const remaining = new Map(s.months.map(m=>[m.month,{...m}]))
      let last = ''
      for (const day of s.days) {
        if (!day || !date(day.date) || day.date<=last) fail()
        last = day.date
        const month = remaining.get(last.slice(0,7))
        if (!month) fail()
        for (const key of keys) {
          const n = day[key]
          if (!Number.isSafeInteger(n) || n<0 || n>month[key]) fail()
          month[key] -= n
        }
        if (!(day.incomeCount || day.expenseCount || day.neutralCount || day.failedCount || day.unknownCount)) fail()
      }
      for (const m of remaining.values()) if (keys.some(key=>m[key]!==0)) fail()
    }
  }

  function validate(data,allowPreview = false) {
    const legacy = data.version === undefined && allowPreview
    if (!legacy && (![1,2].includes(data.version) || !Array.isArray(data.checkpoints) ||
        !Array.isArray(data.transfers) || !Array.isArray(data.imports) || Object.hasOwn(data,'anchor'))) {
      throw Error('账本版本或结构不匹配')
    }
    // 1.6 会把仅统计流水计入余额。只在下次保存或导出时落盘新版格式，阻止旧版误读。
    const book = ledger.readBook(data.version===2?data:structuredClone(data),accounts.concat('仅统计'))
    book.version = 2
    if (legacy) {
      // 试用版最后两笔导入样本没有 anchor；它们的固定编号不会由手记产生。
      const keep = row=>!['sample-wx','sample-ali','check0','check1'].includes(row.id)
      book.entries = book.entries.filter(keep)
      book.pending = book.pending.filter(keep)
      book.imports = []
      book.imported = false
    }
    if (!accounts.includes(book.account) || !Object.values(methods).includes(book.channel)) throw Error('账户异常')
    if (!Object.hasOwn(book,'statements')) book.statements = []
    if (!Object.hasOwn(book,'categoryRules')) book.categoryRules = []
    if (!Array.isArray(book.categoryRules)) throw Error('分类记忆异常')
    const notes = new Set()
    for (const rule of book.categoryRules) {
      if (!rule || typeof rule.note!=='string' || !rule.note || rule.note!==rule.note.trim() ||
          rule.note.length>60 || notes.has(rule.note) || !expenseCategory(book,rule.category)) throw Error('分类记忆异常')
      notes.add(rule.note)
    }
    validateStatements(book.statements)
    balances.validate(book,accounts)
    for (const row of [...book.entries,...book.pending,...book.transfers]) {
      if ((row.source!=null && !sources.includes(row.source)) ||
          (row.statsOnly!==undefined && (row.statsOnly!==true || !row.source || row.from)) ||
          (row.dateOnly!==undefined && row.dateOnly!==true) ||
          (row.accountIssue!==undefined && !['confirm','fund','collection'].includes(row.accountIssue)) ||
          (row.account==='仅统计' && !row.statsOnly) ||
          (row.reason!=null && typeof row.reason!=='string') ||
          (row.line!=null && (!Number.isSafeInteger(row.line) || row.line<1))) throw Error('记录异常')
    }
    for (const batch of book.imports) {
      if (!batch || !sources.includes(batch.source) ||
          (!accounts.includes(batch.account) && !(batch.statsOnly && batch.account==='仅统计')) ||
          (batch.statsOnly!==undefined && (batch.statsOnly!==true || batch.through!=='')) ||
          typeof batch.hash!=='string' || !/^[a-f0-9]{64}$/.test(batch.hash) ||
          (batch.undoHash!==undefined && (typeof batch.undoHash!=='string' || !/^[a-f0-9]{64}$/.test(batch.undoHash))) ||
          (batch.partial!==undefined && typeof batch.partial!=='boolean') || (batch.partial && batch.through!=='') ||
          (batch.through!=='' && (typeof batch.through!=='string' || !/^\d{4}-\d\d-\d\d$/.test(batch.through) ||
            ledger.shift(batch.through,0)!==batch.through)) ||
          !Array.isArray(batch.links) || !batch.links.every(pair=>Array.isArray(pair) && pair.length===3 &&
            pair.every(item=>typeof item==='string' && item))) throw Error('导入记录异常')
    }
    return book
  }

  function accountFor(method,source,account) {
    if (source==='银行卡') return account
    if (/信用卡|贷记卡|花呗|白条|零钱通|余额宝|亲属卡|亲情卡/.test(method)) return ''
    if (/招行|招商银行/.test(method)) return '招商银行'
    if (/中行|中国银行/.test(method)) return '中国银行'
    if (/^(?:微信零钱|零钱|微信支付余额)$/.test(method)) return '微信零钱'
    if (/^(?:支付宝余额|账户余额|余额)$/.test(method)) return source==='微信支付'?'微信零钱':'支付宝余额'
    if (method==='现金') return '现金'
    if (!method && source==='通用') return account
    return ''
  }
  function expenseCategory(book,category) {
    return categories.includes(category) || book.extraCategories.includes(category) || category==='未分类'
  }
  function setCategoryRule(book,note,category,previous) {
    if (!note || note!==note.trim() || note.length>60) return '请填写完整备注。'
    const rule = book.categoryRules.find(item=>item.note===note)
    if (rule?.category!==previous) return '分类记忆已变更，请关闭弹窗后重新核对。'
    if (category===null) book.categoryRules = book.categoryRules.filter(item=>item.note!==note)
    else if (!expenseCategory(book,category)) return '分类已变更，请重新选择。'
    else if (rule) rule.category = category
    else book.categoryRules.push({note,category})
  }
  function recategorize(book,originals,category) {
    if (!expenseCategory(book,category)) return '分类已变更，请重新选择。'
    const byId = new Map(book.entries.map(row=>[row.id,row]))
    // 只处理确认时列出的支出。其他窗口新记的流水即使匹配筛选条件也不能纳入本次操作。
    if (originals.some(row=>row.type!=='expense' || JSON.stringify(byId.get(row.id))!==JSON.stringify(row))) {
      return '本批流水已变更，未调整任何分类。请关闭弹窗后重新筛选。'
    }
    for (const row of originals) byId.get(row.id).category = category
  }
  function classify(row,book) {
    if (row.type==='income') return '收入'
    if (expenseCategory(book,row.category)) return row.category
    const note = row.note?.trim()
    const rule = note && book.categoryRules.find(item=>item.note===note)
    if (rule) return rule.category
    const text = (row.category||'')+' '+(row.note||'')
    if (/餐饮|早餐|午餐|晚餐|饭|食堂|外卖|咖啡|奶茶|面馆|餐厅|小吃/.test(text)) return '吃饭'
    if (/交通|地铁|公交|出行|打车|滴滴|铁路|车票|骑行|高铁/.test(text)) return '交通'
    if (/书店|书籍|教材|考试|学费|文印|打印|教育/.test(text)) return '学习'
    if (/电影|游戏|音乐|剧院|演唱会/.test(text)) return '娱乐'
    if (/网购|淘宝|京东|天猫|拼多多|唯品会/.test(text)) return '网购'
    return '未分类'
  }
  const matchKey = (row,date=row.date)=>[date,row.type,row.fen].join('/')
  // 跨日只在午夜前后相距至多五分钟时提示。缺失的时间不能当成零点。
  function adjacentDay(row) {
    if (row.dateOnly || !row.time || (row.time>'00:04' && row.time<'23:55')) return ''
    return ledger.shift(row.date,row.time<'12:00'?-1:1)
  }
  function nearMidnight(row,other) {
    if (other.dateOnly || !other.time || row.source===other.source) return false
    const bank = r=>methods[r.account]==='银行卡' || (r.account==='仅统计' && r.source==='银行卡')
    if (row.account!==other.account && !(bank(row) && bank(other) && [row.account,other.account].includes('仅统计'))) return false
    const minutes = time=>Number(time.slice(0,2))*60+Number(time.slice(3))
    return 1440-Math.abs(minutes(row.time)-minutes(other.time))<=5
  }
  function matches(book,row) {
    const adjacent = adjacentDay(row)
    return book.entries.filter(other=>row.type===other.type && row.fen===other.fen &&
      (row.date===other.date || (other.date===adjacent && nearMidnight(row,other))))
  }
  function matchingTransfers(book,row) {
    return book.transfers.filter(t=>t.date===row.date && t.fen===row.fen &&
      (row.type==='expense'?t.from:t.to)===row.account)
  }
  // 对整页和整批只建一次索引。打开单笔弹窗时再从当前账本取得完整候选。
  function matchIndex(book,includePending=false) {
    const existing = new Map(), transfers = new Set()
    for (const item of includePending?book.entries.concat(book.pending):book.entries) {
      const key = matchKey(item)
      if (!existing.has(key)) existing.set(key,[])
      existing.get(key).push(item)
    }
    for (const t of book.transfers) {
      transfers.add([t.date,'expense',t.fen,t.from].join('/'))
      transfers.add([t.date,'income',t.fen,t.to].join('/'))
    }
    const sameDay = row=>existing.get(matchKey(row))||[]
    function acrossDays(row) {
      const day = adjacentDay(row)
      return !!day && !!existing.get(matchKey(row,day))?.some(other=>nearMidnight(row,other))
    }
    return {sameDay,acrossDays,hasEntry:row=>existing.has(matchKey(row))||acrossDays(row),
      hasTransfer:row=>transfers.has(matchKey(row)+'/'+row.account)}
  }
  function directImport(book,parsed,hash) {
    const {source} = parsed
    const account = parsed.account || (source==='微信支付'?'微信零钱':source==='支付宝'?'支付宝余额':'仅统计')
    // 与原件汇总共用收支口径。中性、失败和方向不明的行不能用核对表单的默认方向入账。
    const rows = parsed.rows.filter(row=>!row.summarySkip)
    return preview(book,{...parsed,rows},{source,account,through:'',hash,statsOnly:true})
  }
  function preview(book,parsed,{source,account,through,hash,statsOnly=false}) {
    const entries = [], pending = [], duplicates = []
    const batch = {source,account,through,hash,links:[]}
    // 按行保留查重凭据，不能把未计收支的行标为已导入。
    if (statsOnly) Object.assign(batch,{statsOnly:true,partial:true})
    const issues = [...parsed.errors]
    const sameFiles = book.imports.filter(old=>old.hash===hash)
    // 旧版按整份文件导入。部分导入时，无交易号的凭据只能在同一来源、账户、文件内按行号匹配。
    const sameAccount = sameFiles.filter(old=>old.source===source && old.account===account)
    const fullFile = sameAccount.some(old=>!old.partial)
    const otherAccount = sameAccount.length!==sameFiles.length
    const importedLines = new Set(sameAccount.flatMap(old=>old.links.map(([key])=>key)))
    const known = new Map()
    function remember(key,facts) {
      if (!known.has(key)) known.set(key,new Set())
      known.get(key).add(facts)
    }
    for (const old of book.imports) {
      for (const [key,,facts] of old.links) remember(key,facts)
    }
    const index = matchIndex(book,true)
    const withinFile = new Set()
    for (const row of parsed.rows) {
      const actual = statsOnly && source==='微信支付' && row.method==='零钱通'?'零钱通':accountFor(row.method,source,account)
      const target = actual||(statsOnly?'仅统计':account)
      const channel = row.channel || (source==='通用'?methods[target]||'通用':source)
      const scope = ['微信支付','支付宝'].includes(source)?account:target
      const key = row.externalId && JSON.stringify([source,scope,row.externalId])
      // 比较原始凭证上的要素，后续用户编辑不能改变查重依据。
      const facts = matchKey(row)
      const receipt = key||hash+'/'+row.line
      const item = {id:crypto.randomUUID(),date:row.date,time:row.time,fen:row.fen,type:row.type,
        account:target,channel,note:(row.note||'').slice(0,60),category:classify(row,book),
        source,line:row.line,hasId:!!key}
      if (statsOnly) item.statsOnly = true
      if (row.dateOnly) item.dateOnly = true
      // 未确定卡号归属时，仅统计不是一个账户。另一个文件的相同交易号必须人工核对。
      const unscoped = scope==='仅统计'
      const repeated = key ? known.get(key)?.has(facts) && (!unscoped || importedLines.has(key)) : importedLines.has(receipt)
      if (fullFile || repeated) {
        const reason = fullFile?'该账单已导入':key?'交易号及收支信息重复':'该行已导入'
        duplicates.push({...item,reason})
        continue
      }
      const reasons = []
      if (otherAccount) reasons.push('相同文件已按其他来源或账户导入')
      if (key && known.has(key)) reasons.push(unscoped?'交易号重复，实际账户待确认':'交易号相同但日期、方向或金额不同')
      if (row.reason && (!statsOnly || row.uncertainId)) reasons.push(row.reason)
      if (!statsOnly && (!actual || (methods[target]!=='银行卡' && methods[target]!==channel))) {
        item.accountIssue = 'confirm'
        const method = row.method?.replace(/\d{4,}/g,'••••').slice(0,24)
        reasons.push('确认实际账户'+(method?'（'+method+'）':''))
      }
      if (!statsOnly && row.dateOnly && book.checkpoints.some(p=>p.account===target && p.date===item.date)) reasons.push('核对当日交易时间')
      const similar = index.sameDay(item)
      if (!otherAccount && similar.some(other=>!key || !other.hasId || other.source!==source || other.account!==target)) {
        reasons.push('已有同日同额流水，可能重复')
      }
      if (index.acrossDays(item)) reasons.push('跨日同额流水，可能重复')
      if (index.hasTransfer(item)) reasons.push('可能是已记的账户互转')
      const instant = matchKey(item)+'/'+item.time+'/'+target
      if (!key && withinFile.has(instant)) reasons.push('同一时间存在同额交易')
      withinFile.add(instant)
      if (key) remember(key,facts)
      batch.links.push([receipt,item.id,facts])
      if (reasons.length) {
        if (item.accountIssue && reasons.length===1 && source==='微信支付' && parsed.source===source && !row.dateOnly) {
          if (row.method==='零钱通' && row.type==='expense') item.accountIssue = 'fund'
          if (row.method==='/' && row.category==='群收款' && row.type==='income') item.accountIssue = 'collection'
        }
        pending.push({...item,reason:reasons.join('，')})
      }
      else entries.push(item)
    }
    return {entries,pending,batch,issues,duplicates,skipped:duplicates.length}
  }
  function reviewKind(row) {
    if (row.statsOnly || row.source!=='微信支付' || row.channel!=='微信支付' || row.account!=='微信零钱' ||
        !row.hasId || row.wxGroup==='single' || !row.line) return ''
    if (row.accountIssue) {
      if (row.type==='expense' && row.accountIssue==='fund') return 'fund'
      if (row.type==='income' && row.accountIssue==='collection') return 'collection'
      return ''
    }
    // 1.7 及更早版本的待核对记录只保存了说明和可选的 wxGroup。
    if (row.type==='expense' && row.reason==='确认实际账户（零钱通）') return 'fund'
    if (row.type==='income' && row.reason==='确认实际账户（/）') return row.wxGroup==='collection'?'collection':'receipt'
    return ''
  }
  function reviewGroups(book,pending,batch) {
    const groups = [
      {key:'fund',label:'零钱通支出',rows:[]},
      {key:'collection',label:'群收款',rows:[]},
      {key:'receipt',label:'微信收款',rows:[]}
    ]
    const candidates = new Map(pending.filter(reviewKind).map(r=>[r.id,r]))
    if (!candidates.size) return []
    // 用原始微信交易号及日期、方向、金额复核。重复或已关联过的凭据不批量处理。
    const seen = new Map(), linked = new Set()
    for (const source of batch?book.imports.concat(batch):book.imports) {
      if (source.source!=='微信支付' || source.account!=='微信零钱') continue
      for (const [key,id,facts] of source.links) {
        if (linked.has(id)) candidates.delete(id)
        linked.add(id)
        if (!key.startsWith('["微信支付","微信零钱","')) continue
        if (seen.has(key)) {
          candidates.delete(seen.get(key))
          candidates.delete(id)
        }
        seen.set(key,id)
        const row = candidates.get(id)
        if (row && matchKey(row)===facts) groups.find(g=>g.key===reviewKind(row)).rows.push(row)
      }
    }
    for (const g of groups) g.rows = g.rows.filter(r=>candidates.has(r.id))
    return groups.filter(g=>g.rows.length)
  }
  function reviewChoice(book,rows,account) {
    const entries = [], pending = []
    if (!['微信零钱','零钱通'].includes(account)) return {entries,pending:rows}
    // 改变扣款账户后，重新检查原账户下看不到的互转和导入后才补记的流水。
    const conflict = other=>!other.hasId || other.source!=='微信支付' || (other.account!==account && !reviewKind(other))
    const index = matchIndex({entries:book.entries.concat(book.pending).filter(conflict),transfers:book.transfers})
    for (const row of rows) {
      const {reason,wxGroup,accountIssue,...item} = row
      item.account = account
      if (!reviewKind(row) || index.hasEntry(item) || index.hasTransfer(item)) pending.push(row)
      else entries.push(item)
    }
    return {entries,pending}
  }
  function selectImport(plan,selectedIds) {
    const selected = row=>selectedIds.has(row.id)
    const entries = plan.entries.filter(selected)
    const pending = plan.pending.filter(selected)
    if (!entries.length && !pending.length) return {entries,pending,batch:null}
    const links = plan.batch.links.filter(([,id])=>selectedIds.has(id))
    const batch = {...plan.batch,links}
    if (plan.issues.length || links.length!==plan.batch.links.length) {
      batch.partial = true
      batch.through = ''
    }
    return {entries,pending,batch}
  }
  // 凭据可被改指向已有手记，不能直接按链接删流水。校验整批内容及入账/待核对归属。
  async function importHash(batch,entries,pending) {
    const bytes = new TextEncoder().encode(JSON.stringify([batch,entries,pending]))
    const hash = await crypto.subtle.digest('SHA-256',bytes)
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
  }
  async function prepareImport({entries,pending,batch}) {
    const undoHash = await importHash(batch,entries,pending)
    // 锁外只准备本次新增内容，不能把等待期间的旧账本数组带回提交。
    return book=>({...book,entries:entries.concat(book.entries),pending:pending.concat(book.pending),
      imports:book.imports.concat({...batch,undoHash})})
  }
  async function undoImport(book,index) {
    if (!book.imports[index]?.undoHash) return null
    const {undoHash,...batch} = book.imports[index]
    const ids = new Set(batch.links.map(([,id])=>id))
    const imports = book.imports.filter((_,i)=>i!==index)
    if (!ids.size || ids.size!==batch.links.length || imports.some(b=>b.links.some(([,id])=>ids.has(id)))) return null
    const entries = book.entries.filter(r=>ids.has(r.id))
    const pending = book.pending.filter(r=>ids.has(r.id))
    if (entries.length+pending.length!==ids.size || [...entries,...pending].some(r=>r.source!==batch.source) ||
        await importHash(batch,entries,pending)!==undoHash) return null
    const checkpoints = book.checkpoints.map(p=>p.countedIds?.some(id=>ids.has(id))
      ? {...p,countedIds:p.countedIds.filter(id=>!ids.has(id))}:p)
    const next = {...book,imports,checkpoints,entries:book.entries.filter(r=>!ids.has(r.id)),
      pending:book.pending.filter(r=>!ids.has(r.id))}
    return {next,entries,pending}
  }
  function resolve(book,id,linkedId) {
    book.pending = book.pending.filter(p=>p.id!==id)
    if (linkedId) {
      for (const batch of book.imports) {
        for (const link of batch.links) if (link[1]===id) link[1]=linkedId
      }
    }
  }
  const api = {methods,accounts,categories,sources,create,validate,preview,directImport,reviewGroups,reviewChoice,selectImport,
    matches,matchIndex,matchingTransfers,resolve,expenseCategory,setCategoryRule,recategorize,prepareImport,undoImport}
  if (typeof module!=='undefined' && module.exports) module.exports = api
  else globalThis.Book = api
})()
