(() => {
  'use strict'
  const Book = typeof module==='undefined' ? globalThis.Book : require('./book.js')
  const Balances = typeof module==='undefined' ? globalThis.Balances : require('./balances.js')
  const conflict = '这条记录已在其他窗口变更，请关闭弹窗后重新核对。'
  const same = (a,b)=>JSON.stringify(a)===JSON.stringify(b)
  function unchanged(rows,original) {
    return original && rows.find(row=>row.id===original.id && same(row,original))
  }

  // 同一张核对表单保留打开时的候选与分类记忆。提交时只修改锁内重读的草稿。
  function entryChange(opened,{row,pending}={}) {
    const entry = row || pending
    let confirmed = ''
    return (draft,fields)=>{
      const current = row && unchanged(draft.entries,row)
      if ((row && !current) || (pending && !unchanged(draft.pending,pending))) return conflict
      const {date,time,fen,type,category,remember} = fields
      const item = {date,time,fen,type,category:type==='expense'?category:'收入',note:fields.note.trim(),
        account:entry?.statsOnly?entry.account:fields.account,channel:entry?.statsOnly?entry.channel:fields.channel}
      if (type==='expense' && !Book.expenseCategory(draft,category)) return '分类已变更，请重新选择。'
      if (entry?.statsOnly) item.statsOnly = true
      // 留空沿用原件的仅日期标记。明确补填 00:00 时应按真实的午夜处理。
      if (entry?.dateOnly && time==='') {
        item.time = entry.time
        item.dateOnly = true
      }
      if (pending) {
        if (pending.source) Object.assign(item,{source:pending.source,line:pending.line,hasId:pending.hasId})
        const candidates = book=>[Book.matches(book,item),Book.matchingTransfers(book,item)]
        if (!same(candidates(opened),candidates(draft))) return '可能重复的流水或互转已变更，请关闭弹窗后重新核对。'
      } else if (!row) {
        const matches = Book.matches(draft,item).filter(r=>r.source)
        const signature = JSON.stringify([fields,matches])
        if (matches.length && confirmed!==signature) {
          confirmed = signature
          return (matches.some(r=>r.date!==date)?'跨日附近已有同额导入流水。':'同日已有同额导入流水。')+'若确为另一笔，请再次按保存。'
        }
      }
      if (remember && type==='expense') {
        const previous = opened.categoryRules.find(rule=>rule.note===item.note)?.category
        const error = Book.setCategoryRule(draft,item.note,category,previous)
        if (error) return error
      }
      if (pending) Book.resolve(draft,pending.id)
      if (current) {
        if (!item.dateOnly) delete current.dateOnly
        Object.assign(current,item)
      } else draft.entries.unshift({id:pending?.id||crypto.randomUUID(),...item})
      if (!item.statsOnly) {
        draft.account = item.account
        draft.channel = item.channel
      }
    }
  }
  function deleteEntry(draft,row) {
    if (!unchanged(draft.entries,row)) return conflict
    draft.entries = draft.entries.filter(r=>r.id!==row.id)
  }
  function ignore(draft,row) {
    if (!unchanged(draft.pending,row)) return conflict
    Book.resolve(draft,row.id)
  }
  function link(draft,row,target) {
    if (!target || !unchanged(draft.pending,row)) return conflict
    const candidates = target.from?Book.matchingTransfers(draft,row):Book.matches(draft,row)
    if (!unchanged(candidates,target)) return conflict
    Book.resolve(draft,row.id,target.id)
  }
  function saveTransfer(draft,fields,{pending,original,similar=[]}={}) {
    if (pending?.statsOnly) return '仅统计流水不能改为账户互转。'
    const current = original && unchanged(draft.transfers,original)
    if ((original && !current) || (pending && !unchanged(draft.pending,pending))) return conflict
    if (pending && !same(Book.matchingTransfers(draft,pending),similar)) return conflict
    const {from,to,date,time,fen} = fields
    if (from===to) return '请选择不同的转出和转入账户。'
    if (draft.transfers.some(t=>t!==current && t.from===from && t.to===to && t.date===date && t.time===time && t.fen===fen)) {
      return '这一分钟已有相同的互转。请核实是否重复，另一侧账单可以选择不入账。'
    }
    const transfer = Balances.transfer({...fields,id:original?.id||pending?.id||crypto.randomUUID()})
    if (pending) {
      Book.resolve(draft,pending.id)
      transfer.source = pending.source
    }
    if (current) Object.assign(current,transfer)
    else draft.transfers.push(transfer)
  }
  function removeTransfer(draft,original) {
    if (!unchanged(draft.transfers,original)) return conflict
    draft.transfers = draft.transfers.filter(t=>t.id!==original.id)
  }
  function addCheckpoints(draft,points,snapshot) {
    if (JSON.stringify(draft)!==snapshot) return conflict
    for (const point of points) draft.checkpoints.push(Balances.checkpoint(draft,point))
  }
  function editCheckpoint(draft,point,fen) {
    const current = unchanged(draft.checkpoints,point)
    if (!current) return conflict
    current.fen = fen
  }
  function removeCheckpoint(draft,point) {
    if (!unchanged(draft.checkpoints,point)) return conflict
    draft.checkpoints = draft.checkpoints.filter(p=>p.id!==point.id)
  }
  const api = {conflict,entryChange,deleteEntry,ignore,link,saveTransfer,removeTransfer,addCheckpoints,editCheckpoint,removeCheckpoint}
  if (typeof module!=='undefined' && module.exports) module.exports = api
  else globalThis.Transactions = api
})()
