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

const {conflict} = Transactions
async function saveChange(text,change,after) {
  const form = modal.querySelector('form')
  if (!writable) return '账本只读，未保存本次改动。请在设置中检查备份。'
  const result = await repository.update(change,()=>form.isConnected && modal.open)
  return finishSave(result,text,after)
}
function finishSave(result,text,after) {
  if (!result) return
  if (result.book) book = result.book
  if (result.error) {
    if (result.readOnly) storageUnavailable()
    if (result.book || result.readOnly) render()
    return result.error
  }
  // 此时已提交。界面刷新失败不能让用户重复入账。
  try {
    filter = ''
    if (after) after()
    render()
    notify(typeof text==='function'?text():text)
  } catch {
    notify('账本已保存，界面刷新失败。请重新打开查看。')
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
  const rules = book.categoryRules
  const entry = pending || row
  const statsOnly = entry?.statsOnly === true
  const kind = entry?.type||'expense'
  let selectedCategory = entry?.category || category || '吃饭'
  const account = entry?.account || (view==='all' && accountNames.includes(list.account)?list.account:book.account)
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
      <label>时间${entry?.dateOnly?'（原件未提供）':''}<input type="time" name="time" value="${entry?.dateOnly?'':time}" ${entry?.dateOnly?'':'required'}></label>
    </div>
    <label class="reviewConfirm rememberRule"><input type="checkbox" name="remember"><span></span></label>`
  const change = Transactions.entryChange(book,{row,pending})
  dialog(pending?'核对流水':row?'编辑流水':'记一笔',body,pending?'确认入账':'保存',v=>{
    const fen = Ledger.parseFen(v.amount)
    if (!fen) {
      form.elements.amount.focus()
      return '请输入大于 0 的金额，最多 8 位整数、2 位小数。'
    }
    const text = row?'流水已更新':`${v.type==='income'?'收入':'支出'} ${price(fen)} 已入账`
    return saveChange(text,draft=>change(draft,{...v,fen}),()=>{
      if (!entry) {
        view = 'daily'
        selected = v.date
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
  function showRule() {
    const note = fields.note.value.trim()
    const saved = rules.find(rule=>rule.note===note)
    fields.remember.checked = false
    fields.remember.disabled = !note || fields.type.value==='income'
    fields.remember.nextElementSibling.textContent = saved
      ? `更新同备注支出的分类记忆（当前为「${saved.category}」）`
      : '记住此分类，用于今后导入的同备注支出'
  }
  fields.note.oninput = showRule
  function changeKind() {
    const income = fields.type.value==='income'
    if (income && !fields.category.disabled) selectedCategory = fields.category.value
    fields.category.disabled = income
    fields.category.innerHTML = income?options(['收入']):options([...allCategories(),'未分类'],selectedCategory)
    showRule()
  }
  if (!statsOnly) {
    channelSelect(entry?.channel || (account===book.account?book.channel:methods[account]))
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
  dialog('删除这笔流水？',`<p>${row.date} ${transactionTime(row)}　${safe(row.note||row.category)}　${price(row.fen)}</p>
    <p>${safe(row.account)} · ${expense(row)?'支出':'收入'}。${row.statsOnly?'删除后只会更新收支统计，不影响存款余额':'删除后会重新计算收支与余额'}，重新导入原文件不会恢复已删除的交易。</p>`,'确认删除',()=>
    saveChange('已删除这笔流水',draft=>Transactions.deleteEntry(draft,row)))
}
function ignorePending(id) {
  const original = book.pending.find(r=>r.id===id)
  dialog('不计入账本？','<p>这条记录将从待核对中移除，重复导入原文件会跳过此条，收支和账户余额保持不变。</p>','确认不入账',()=>
    saveChange('已移出待核对',draft=>Transactions.ignore(draft,original)))
}
function categoryRulesDialog() {
  const rules = book.categoryRules
  const choices = rules.map(({note,category},i)=>`<option value="${i}">${safe(category)} · ${safe(note)}</option>`).join('')
  dialog('分类记忆',`<p>新导入的支出仅在备注相同且没有可用分类时使用记忆。取消记忆不影响已有流水。</p>
    <div class="fields"><label>选择要取消的记忆<select name="rule" required><option value="">请选择</option>${choices}</select></label></div>`,
    '取消记忆',v=>saveChange('已取消分类记忆',draft=>{
      const {note,category} = rules[v.rule]
      return Book.setCategoryRule(draft,note,null,category)
    }))
}
function recategorizeDialog(rows) {
  const choices = options([...allCategories(),'未分类'])
  dialog('批量改分类',`<p>当前筛选共 ${rows.length} 笔支出，合计 ${price(totalFen(rows))}，包含尚未展开的结果。收入和待核对记录不参与修改。</p>
    <div class="fields"><label>新分类<select name="category" required><option value="">请选择</option>${choices}</select></label></div>`,
    '核对修改',({category})=>{
      const changes = rows.filter(row=>row.category!==category)
      if (!changes.length) return '这些支出已属于所选分类。'
      const {expenseFen,byCategory} = summary(changes)
      const original = Object.entries(byCategory).map(([name,fen])=>`${safe(name)} ${price(fen)}`).join('、')
      dialog('确认批量改分类？',`<p>将 ${changes.length} 笔支出（${price(expenseFen)}）改为「${safe(category)}」。</p>
        <p>将覆盖原分类　${original}。余额、备注和分类记忆保持不变。</p>
        <p>${desktop?'如需撤销，请在下次记账前到「设置 → 上个版本」恢复。':'建议先到「设置」导出备份，恢复备份会替换整本账。'}</p>`,
        '确认修改',()=>saveChange(`已调整 ${changes.length} 笔支出的分类`,draft=>Book.recategorize(draft,changes,category)))
    })
}
