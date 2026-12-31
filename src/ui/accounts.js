'use strict'

let accountState
function updateAccounts() {
  accountState = Object.fromEntries(accountNames.map(name=>{
    const state = Balances.forAccount(book,name)
    state.through = book.imports.reduce((last,b)=>b.account===name && b.through>last ? b.through:last,'')
    return [name,state]
  }))
}
function differences() {
  return accountNames.flatMap(account=>accountState[account].differences.map(d=>({...d,account})))
}
function balance(key) {
  return key==='total'?totalFen(Object.values(accountState)):accountState[key].fen
}
function accountStatus() {
  if (!writable) return '<button class="statusLink warning" data-action="settings">只读 · 检查备份</button>'
  if (!book.checkpoints.length) return '<button class="statusLink" data-action="checkpoint">录入当前余额 '+icon('arrowRight',13)+'</button>'
  const stale = accountNames.filter(name=>{
    const {checkpoint,last,through} = accountState[name]
    return (checkpoint||last||through) && through!==today() && checkpoint?.date!==today()
  })
  const hint = stale.length?stale.map(name=>name+' · '+(accountState[name].through?'账单至 '+accountState[name].through:'账单截止日未知')).join('\n'):''
  return `<button class="statusLink" data-action="go" data-value="accounts" title="${hint||'查看各账户更新时间'}">${stale.length?stale.length+' 个账户待更新':'查看账户余额'} ${icon('arrowRight',13)}</button>`
}
function accounts() {
  const recent = inPeriod(book.transfers,'','9999-12-31')
  page.innerHTML = `<section class="subpage">
    <div class="accountHead"><h2>预计存款 ${concealed()}</h2>
      <button class="textLink" data-action="checkpoint">批量录入余额</button>
      <button class="secondary" data-action="transfer">账户互转</button></div>
    <p>按住眼睛查看，松开隐藏。未录入余额的账户按已记净变动估算。</p>
    ${accountNames.map(name=>{
      const {checkpoint,last,through,differences} = accountState[name]
      const status = [through?'账单至 '+through:'账单截止日未知',last?'末笔 '+last.date+' '+transactionTime(last):'暂无流水']
      const label = checkpoint?'核对余额':'录入余额'
      return `<div class="accountRow">
        <button data-action="account" data-value="${name}">${icon('wallet')}<span>${name} ${icon('arrowRight',14)}
          <small>${status.join('　')}</small></span></button>
        <button class="textLink" data-action="history" data-value="${name}" ${checkpoint?'':'disabled'}>
          ${differences.length?'有差额 · ':''}${checkpoint?'核对记录 · '+checkpoint.date+' '+checkpoint.time:'未核对'}</button>
        ${concealed(name)}
        ${checkpoint?`<button class="textLink" data-action="editCheck" data-value="${safe(checkpoint.id)}" aria-label="${name}修改余额">修改余额</button>`:''}
        <button class="secondary" data-action="checkpoint" data-value="${name}" aria-label="${name}${label}">${label}</button>
      </div>`
    }).join('')}
    ${recent.length?`<h2 class="transferTitle">账户互转 <small>不计入收支</small></h2>
      ${recent.map(t=>`<div class="reviewRow"><div>${t.from} → ${t.to}　${price(t.fen)}
        <p>${t.date} ${t.time}　${safe(t.note)}</p></div>
        <button class="textLink" data-action="editTransfer" data-value="${safe(t.id)}">修改</button>
        <button class="textLink" data-action="removeTransfer" data-value="${safe(t.id)}">撤销互转</button></div>`).join('')}`:''}
    </section>`
}
function nowTime() {
  const now = new Date()
  return pad(now.getHours())+':'+pad(now.getMinutes())
}
function timeFields(row) {
  return `<label>日期<input type="date" name="date" required min="1900-01-01" max="${today()}" value="${row?.date||today()}"></label>
    <label>时间<input type="time" name="time" required value="${row?.time||nowTime()}"></label>`
}
function parseBalanceFen(text) {
  const value = text.trim()
  if (/^-?0{1,8}(?:\.0{1,2})?$/.test(value)) return 0
  const fen = Ledger.parseFen(value.replace(/^-/,''))
  if (fen===null) return null
  return value.startsWith('-')?-fen:fen
}
function checkpointDialog(name) {
  const names = name?[name]:accountNames
  const snapshot = JSON.stringify(book)
  dialog(name?name+' · 核对余额':'录入当前余额',`<p>填写此时的实际余额。早于该时点的流水只补统计，之后的收支才会改变余额。${name?'':'不用的账户可留空。'}</p>
    <div class="fields">
    ${names.map((account,i)=>`<label>${account}（元）<input name="${account}" ${i?'':'autofocus'} placeholder="0.00" inputmode="decimal" autocomplete="off"></label>`).join('')}
    </div><div class="fields dateFields">${timeFields()}</div>
    <p>再次核对以实际金额为准，差额会在「待核对」中列出。</p>`,'保存余额',values=>{
    const {date,time} = values
    if (date===today() && time>nowTime()) return '余额时间不能晚于现在。'
    const points = []
    for (const account of names) {
      const value = values[account].trim()
      if (!value) continue
      const fen = parseBalanceFen(value)
      if (fen===null) return account+'余额格式有误，请填写数字，最多 8 位整数、2 位小数。'
      points.push({id:crypto.randomUUID(),date,time,account,fen})
    }
    if (!points.length) return '至少填写一个账户的余额。'
    return saveChange('余额已保存',draft=>Transactions.addCheckpoints(draft,points,snapshot),()=>{view='accounts'})
  })
}
function checkpointHistory(name) {
  const points = inPeriod(book.checkpoints.filter(p=>p.account===name),'','9999-12-31')
  dialog(name+' · 核对记录',`<p>录错金额可直接修改。撤销核对会移除该时点的余额记录。</p>
    ${points.map(p=>`<div class="reviewRow"><div>${p.date} ${p.time}　${price(p.fen)}</div>
      <button type="button" class="textLink" data-action="editCheck" data-value="${safe(p.id)}">修改余额</button>
      <button type="button" class="textLink" data-action="removeCheck" data-value="${safe(p.id)}">撤销核对</button></div>`).join('')}`,'完成',()=>{})
}
function editCheck(id) {
  const point = book.checkpoints.find(p=>p.id===id)
  if (!point) return notify(conflict)
  dialog(point.account+' · 修改余额',`<p>更正 ${point.date} ${point.time} 录入的实际余额。若要记录今天的新余额，请使用「核对余额」。</p>
    <label class="amount">¥<input autofocus required name="amount" aria-label="实际余额（元）" inputmode="decimal" autocomplete="off" value="${yuan(point.fen).replaceAll(',','')}"></label>
    <p>保存后重新计算余额及核对差额，已有收支保持不变。</p>`,'保存修改',v=>{
    const fen = parseBalanceFen(v.amount)
    if (fen===null) return '余额格式有误，请填写数字，最多 8 位整数、2 位小数。'
    return saveChange('余额已更正',draft=>Transactions.editCheckpoint(draft,point,fen))
  })
  modal.querySelector('[name=amount]').select()
}
function removeCheck(id) {
  const point = book.checkpoints.find(p=>p.id===id)
  if (!point) return
  dialog('撤销此次余额核对？',`<p>${point.account}　${point.date} ${point.time}</p><p>将按其余记录重新计算余额和差额，已有收支不会删除。</p>`,'确认撤销',()=>
    saveChange('已撤销核对',draft=>Transactions.removeCheckpoint(draft,point)))
}
function editTransfer(id) {
  const original = book.transfers.find(t=>t.id===id)
  if (!original) return notify(conflict)
  transferDialog(null,original)
}
function transferDialog(pending,original) {
  if (pending?.statsOnly) return notify('仅统计流水不能改为账户互转。')
  const row = original||pending
  const similar = pending?Book.matchingTransfers(book,pending):[]
  const from = original?.from || (pending && expense(pending)?pending.account:book.account)
  const to = original?.to || (pending && !expense(pending)?pending.account:accountNames.find(name=>name!==from))
  const initial = row?yuan(row.fen).replaceAll(',',''):''
  const hint = original?'保存后重新计算转出和转入账户的余额与差额，不计入收入或消费。':'仅在确认本人另一账户已收到等额款项时记录。不计入收入或消费，两边只记一次。'
  dialog(original?'修改互转':'账户互转',`<p>${hint}</p>
    ${similar.length?' <p class="warning">该账户当天有同额互转。如果是同一笔，请取消并选择「关联互转」。</p>':''}
    <label class="amount">¥<input autofocus name="amount" aria-label="转账金额（元）" inputmode="decimal" placeholder="0.00" value="${initial}" autocomplete="off" required></label>
    <div class="fields"><label>转出账户<select name="from">${options(accountNames,from)}</select></label>
    <label>转入账户<select name="to">${options(accountNames,to)}</select></label>${timeFields(row)}</div>
    <label class="extra">备注<input name="note" maxlength="60" value="${safe(row?.note||'')}" placeholder="选填"></label>`,original?'保存修改':'确认互转',v=>{
    const fen = Ledger.parseFen(v.amount)
    if (!fen) return '请填写正确的转账金额。'
    return saveChange(original?'互转已修改':'已记录账户互转',
      draft=>Transactions.saveTransfer(draft,{...v,fen},{pending,original,similar}))
  })
  if (original) modal.querySelector('[name=amount]').select()
}
function removeTransfer(id) {
  const original = book.transfers.find(t=>t.id===id)
  dialog('撤销这笔互转？',`<p>${original.date}　${original.from} → ${original.to}　${price(original.fen)}</p><p>两边的余额和对账差额将一并重新计算。</p>`,'确认撤销',()=>
    saveChange('互转已撤销',draft=>Transactions.removeTransfer(draft,original)))
}
function differenceDialog(id) {
  const point = book.checkpoints.find(p=>p.id===id)
  const interval = point && Balances.forAccount(book,point.account,id).interval
  if (!interval) return notify(conflict)
  const {from,to,expectedFen,incomeFen,expenseFen,inFen,outFen,rows} = interval
  const labels = {income:'收入',expense:'支出',in:'转入',out:'转出'}
  rows.sort((a,b)=>a.row.date.localeCompare(b.row.date)||a.row.time.localeCompare(b.row.time))
  dialog(point.account+' · 差额明细',`<div class="difference">
    <p>${from.date} ${from.time} 至 ${to.date} ${to.time}</p>
    <div class="equation">上次余额 ${price(from.fen)} ＋ 收入 ${price(incomeFen)} − 支出 ${price(expenseFen)}
      ＋ 转入 ${price(inFen)} − 转出 ${price(outFen)} ＝ <b>预计 ${price(expectedFen)}</b><br>
      实际 ${price(to.fen)} − 预计 ${price(expectedFen)} ＝ <b>差额 ${price(to.fen-expectedFen)}</b></div>
    <p>只列两次核对之间影响该账户余额的流水。互转本金不计入收支。</p>
    ${rows.length?`<div class="previewRows">${rows.map(({row,kind,deltaFen})=>`<div class="differenceRow">
      <span><small>${row.date} ${transactionTime(row)} · ${labels[kind]}</small>
        ${kind==='in'||kind==='out'?`${row.from} → ${row.to}　${safe(row.note)}`:reviewNote(row)}</span>
      <b>${deltaFen>0?'+':''}${price(deltaFen)}</b></div>`).join('')}</div>`:'<p>此区间没有影响余额的流水。</p>'}
    </div>`,'完成',()=>{})
}
function review() {
  page.innerHTML = `<section class="subpage"><h2 id="reviewSummary"></h2>
    <p>待核对流水暂不计入存款和收支。遇到重复扣款记录，可以关联已有流水。</p>
    <div class="filters" id="reviewFilters">
      <label>从 <input type="date" name="start" aria-label="核对开始日期" min="1900-01-01" max="9999-12-31"></label>
      <label>至 <input type="date" name="end" aria-label="核对结束日期" min="1900-01-01" max="9999-12-31"></label>
      <input name="amount" inputmode="decimal" aria-label="核对金额（元）" placeholder="准确金额（元）" autocomplete="off">
      <input name="reason" type="search" aria-label="核对原因" placeholder="核对原因关键词" autocomplete="off">
      <button class="textLink" id="resetReview">重置</button>
    </div><div id="reviewRows"></div></section>`
  const filters = $('#reviewFilters')
  $('#resetReview').onclick = ()=>go('review')
  for (const input of filters.querySelectorAll('input')) input.value = list[input.name]||''
  filters.oninput = e=>{
    list[e.target.name] = e.target.value
    list.limit = 50
    reviewRows()
  }
  reviewRows()
}
function reviewSelection() {
  const {start,end,amount='',reason='',limit=50} = list
  const fen = Ledger.parseFen(amount)
  if ($('#reviewFilters input:invalid') || (start && end && start>end)) return {error:'请检查起止日期，开始日期不能晚于结束日期。'}
  if (amount.trim() && !fen) return {error:'请填写大于零的金额，最多 8 位整数、2 位小数。'}
  const term = reason.trim()
  const matches = row=>(!start||row.date>=start) && (!end||row.date<=end) &&
    (!fen||Math.abs(row.fen)===fen) && (!term||(row.reason||'').includes(term))
  const pending = book.pending.filter(matches)
  const gaps = differences().filter(g=>matches({...g,reason:'余额差额'}))
  const visible = pending.slice(0,limit)
  return {pending,gaps,visible,groups:Book.reviewGroups(book,visible),filtered:start||end||fen||term}
}
function reviewAccount(row) {
  if (row.statsOnly) return row.account==='仅统计'?'仅统计':row.account+'（仅统计）'
  return row.accountIssue || row.reason?.includes('确认实际账户')?'账户待定':row.account
}
function reviewRows() {
  const {pending,gaps,visible,groups,filtered,error} = reviewSelection()
  if (error) {
    $('#reviewSummary').textContent = '待核对'
    $('#reviewRows').innerHTML = `<div class="warning" role="alert">${error}</div>`
    return
  }
  const index = visible.length && Book.matchIndex(book)
  $('#reviewSummary').innerHTML = `${filtered?'筛选结果 · ':''}${pending.length} 笔待核对　${price(totalFen(pending))} ${gaps.length?`<small>另有 ${gaps.length} 笔余额差额</small>`:''}`
  $('#reviewRows').innerHTML = `
    ${groups.length?`<div class="reviewGroups"><small>批量核对 · 仅当前显示</small>
      ${groups.map(g=>`<button class="secondary" data-action="batchReview" data-value="${g.key}">
        ${g.label} · ${g.rows.length} 笔 ${icon('arrowRight',13)}</button>`).join('')}</div>`:''}
    ${gaps.map(g=>`<div class="reviewRow"><div>${g.account} · 实际余额比预计${g.fen>0?'多':'少'} ${price(Math.abs(g.fen))}
      <p>${g.date} ${g.time}　补记核对前遗漏的收支后，差额自动重算。</p></div>
      <button class="textLink" data-action="difference" data-value="${safe(g.id)}">差额明细</button>
      <button class="textLink" data-action="history" data-value="${g.account}">核对记录</button>
      <button class="secondary" data-action="account" data-value="${g.account}">查看流水</button></div>`).join('')}
    ${!pending.length&&!gaps.length?empty(filtered?'没有符合条件的记录':'已全部核对'):visible.map(row=>`<div class="reviewRow">
      <div><strong>${reviewNote(row)}　${expense(row)?'−':'+'}${price(row.fen)}</strong>
      <p>${row.date}　${transactionTime(row)}　${safe(row.source||row.channel)} · ${reviewAccount(row)}${row.line?' · 第 '+safe(row.line)+' 行':''}<br>${safe(row.reason||'')}</p></div>
      <button class="textLink" data-action="ignore" data-value="${safe(row.id)}">不入账</button>
      ${index.hasEntry(row)?`<button class="textLink" data-action="match" data-value="${safe(row.id)}">关联已有</button>`:''}
      ${index.hasTransfer(row)?`<button class="textLink" data-action="linkTransfer" data-value="${safe(row.id)}">关联互转</button>`:''}
      ${row.statsOnly?'':`<button class="textLink" data-action="transfer" data-value="${safe(row.id)}">互转</button>`}
      <button class="secondary" data-action="check" data-value="${safe(row.id)}">核对</button>
    </div>`).join('')}
    ${pending.length>visible.length?'<button class="secondary more" data-action="reviewMore">显示更多</button>':''}`
}
function batchReviewDialog(key) {
  const group = reviewSelection().groups?.find(g=>g.key===key)
  if (!group) return notify(conflict)
  const snapshot = JSON.stringify(book)
  const {rows,label} = group
  const spending = key==='fund'
  const hint = spending?'若微信零钱已包含零钱通，请选合计记账，避免重复计算余额。':
    (key==='receipt'?'旧版未区分群收款与其他收款。':'')+'所选款项按收入入账，AA 代收请取消勾选。'
  dialog('批量核对 · '+label,`<div class="batchReview">
    <label>${spending?'扣款':'到账'}账户
      <select name="account" required autofocus>
        <option value="">请选择实际账户</option>
        <option value="零钱通">零钱通</option>
        <option value="微信零钱">微信零钱${spending?'（合计记账）':''}</option>
      </select></label>
    <p>${hint}</p>
    <div class="previewHead"><label><input name="all" type="checkbox" checked>全选 ${rows.length} 笔</label></div>
    <div class="previewRows">
      ${rows.map(row=>`<label class="batchItem">
        <input type="checkbox" name="row" value="${safe(row.id)}" checked>
        <small>${row.date} ${transactionTime(row)}</small>
        <span>${reviewNote(row)}</span>
        <b>${spending?'−':'+'}${price(row.fen)}</b>
      </label>`).join('')}
    </div>
    <div id="batchSummary" aria-live="polite"></div>
    <small class="warning" id="batchConflict"></small>
    </div>`,'确认入账',()=>{
    const current = plan
    if (!reviewed.checked || !current.entries.length) return '请先核对账户和所选明细。'
    const text = `已入账 ${current.entries.length} 笔`+(current.pending.length?`，${current.pending.length} 笔仍待核对`:'')
    return saveChange(text,draft=>{
      if (!reviewed.checked || current!==plan || JSON.stringify(draft)!==snapshot) return conflict
      const ids = new Set(current.entries.map(row=>row.id))
      draft.pending = draft.pending.filter(row=>!ids.has(row.id))
      draft.entries = current.entries.concat(draft.entries)
    })
  },'<label class="reviewConfirm"><input type="checkbox" name="reviewed">我已核对账户和金额</label>')
  const form = modal.querySelector('form')
  const {account,reviewed} = form.elements
  const all = form.querySelector('[name=all]')
  const checks = form.querySelectorAll('[name=row]')
  const submit = form.querySelector('[type=submit]')
  let plan
  function update() {
    const chosen = rows.filter((row,i)=>checks[i].checked)
    all.checked = chosen.length===rows.length
    all.indeterminate = !!chosen.length && !all.checked
    plan = account.value?Book.reviewChoice(book,chosen,account.value):{entries:[],pending:[]}
    const held = new Set(plan.pending.map(row=>row.id))
    checks.forEach((check,i)=>check.parentElement.classList.toggle('warning',held.has(rows[i].id)))
    $('#batchSummary').textContent = `已选 ${chosen.length} 笔 · ${price(totalFen(chosen))}`+
      (account.value?`　可入账 ${plan.entries.length} 笔 · ${price(totalFen(plan.entries))}`:'')
    $('#batchConflict').textContent = held.size?`标橙的 ${held.size} 笔仍需单独核对，本次不入账。`:''
    reviewed.checked = false
    reviewed.disabled = !plan.entries.length
    submit.disabled = true
  }
  form.onchange = e=>{
    if (e.target===reviewed) { submit.disabled = reviewed.disabled || !reviewed.checked; return }
    if (e.target===all) checks.forEach(check=>{check.checked=all.checked})
    update()
  }
  update()
}
function linkTransferDialog(id) {
  const row = book.pending.find(p=>p.id===id)
  const transfers = Book.matchingTransfers(book,row)
  dialog('关联已记互转',`<p>${row.date} ${transactionTime(row)}　${row.account}　${price(row.fen)}</p>
    <label class="extra">对应的互转<select name="target" required><option value="">请选择</option>
      ${transfers.map(t=>`<option value="${safe(t.id)}">${t.time} · ${t.from} → ${t.to} · ${price(t.fen)}</option>`).join('')}
    </select></label><p>确认此账单与已记互转对应。关联后双方余额和收支保持不变。</p>`,'确认关联',v=>
    saveChange('已关联互转',draft=>Transactions.link(draft,row,transfers.find(t=>t.id===v.target))))
}
function matchDialog(id) {
  const row = book.pending.find(p=>p.id===id)
  const matches = Book.matches(book,row)
  dialog('关联已有流水',`<p>${row.date} ${transactionTime(row)}　${reviewAccount(row)}　${safe(row.note||row.category)}　${price(row.fen)}</p>
    ${matches.some(m=>m.date!==row.date)?'<p class="warning">有跨日同额候选，请核对交易时间和扣款账户。独立交易请取消并选择「核对」。</p>':''}
    <label class="extra">选择同一笔交易<select name="target" required>
    <option value="">请选择</option>${matches.map(m=>`<option value="${safe(m.id)}">${m.date} ${transactionTime(m)} · ${reviewAccount(m)} · ${safe(m.note||m.category)} · ${price(m.fen)}</option>`).join('')}</select></label>
    <p>保留原流水的金额、账户、分类和备注。关联后余额和收支不变。${matches.some(m=>m.statsOnly)?'选中「仅统计」流水也不会扣款。':''}</p>`,'确认关联',v=>
    saveChange('已关联，收支不变',draft=>Transactions.link(draft,row,matches.find(m=>m.id===v.target))))
}
