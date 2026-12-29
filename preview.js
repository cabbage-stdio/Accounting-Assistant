'use strict'

// 预期值只核对勾选后立即入账的流水，待核对金额另列。
function importMismatch(fields,entries,totals) {
  const count = fields.expectedCount.value.trim()
  const errors = []
  if (count && (!/^\d+$/.test(count) || Number(count)!==entries.length)) {
    errors.push('可入账笔数为 '+entries.length+' 笔')
  }
  for (const [input,label,actual] of [
    [fields.expectedExpense,'支出',totals.expenseFen],
    [fields.expectedIncome,'收入',totals.incomeFen]
  ]) {
    const value = input.value.trim()
    if (!value) continue
    const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(value)
    if (!match) errors.push(label+'请按元填写，最多两位小数')
    else if (Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'))!==actual) {
      errors.push(label+'实际为 '+price(actual))
    }
  }
  return errors.length?'与预期不符，'+errors.join('，')+'。':''
}

function previewDialog(parsed,hash,filename) {
  const snapshot = JSON.stringify(book)
  const dates = parsed.rows.map(r=>r.date).sort()
  const last = dates.at(-1)
  const period = dates[0]===last?last:dates[0]+' 至 '+last
  const through = parsed.errors.length?'':parsed.through||''
  let plan
  const originals = new Map(parsed.rows.map(r=>[r.line,r]))
  const pdf = parsed.pdfPages && summary(parsed.rows)
  const omitted = new Set()
  const body = `<div class="billInfo"><span title="${safe(filename)}">${safe(filename)}</span>${period}</div>
    ${pdf?`<div class="billInfo pdfCheck">原件 ${parsed.pdfPages} 页收支均已核对　·　支出 ${price(pdf.expenseFen)}　收入 ${price(pdf.incomeFen)}</div>`:''}
    <div class="fields importFields">
      <label>账单来源<select name="source">${options(Book.sources,parsed.source)}</select></label>
      <label>账单账户<select name="account" required></select></label>
      <label>账单截止日（选填）<input name="through" type="date" min="${last}" max="${today()}" value="${through}"></label>
    </div>
    <div id="quickReview"></div>
    <div id="preview"></div>
    <div id="previewSummary" aria-live="polite"></div>
    <details class="previewExpect"><summary>核对预期笔数与金额（选填）</summary>
      <div class="fields importFields">
        <label>预计直接入账（笔）<input name="expectedCount" inputmode="numeric" placeholder="不限"></label>
        <label>预计支出（元）<input name="expectedExpense" inputmode="decimal" placeholder="不限"></label>
        <label>预计收入（元）<input name="expectedIncome" inputmode="decimal" placeholder="不限"></label>
      </div>
    </details>
    <div id="previewWarning" role="alert"></div>`
  dialog('核对账单',body,'确认导入',()=>{
    if (!plan) return '请先选择账单账户。'
    if (!plan.batch.links.length) return
    const {entries,pending,batch} = selection()
    if (!batch || !reviewed.checked || importMismatch(fields,entries,summary(entries))) {
      return '请先核对勾选的明细和收支金额。'
    }
    const text = `已入账 ${entries.length} 笔，待核对 ${pending.length} 笔，跳过重复 ${plan.skipped} 笔`
    return saveChange(text,()=>{
      if (!reviewed.checked || JSON.stringify(book)!==snapshot) return '预览已变更，请重新选择文件核对。'
      book.entries = entries.concat(book.entries)
      book.pending = pending.concat(book.pending)
      book.imports.push(batch)
    },()=>{
      view = pending.length?'review':'all'
      list = {limit:50}
      scrollTo(0,0)
    })
  },`<button type="button" id="pickAgain" class="textLink">重新选文件</button>
    <label class="reviewConfirm"><input type="checkbox" name="reviewed">我已核对所选明细和金额</label>`)
  const form = modal.querySelector('form')
  const fields = form.elements
  const {source,account,through:cutoff,reviewed} = fields
  const submit = form.querySelector('[type=submit]')
  const back = form.querySelector('.modalActions [data-action=close]')
  const preview = $('#preview')
  const quick = $('#quickReview')
  const expect = form.querySelector('.previewExpect')
  $('#pickAgain').onclick = importDialog
  form.onkeydown = e=>{
    if (e.key==='Enter' && e.target.matches('input')) e.preventDefault()
  }
  function selection() {
    const ids = new Set(plan.entries.concat(plan.pending).filter(r=>!omitted.has(r.line)).map(r=>r.id))
    plan.batch.through = cutoff.value
    return Book.selectImport(plan,ids)
  }
  function update() {
    reviewed.checked = false
    const available = !!plan?.batch.links.length
    const done = plan && !available
    submit.textContent = done?'完成':'确认导入'
    submit.disabled = !done
    back.textContent = '放弃导入'
    back.hidden = !!done
    reviewed.parentElement.hidden = expect.hidden = !available
    $('#previewWarning').textContent = ''
    $('#previewSummary').innerHTML = ''
    cutoff.disabled = !available || !!parsed.errors.length
    if (!available) {
      if (done) $('#previewSummary').textContent = '没有需要新增的流水，不会修改账本。'
      return
    }
    const {entries,pending,batch} = selection()
    const totals = summary(entries)
    cutoff.disabled = !batch || !!batch.partial
    const selected = entries.length+pending.length
    const excluded = plan.batch.links.length-selected
    $('#previewSummary').innerHTML = `<div>已选 ${selected} 笔　·　直接入账 ${entries.length} 笔
      <span>支出 <b>${price(totals.expenseFen)}</b></span><span>收入 <b>${price(totals.incomeFen)}</b></span></div>
      <small>${pending.length?`另有 ${pending.length} 笔待核对，合计 ${price(totalFen(pending))}，暂不计入收支。`:''}${excluded?`已排除 ${excluded} 笔。`:''}${cutoff.disabled?'本次不更新账单截止日。':''}</small>`
    const warning = !selected?'请至少选择一笔流水。':
      !cutoff.disabled && !cutoff.validity.valid?'截止日应在末笔交易当天至今天之间。':
      importMismatch(fields,entries,totals)
    $('#previewWarning').textContent = warning
    reviewed.disabled = !!warning
  }
  function refreshAccounts() {
    // 微信账单始终沿用同一查重范围，实际扣款账户可以是零钱通或银行卡。
    const names = source.value==='微信支付'?['微信零钱']:accountNames.filter(name=>source.value==='通用'||methods[name]===source.value)
    account.innerHTML = (names.length>1?'<option value="">请选择账户</option>':'')+options(names)
    if (parsed.account) {
      account.value = parsed.account
      source.disabled = account.disabled = true
    }
    show()
  }
  function show() {
    plan = null
    quick.replaceChildren()
    quick.onchange = null
    if (account.value) {
      const initial = Book.preview(book,parsed,{source:source.value,account:account.value,through:cutoff.value,hash})
      const groups = Book.reviewGroups(book,initial.pending,initial.batch)
      const groupIds = new Map(groups.map(g=>[g.key,new Set(g.rows.map(r=>r.id))]))
      if (groups.length) {
        quick.innerHTML = groups.map(g=>`<div class="quickGroup">
          <button type="button" data-quick="${g.key}" aria-pressed="false" title="查看这组明细">${g.label} <b>${g.rows.length} 笔</b> ${icon('arrowRight',12)}</button>
          <select data-assign="${g.key}" aria-label="${g.label}批量处理">
            <option value="">保留待核对</option>
            <option value="零钱通">${g.key==='fund'?'扣零钱通':'收入到零钱通'}</option>
            <option value="微信零钱">${g.key==='fund'?'扣微信零钱（合计）':'收入到微信零钱'}</option>
          </select></div>`).join('')+
          `<small><button type="button" data-quick="separate"></button>点组名查看明细，选择对整组生效。${groupIds.has('fund')?'零钱余额已含零钱通时选合计。':''}${groupIds.has('collection')?'AA 代收请保留待核对。':''}</small>`
      }
      const state = {filter:-1,query:''}
      function regroup() {
        const moved = [], held = new Map()
        for (const group of groups) {
          const target = quick.querySelector(`[data-assign="${group.key}"]`).value
          if (!target) continue
          const choice = Book.reviewChoice(book,group.rows,target)
          moved.push(...choice.entries)
          for (const row of choice.pending) held.set(row.id,target)
        }
        const ids = new Set(moved.map(r=>r.id))
        const pending = initial.pending.filter(r=>!ids.has(r.id)).map(r=>held.has(r.id)?
          {...r,account:held.get(r.id),reason:'可能与已有流水或互转重复，请单独核对'}:r)
        if (groups.length) {
          const separate = new Set(pending.filter(r=>held.has(r.id) || !groups.some(g=>groupIds.get(g.key).has(r.id))).map(r=>r.id))
          groupIds.set('separate',separate)
          const button = quick.querySelector('[data-quick=separate]')
          button.hidden = button.disabled = !separate.size
          button.textContent = '单独核对 '+separate.size+' 笔 ›'
        }
        plan = {...initial,entries:initial.entries.concat(moved),pending}
        previewRows(preview,plan,omitted,originals,update,groupIds,state)
      }
      quick.onchange = ()=>{regroup();update()}
      regroup()
    } else {
      preview.innerHTML = `<p>读到 ${parsed.rows.length} 笔，选择账单所属账户后查看明细。${source.value==='通用'?'缺少支付方式时使用该账户。':''}</p>`
    }
    update()
  }
  source.onchange = refreshAccounts
  account.onchange = show
  cutoff.oninput = expect.oninput = update
  reviewed.onchange = ()=>{submit.disabled = reviewed.disabled || !reviewed.checked}
  refreshAccounts()
}

function previewRows(root,plan,omitted,originals,update,groupIds,state) {
  const groups = [
    ['可入账',plan.entries],['待核对',plan.pending],['跳过重复',plan.duplicates],['异常',plan.issues]
  ]
  const all = groups.flatMap(([label,items],index)=>items.map(row=>({row,label,index})))
    .sort((a,b)=>a.row.line-b.row.line)
  root.innerHTML = `<div class="previewTools">
    <div class="counts"><button type="button" data-group="-1" aria-pressed="true">全部 ${all.length}</button>
      ${groups.map(([label,items],i)=>`<button type="button" data-group="${i}" aria-pressed="false" ${items.length?'':'disabled'}>${label} ${items.length} ${i===3?'行':'笔'}</button>`).join(' ')}</div>
    <input type="search" aria-label="搜索导入明细" placeholder="搜索明细" autocomplete="off">
    </div>
    <div class="previewHead">
      <label><input type="checkbox" aria-label="全选筛选结果">全选筛选结果</label>
      <small>取消勾选的流水不会导入</small>
      <div><button type="button" class="textLink" id="backPage">上一页</button>
      <span id="pageNumber"></span><button type="button" class="textLink" id="nextPage">下一页</button></div>
    </div>
    <div class="previewRows"></div>`
  const search = root.querySelector('[type=search]')
  const checkAll = root.querySelector('.previewHead input')
  const box = root.querySelector('.previewRows')
  const buttons = modal.querySelectorAll('[data-group],[data-quick]')
  let offset = 0, visible = [], choices = []
  const size = 60
  function rowHTML({row:r,index,label}) {
    if (index===3) return `<div class="previewRow issueList"><span>${safe(rowError(r))}</span><small>异常 · 不导入</small></div>`
    const line = safe(r.line)
    const original = originals.get(r.line)
    const location = original.page?`第 ${original.page} 页第 ${original.position} 笔`:`第 ${line} 行`
    return `<label class="previewRow" data-line="${line}">
      <input type="checkbox" aria-label="选择${location}" ${index===2?'disabled':omitted.has(r.line)?'':'checked'}>
      <span>${r.date} ${original.dateOnly?'':r.time}<small>${location} · ${r.reason?.includes('确认实际账户')?'账户待定':r.account}</small></span>
      <span>${reviewNote(r)}<small>${safe(r.category)}${r.reason?' · '+safe(r.reason):''}</small></span>
      <span class="previewAmount">${expense(r)?'−':'+'}${price(r.fen)}<small class="${index===1?'warning':''}">${label}</small></span>
    </label>`
  }
  function syncCheckAll() {
    const count = choices.reduce((n,r)=>n+Number(!omitted.has(r.line)),0)
    checkAll.disabled = !choices.length
    checkAll.checked = !!count && count===choices.length
    checkAll.indeterminate = !!count && count<choices.length
    const outside = all.reduce((n,item)=>n+Number(item.index<2 && !omitted.has(item.row.line)),0)-count
    const hint = root.querySelector('.previewHead small')
    hint.classList.toggle('warning',outside>0)
    hint.textContent = outside>0 ? '当前筛选外还有 '+outside+' 笔已选' : '取消勾选的流水不会导入'
  }
  function renderRows() {
    box.innerHTML = visible.slice(offset,offset+size).map(rowHTML).join('') || '<p>没有匹配的明细</p>'
    box.scrollTop = 0
    $('#backPage').disabled = !offset
    $('#nextPage').disabled = offset+size>=visible.length
    $('#pageNumber').textContent = `${Math.floor(offset/size)+1} / ${Math.max(1,Math.ceil(visible.length/size))}`
    $('#pageNumber').parentElement.hidden = visible.length<=size
    syncCheckAll()
  }
  function find() {
    const query = search.value.trim().toLowerCase()
    const {filter} = state
    const ids = groupIds.get(filter)
    visible = all.filter(({row:r,index})=>(filter===-1 || index===filter || ids?.has(r.id)) &&
      (!query || [r.line,r.date,r.time,r.account,r.note,r.category,r.message,r.reason,r.fen&&yuan(r.fen).replaceAll(',','')].join(' ').toLowerCase().includes(query)))
    choices = visible.filter(item=>item.index<2).map(item=>item.row)
    offset = 0
    renderRows()
  }
  const tab = button=>button.dataset.quick || Number(button.dataset.group)
  function switchGroup(filter) {
    state.filter = filter
    buttons.forEach(b=>b.setAttribute('aria-pressed',tab(b)===filter))
    find()
  }
  for (const button of buttons) button.onclick = ()=>switchGroup(tab(button))
  search.value = state.query
  search.oninput = ()=>{state.query=search.value;find()}
  $('#backPage').onclick = ()=>{offset-=size;renderRows()}
  $('#nextPage').onclick = ()=>{offset+=size;renderRows()}
  function choose(line,checked) {
    if (checked) omitted.delete(line)
    else omitted.add(line)
  }
  checkAll.onchange = ()=>{
    for (const row of choices) choose(row.line,checkAll.checked)
    box.querySelectorAll('input:enabled').forEach(input=>{input.checked=checkAll.checked})
    syncCheckAll()
    update()
  }
  box.onchange = e=>{
    choose(Number(e.target.closest('[data-line]').dataset.line),e.target.checked)
    syncCheckAll()
    update()
  }
  if (![...buttons].some(b=>tab(b)===state.filter && !b.disabled)) state.filter = -1
  switchGroup(state.filter)
}
