'use strict'

function dialog(title, body, submitLabel, submit, extra = '') {
  modal.innerHTML = `<form>
    <div class="modalHead"><h2 id="modalTitle">${title}</h2>${button('close','关闭','close')}</div>
    ${body}
    <div class="error" role="alert"></div>
    <div class="modalActions">${extra}<button type="button" data-action="close" class="secondary">取消</button>
    <button type="submit" class="primary">${submitLabel}</button></div>
    </form>`
  modal.scrollTop = 0
  let submitting = false
  modal.querySelector('form').onsubmit = async event=>{
    event.preventDefault()
    if (submitting) return
    submitting = true
    const form = event.currentTarget
    let message
    try {
      message = await submit(Object.fromEntries(new FormData(form)))
    } finally {
      submitting = false
    }
    if (!form.isConnected || !modal.open) return
    if (message) {
      form.querySelector('.error').textContent = message
      return
    }
    modal.close()
  }
  if (!modal.open) {
    modal.classList.remove('instant-close')
    modal.showModal()
  }
  modal.querySelector('[autofocus]')?.focus()
}
// Esc 应立即收起账单，保留鼠标点击取消时的淡出。
modal.addEventListener('cancel',()=>modal.classList.add('instant-close'))
modal.addEventListener('click',event=>{
  if (event.target===modal) modal.close()
})

const conflict = '这条记录已在其他窗口变更，请关闭弹窗后重新核对。'
function unchanged(rows,original) {
  return rows.find(row=>row.id===original.id && JSON.stringify(row)===JSON.stringify(original))
}
async function saveChange(text,change,after) {
  const form = modal.querySelector('form')
  if (!writable) return '账本只读，未保存本次改动。请在设置中检查备份。'
  // 在同一把锁内重读、核对、持久化。写入失败时，视图仍显示已保存的版本。
  function commit() {
    if (!form.isConnected || !modal.open) return
    let current
    try {
      current = readBook()
    } catch {
      storageUnavailable()
      render()
      return '无法读取最新账本，未保存本次改动。请检查备份。'
    }
    book = structuredClone(current)
    const error = change()
    if (error) {
      book = current
      render()
      return error
    }
    try {
      writeBook(book)
    } catch {
      book = current
      render()
      return '账本已变更或写入失败。本次没有保存，请检查磁盘空间后重试。'
    }
    filter = ''
    if (after) after()
    render()
    notify(typeof text==='function'?text():text)
  }
  try {
    return await navigator.locks.request(storageKey,commit)
  } catch (error) {
    if (!(error instanceof DOMException)) throw error
    return '暂时无法锁定账本，请稍后重试。'
  }
}
function openRange(type) {
  const single = type==='day'
  const [start,end] = type==='list' && list.start ? [list.start,list.end] : bounds()
  const field = (name,date,label)=>`<label>${label}<input name="${name}" type="date" value="${date}" min="1900-01-01" max="${today()}" required></label>`
  const title = single?'选择日期':'自定义日期'
  dialog(title,`<div class="fields">${single? field('date',selected,'账本日期'):
    field('start',start,'开始日期')+field('end',end>today()?today():end,'结束日期')}</div>`, '确定',values=>{
    if (single) return chooseDay(values.date)
    if (values.start>values.end) return '开始日期不能晚于结束日期'
    if (type==='list') {
      list = {...list,...values,limit:50}
      return listPage()
    }
    custom = [values.start,values.end]
    if (selected<values.start||selected>values.end) selected = values.end
    month = monthOf(selected)
    range = 'custom'
    filter = ''
    render()
  })
}
function entryDialog({row,category,pending}={}) {
  refreshDay()
  const entry = pending || row
  const statsOnly = entry?.statsOnly === true
  const kind = entry?.type||'expense'
  let selectedCategory = entry?.category || category || '吃饭'
  const account = entry?.account || book.account
  const date = entry?.date || (view==='daily'?selected:today())
  const now = new Date()
  const time = entry?.time||`${pad(now.getHours())}:${pad(now.getMinutes())}`
  const amount = entry?yuan(entry.fen).replaceAll(',',''):''
  const field = (name,label,content)=>`<label>${label}<select name="${name}">${content}</select></label>`
  const body = `
    ${row?.source?`<p>来源　${safe(row.source)}账单 · 第 ${safe(row.line)} 行</p>`:''}
    ${pending?`<p>${safe(pending.reason)}，请确认这是独立的一笔流水${statsOnly?'':'并核对扣款账户'}。</p>`:''}
    ${statsOnly?`<p class="statsOnly">${paymentLabel(entry,true)} · 仅统计收支，不影响存款余额。</p>`:''}
    <div class="switch typeSwitch">
      <label><input type="radio" name="type" value="expense" ${kind==='expense'?'checked':''}>支出</label>
      <label><input type="radio" name="type" value="income" ${kind==='income'?'checked':''}>收入</label>
    </div>
    <label class="amount">¥<input autofocus name="amount" aria-label="金额（元）" inputmode="decimal" placeholder="0.00" value="${amount}" autocomplete="off" required></label>
    <div class="fields">
      ${field('category','分类',options([...allCategories(),'未分类'],selectedCategory))}
      <label>备注<input name="note" placeholder="选填" maxlength="60" autocomplete="off" value="${safe(entry?.note||'')}"></label>
      ${statsOnly?'':field('account','实际账户',options(accountNames,account))}
      ${statsOnly?'':field('channel','收付渠道','')}
      <label>日期<input type="date" name="date" min="1900-01-01" max="${today()}" value="${date}" required></label>
      <label>时间<input type="time" name="time" value="${time}" required></label>
    </div>`
  let duplicateCheck = ''
  dialog(pending?'核对流水':row?'编辑流水':'记一笔',body,pending?'确认入账':'保存',v=>{
    const fen = Ledger.parseFen(v.amount)
    if (!fen) {
      form.elements.amount.focus()
      return '请输入大于 0 的金额，最多 8 位整数、2 位小数。'
    }
    const item = {
      id:entry?.id || crypto.randomUUID(), date:v.date,time:v.time,fen,
      account:statsOnly?entry.account:v.account,channel:statsOnly?entry.channel:v.channel,
      type:v.type,note:v.note.trim(),
      category:v.type==='expense'?v.category:'收入'
    }
    if (statsOnly) item.statsOnly = true
    if (pending?.source) Object.assign(item,{source:pending.source,line:pending.line,hasId:pending.hasId})
    const text = row?'流水已更新':`${item.type==='income'?'收入':'支出'} ${price(fen)} 已入账`
    return saveChange(text,()=>{
      const current = row && unchanged(book.entries,row)
      if ((row && !current) || (pending && !unchanged(book.pending,pending))) return conflict
      if (item.type==='expense' && ![...allCategories(),'未分类'].includes(item.category)) return '分类已变更，请重新选择。'
      if (!entry) {
        const matches = Book.matches(book,item).filter(r=>r.source)
        const signature = JSON.stringify([v,matches.map(r=>r.id)])
        if (matches.length && duplicateCheck!==signature) {
          duplicateCheck = signature
          return '同日已有同额导入流水。若确为另一笔，请再次按保存。'
        }
      }
      if (pending) Book.resolve(book,pending.id)
      if (current) Object.assign(current,item)
      else book.entries.unshift(item)
      if (!statsOnly) {
        book.account = item.account
        book.channel = item.channel
      }
    },()=>{
      if (!entry) {
        view = 'daily'
        selected = item.date
        month = monthOf(selected)
        ensureSelection()
        scrollTo(0,0)
      }
    })
  },row?'<button type="button" id="remove" class="danger">删除</button>':'')
  const form = modal.querySelector('form')
  const fields = form.elements
  fields.amount.oninput = ()=>{ form.querySelector('.error').textContent = '' }
  function channelSelect(preferred) {
    const name = fields.account.value
    const channels = methods[name]==='银行卡'?['银行卡','微信支付','支付宝']:[methods[name]]
    fields.channel.innerHTML = options(channels,preferred)
  }
  function changeKind() {
    const income = fields.type.value==='income'
    if (income && !fields.category.disabled) selectedCategory = fields.category.value
    fields.category.disabled = income
    fields.category.innerHTML = income?options(['收入']):options([...allCategories(),'未分类'],selectedCategory)
  }
  if (!statsOnly) {
    channelSelect(entry?.channel||book.channel)
    fields.account.onchange = ()=>channelSelect()
  }
  for (const radio of fields.type) radio.onchange = changeKind
  changeKind()
  if (row) {
    fields.amount.select()
    $('#remove').onclick = ()=>deleteEntry(row)
  }
}
function deleteEntry(row) {
  dialog('删除这笔流水？',`<p>${row.date} ${row.time}　${safe(row.note||row.category)}　${price(row.fen)}</p>
    <p>${safe(row.account)} · ${expense(row)?'支出':'收入'}。${row.statsOnly?'删除后只会更新收支统计，不影响存款余额':'删除后会重新计算收支与余额'}，重新导入原文件不会恢复已删除的交易。</p>`,'确认删除',()=>saveChange('已删除这笔流水',()=>{
      if (!unchanged(book.entries,row)) return conflict
      book.entries = book.entries.filter(r=>r.id!==row.id)
    }))
}
function ignorePending(id) {
  const original = book.pending.find(r=>r.id===id)
  dialog('不计入账本？','<p>这条记录将从待核对中移除，重复导入原文件会跳过此条，收支和账户余额保持不变。</p>','确认不入账',()=>saveChange('已移出待核对',()=>{
    if (!unchanged(book.pending,original)) return conflict
    Book.resolve(book,id)
  }))
}
