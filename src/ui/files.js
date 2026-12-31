'use strict'

function download(name,content,type) {
  const url = URL.createObjectURL(new Blob([content],{type}))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),60000)
}
function exportRows(rows) {
  // 即使备注以公式字符开头，表格软件也应按文本打开。
  const cell = value=>'"'+String(value).replace(/^(\s*[=+\-@＝＋－＠])/,"'$1").replaceAll('"','""')+'"'
  const lines = rows.map(r=>[r.dateOnly?r.date:r.date+' '+r.time,expense(r)?'支出':'收入',yuan(r.fen).replaceAll(',',''),
    r.account,r.channel,r.category,r.note||'',r.statsOnly?'仅统计':'计入余额'].map(cell).join(','))
  download('收支明细-'+today()+'.csv','\uFEFF交易时间,收支,金额,实际账户,收付渠道,分类,备注,记账方式\r\n'+lines.join('\r\n'),'text/csv;charset=utf-8')
  notify('已发起导出，共 '+rows.length+' 笔。请妥善保管明细。')
}
function statementPeriod(s) {
  return s.start===s.end?s.start:s.start+' 至 '+s.end
}
function importDialog() {
  const saved = book.statements
  dialog('导入账单',`<label class="statementPicker">
      <span>${icon('download',18)} 选择账单文件</span>
      <small>先看每天的收支和明细，再决定是否导入</small>
      <input type="file" name="bill" aria-label="选择账单文件" required accept=".xlsx,.csv,.pdf">
    </label>
    <small class="fileTypes">CSV、单表 XLSX 或文字版 PDF（中行「账本明细清单」、招行「交易流水」）· 最大 16 MB</small>
    ${saved.length?`<section class="statementHistory"><h3>已存汇总</h3>
      ${saved.map((s,i)=>{
        const {incomeFen,expenseFen} = BillParser.totals(s.months)
        return `<button type="button" data-statement="${i}"><span>${s.source} <small>${statementPeriod(s)}</small>
          <small>收入 ${price(incomeFen)}　支出 ${price(expenseFen)}</small></span>${icon('arrowRight',16)}</button>`
      }).join('')}</section>`:''}`,'查看收支',async({bill})=>{
    const form = modal.querySelector('form')
    form.elements.bill.disabled = true
    form.querySelector('.error').textContent = '正在本机解析…'
    try {
      const parsed = await BillParser.parse(bill)
      if (!parsed.rows.length) {
        const issues = parsed.errors.map(rowError).join('\n')
        return issues||'未识别到可导入的流水。'
      }
      const bytes = await crypto.subtle.digest('SHA-256',await bill.arrayBuffer())
      const hash = Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
      if (form.isConnected && modal.open) statementDialog(BillParser.statement(parsed,hash),parsed,bill.name)
    } catch {
      return '文件读取失败，请检查文件格式与权限。'
    } finally {
      form.elements.bill.disabled = false
      form.elements.bill.value = ''
    }
  },'<button type="button" id="template" class="textLink">下载 CSV 模板</button>')
  const form = modal.querySelector('form')
  form.querySelector('[type=submit]').hidden = true
  form.elements.bill.onchange = ()=>{if (form.elements.bill.files.length) form.requestSubmit()}
  for (const button of form.querySelectorAll('[data-statement]')) {
    button.onclick = ()=>statementDialog(saved[button.dataset.statement])
  }
  $('#template').onclick = ()=>download('账单模板.csv','\uFEFF交易时间,收支,金额,支付方式,分类,备注,交易单号\r\n','text/csv;charset=utf-8')
}

function storeStatement(draft,report) {
  const index = draft.statements.findIndex(s=>s.hash===report.hash)
  if (index<0) draft.statements.unshift(report)
  else if (!draft.statements[index].days) draft.statements[index] = report
}
function statementDialog(report,parsed,filename) {
  const {hash,months,source,days} = report
  const saved = book.statements.find(s=>s.hash===hash)
  const imported = book.imports.some(b=>b.hash===hash && b.statsOnly)
  const errors = parsed?.errors||[]
  const canImport = parsed && !errors.length
  const canSave = canImport && !saved?.days
  const title = errors.length?'部分收支':parsed?'账单收支':'已存汇总'
  const period = months.length>1?`<select name="statementMonth" aria-label="查看月份">
    <option value="">全部月份</option>${months.map(m=>`<option value="${m.month}">${yearMonth(m.month)}</option>`).join('')}
    </select>`:''
  const actions = parsed?'<button type="button" class="textLink" id="postDetails" aria-label="核对明细入账">核对明细入账<small>影响余额</small></button>':
    '<button type="button" class="danger" id="removeStatement">删除汇总</button>'
  dialog(title,`<div class="statementHead">
      <span>${parsed?.account||source}<small>${statementPeriod(report)}</small></span>${period}</div>
    ${parsed?.account==='招商银行'?'<small class="statementHint">招行流水仅提供记账日期，无具体时间。联机余额只用于核对相邻流水，不会覆盖账户余额。</small>':''}
    <div id="statementTotals" aria-live="polite"></div>
    <div id="statementDays"></div>
    ${errors.length?`<details class="statementErrors"><summary>${errors.length} 行异常，未计入。修正后可直接导入或保存汇总。</summary>
      <div>${safe(errors.map(rowError).join('\n'))}</div></details>`:''}
    ${canImport?'<small class="statementHint">月份仅用于查看。导入整份账单的逐笔收支，存款余额不变。</small>':''}
    ${!parsed && days?`<small class="statementHint">${imported?'以上为原件金额。点击日期查看当天账本，包含手记和后续修改。':'汇总不含逐笔明细。要导入每日账本，请重新选择原文件。'}</small>`:''}`,
    canSave?(saved?'补全每日汇总':'保存汇总'):'完成',()=>{
      if (!canSave) return
      return saveChange('已保存每日汇总，未导入流水',draft=>{
        if (JSON.stringify(draft.statements.find(s=>s.hash===hash))!==JSON.stringify(saved)) return conflict
        storeStatement(draft,report)
      })
    },actions)
  const form = modal.querySelector('form')
  const month = form.elements.statementMonth
  const byDate = new Map()
  for (const row of parsed?.rows||[]) {
    if (!byDate.has(row.date)) byDate.set(row.date,[])
    byDate.get(row.date).push(row)
  }
  function display() {
    const totals = BillParser.totals(month?.value?months.filter(m=>m.month===month.value):months)
    const amount = (label,fen,count)=>`<div><span>${label}<small>${count} 笔</small></span><strong>${price(fen)}</strong></div>`
    const skipped = [[totals.neutralCount,'中性交易'],[totals.failedCount,'未完成交易'],[totals.unknownCount,'方向不明']]
      .filter(([n])=>n).map(([n,label])=>label+' '+n+' 笔')
    $('#statementTotals').innerHTML = amount('收入',totals.incomeFen,totals.incomeCount)+
      amount('支出',totals.expenseFen,totals.expenseCount)+
      (skipped.length?`<small>${skipped.join('、')}未计入收支</small>`:'')
    const list = $('#statementDays')
    if (!days) {
      list.textContent = '旧版只保存了每月合计。重新选择原文件可补全每日汇总。'
      return
    }
    const visible = days.filter(d=>!month?.value || d.date.startsWith(month.value)).reverse()
    list.innerHTML = `<div class="statementDay dayHeader"><span>日期</span><span>收入</span><span>支出</span></div>`+
      visible.map(d=>{
        const values = `<span>${d.date}</span><span>${price(d.incomeFen)}</span><span>${price(d.expenseFen)}</span>`
        if (parsed) return `<details data-date="${d.date}"><summary class="statementDay">${values}</summary></details>`
        return imported?`<button type="button" class="statementDay" data-date="${d.date}">${values}</button>`:
          `<div class="statementDay">${values}</div>`
      }).join('')
    list.scrollTop = 0
    for (const button of list.querySelectorAll('button')) {
      button.onclick = ()=>{modal.close();chooseDay(button.dataset.date)}
    }
    for (const day of list.querySelectorAll('details')) {
      day.ontoggle = ()=>{
        if (!day.open || day.childElementCount>1) return
        day.insertAdjacentHTML('beforeend',byDate.get(day.dataset.date).map(r=>
          `<div class="statementDetail"><span>${transactionTime(r)}</span><span>${safe(r.note||r.category||'无备注')}</span>
          <span>${r.summarySkip?'未计入 ':expense(r)?'−':'+'}${price(r.fen)}</span></div>`).join(''))
      }
    }
  }
  if (month) month.onchange = display
  display()
  const back = form.querySelector('.modalActions [data-action=close]')
  if (parsed) {
    $('#postDetails').onclick = ()=>previewDialog(parsed,hash,filename)
    back.hidden = true
    if (canImport) {
      const save = form.querySelector('[type=submit]')
      save.className = 'secondary'
      save.hidden = !canSave
      save.insertAdjacentHTML('afterend','<button type="button" class="primary" id="directImport">导入每日账本</button>')
      $('#directImport').onclick = ()=>directImportDialog(report,parsed,filename)
    }
  } else {
    back.textContent = '返回列表'
    back.onclick = e=>{e.stopPropagation();importDialog()}
    $('#removeStatement').onclick = ()=>dialog('删除这份汇总？',`<p>${source}　${statementPeriod(report)}</p>
      <p>仅删除这份收支汇总，原始文件、已有流水和账户余额都不变。</p>`,'确认删除',()=>
      saveChange('汇总已删除',draft=>{
        const index = draft.statements.findIndex(s=>s.hash===hash)
        if (index<0 || JSON.stringify(draft.statements[index])!==JSON.stringify(report)) return conflict
        draft.statements.splice(index,1)
      }))
  }
}
async function saveImport(snapshot,plan,text,after,{report,reviewed}={}) {
  const form = modal.querySelector('form')
  const append = await Book.prepareImport(plan)
  if (!form.isConnected || !modal.open) return
  return saveChange(text,draft=>{
    if (reviewed && !reviewed.checked) return '预览已变更，请重新选择文件核对。'
    if (JSON.stringify(draft)!==snapshot) return '账本已变更，请重新预览后导入。'
    if (report) storeStatement(draft,report)
    return {book:append(draft)}
  },after)
}
function directImportDialog(report,parsed,filename) {
  const snapshot = JSON.stringify(book)
  const {entries,pending,skipped,batch} = Book.directImport(book,parsed,report.hash)
  const {incomeFen,expenseFen} = summary(entries)
  const omitted = parsed.rows.length-entries.length-pending.length-skipped
  const hasNew = entries.length+pending.length>0
  const dates = [...new Set(entries.map(r=>r.date))].sort()
  dialog(hasNew?'导入每日账本':'没有新增流水',`<p>${report.source}　${statementPeriod(report)} · 整份账单</p>
    <div class="clearCounts"><span>新增收支 <b>${entries.length} 笔</b></span><span>涉及日期 <b>${dates.length} 天</b></span>
      <span>收入 <b>${price(incomeFen)}</b></span><span>支出 <b>${price(expenseFen)}</b></span></div>
    ${skipped?`<p>已跳过 ${skipped} 笔重复流水（含已有待核对记录）。</p>`:''}
    ${omitted?`<p>${omitted} 笔中性、未完成或方向不明的交易不计收支。</p>`:''}
    ${pending.length?`<p>另有 ${pending.length} 笔可能重复或凭据存疑，将放入「待核对」，暂不计入收支。</p>`:''}
    ${hasNew?'<p>逐笔保留收支并保存原件汇总。存款余额不变。</p>':''}`,
    hasNew?'确认导入':'完成',()=>{
      if (!hasNew) return
      const text = `已导入 ${entries.length} 笔${pending.length?'，另有 '+pending.length+' 笔待核对':''}，存款不变`
      return saveImport(snapshot,{entries,pending,batch},text,()=>{
        view = dates.length?'daily':'review'
        list = {}
        if (dates.length) {
          selected = dates.at(-1)
          month = monthOf(selected)
          ensureSelection()
        }
        scrollTo(0,0)
      },{report})
    },'<button type="button" class="textLink" id="backToStatement">返回预览</button>')
  $('#backToStatement').onclick = ()=>statementDialog(report,parsed,filename)
}
function rowError(issue) {
  return (issue.line?'第 '+issue.line+' 行 · ':'')+issue.message
}
function clearBookDialog() {
  const snapshot = JSON.stringify(book)
  const counts = [
    ['收支流水',book.entries.length],['待核对流水',book.pending.length],
    ['余额记录',book.checkpoints.length],['账户互转',book.transfers.length],
    ['导入与查重记录',book.imports.length],['自建分类',book.extraCategories.length]
  ]
  if (book.statements.length) counts.push(['账单汇总',book.statements.length])
  if (book.categoryRules.length) counts.push(['分类记忆',book.categoryRules.length])
  const recovery = desktop
    ? '清空前自动保存一个历史版本。要撤销，请在下次记账前到「设置 → 上个版本」恢复。'
    : '本标签页会临时保留一份副本，关闭前可在「设置 → 清空前的账本」恢复。'
  dialog('清空整个账本？',`<p>所有账户将从零开始，以下数据会从当前账本移除。</p>
    <div class="clearCounts">${counts.map(([label,count])=>`<span>${label} <b>${count}</b></span>`).join('')}</div>
    <p>保留图表偏好、历史备份和原账单文件。相同文件可以重新导入。</p>
    <p>${recovery}</p>
    <label class="confirmClear"><input type="checkbox" name="confirmClear" required>我确认清空所有账户的账本数据</label>`,
    '确认清空',values=>{
      if (!values.confirmClear) return '请先确认清空范围。'
      return saveChange('账本已清空，可在设置中恢复',draft=>{
        if (JSON.stringify(draft)!==snapshot) return '账本已变更，未清空。请关闭弹窗并重新核对。'
        return {book:Book.create(),backup:snapshot}
      },()=>{
        view = 'daily'
        selected = anchor = today()
        month = monthOf(selected)
        range = 'week'
        custom = [shift(selected,-6),selected]
        list = {}
        expanded = false
        scrollTo(0,0)
      })
    })
  const checkbox = modal.querySelector('[name=confirmClear]')
  const submit = modal.querySelector('[type=submit]')
  submit.disabled = true
  checkbox.onchange = ()=>{submit.disabled = !checkbox.checked}
}
function importHistoryDialog() {
  const original = book
  dialog('导入记录',`<p>按导入顺序从新到旧排列。选择一批查看撤销范围，已修改或关联的批次会保留。</p>
    <section class="statementHistory">${book.imports.map((batch,i)=>
      `<button type="button" data-batch="${i}"><span>第 ${i+1} 批 · ${batch.source}　${batch.links.length} 笔
        <small>${batch.statsOnly?'仅统计':batch.account+' · 明细入账'}　${batch.undoHash?'查看影响':'旧版记录，无法安全撤销'}</small></span>
        ${icon('arrowRight',16)}</button>`).reverse().join('')}</section>`,'完成',()=>{})
  const form = modal.querySelector('form')
  for (const button of form.querySelectorAll('[data-batch]')) {
    button.onclick = async()=>{
      const index = Number(button.dataset.batch)
      const plan = await Book.undoImport(original,index)
      if (!form.isConnected || !modal.open) return
      if (!plan) {
        form.querySelector('.error').textContent = '该批缺少原始凭据，或已有编辑、核对、删除或关联。未撤销任何记录。'
        return
      }
      undoImportDialog(original,index,plan)
    }
  }
}
function undoImportDialog(original,index,{next,entries,pending}) {
  const snapshot = JSON.stringify(original)
  const batch = original.imports[index]
  const dates = [...entries,...pending].map(r=>r.date).sort()
  const {incomeFen,expenseFen} = summary(entries)
  const changes = []
  for (const name of new Set(entries.filter(r=>!r.statsOnly).map(r=>r.account))) {
    const delta = Balances.forAccount(next,name).fen-Balances.forAccount(original,name).fen
    if (delta) changes.push(name+' '+(delta>0?'+':'')+price(delta))
  }
  dialog('撤销第 '+(index+1)+' 批导入？',`<p>${batch.source}　${dates[0]} 至 ${dates.at(-1)}</p>
    <div class="clearCounts"><span>移除收支 <b>${entries.length} 笔</b></span><span>待核对 <b>${pending.length} 笔</b></span>
      <span>移除收入 <b>${price(incomeFen)}</b></span><span>移除支出 <b>${price(expenseFen)}</b></span></div>
    <details><summary>查看本批明细</summary><div class="previewRows">${[...entries,...pending].map(r=>
      `<div class="differenceRow"><span><small>${r.date} ${transactionTime(r)} · ${reviewAccount(r)}${r.reason?' · 待核对':''}</small>
        ${reviewNote(r)}</span><b>${expense(r)?'−':'+'}${price(r.fen)}</b></div>`).join('')}</div></details>
    <p>${changes.length?'预计存款变化　'+changes.join('，'):'预计存款不变'}。${batch.statsOnly?'':'将重算核对差额和账单截止日。'}</p>
    <p>只移除本批流水和查重凭据，保留原件汇总和其他批次。可重新导入原文件。${desktop?'也可在下次记账前恢复上个版本。':'建议先在设置中导出备份。'}</p>
    <label class="confirmClear"><input type="checkbox" name="confirmUndo" required>已核对本批记录和金额</label>`,
    '确认撤销',()=>saveChange('已撤销本批导入',draft=>{
      if (JSON.stringify(draft)!==snapshot) return '账本已变更，请重新查看导入记录。'
      return {book:next}
    }))
}
function settingsDialog() {
  closeMenu()
  const hasData = [book.entries,book.pending,book.checkpoints,book.transfers,book.imports,book.extraCategories,book.statements,book.categoryRules].some(items=>items.length)
  let previous = ''
  if (!desktop) {
    try { previous = repository.previous() } catch {}
  }
  dialog('设置',`<p>${desktop?'本机自动保留最近 10 次修改前的版本。<br>目录　%LOCALAPPDATA%&#92;AccountingAssistant&#92;Data':'当前使用浏览器独立存储，与桌面版分开保存。'}${writable?'':' 无法读取或安全保存账本，已进入只读模式。'}</p>
    <div class="backupActions">
      <button type="button" class="secondary" id="backup" ${writable?'':'disabled'}>导出备份</button>
      <button type="button" class="secondary" id="restore">恢复备份</button>
      ${book.imports.length?'<button type="button" class="secondary" id="importHistory">导入记录</button>':''}
      ${desktop||previous?`<button type="button" class="textLink" id="previous">${desktop?'上个版本':'清空前的账本'}</button>`:''}
    </div>
    <p>备份为未加密的 JSON 文件，包含流水和余额，请妥善保管。</p>
    <label class="extra">新增消费大类<input name="category" maxlength="8" placeholder="例如 运动" autocomplete="off"></label>
    <p>快捷键　Ctrl K 搜索流水　·　Ctrl Enter 记一笔</p>`,
    '完成',({category})=>{
      const name = category.trim()
      if (!name) return
      return saveChange('已添加分类',draft=>{
        if ([...categories,...draft.extraCategories,'收入','未分类'].includes(name)||Object.hasOwn(Object.prototype,name)) return '请换一个分类名称'
        draft.extraCategories.push(name)
      },()=>{expanded=true})
    },`<button type="button" class="danger" id="clearBook" ${writable && hasData?'':'disabled'}>清空账本</button>`)
  $('#clearBook').onclick = clearBookDialog
  if ($('#importHistory')) $('#importHistory').onclick = importHistoryDialog
  $('#backup').onclick = ()=>{
    try {
      const latest = repository.read().book
      download(`记账助手-${today()}-${nowTime().replace(':','')}.json`,JSON.stringify(latest),'application/json')
      modal.close()
      notify(desktop?'已发起导出，请选择保存位置。':'已发起导出，请检查下载文件。')
    } catch {
      modal.querySelector('.error').textContent = '账本读取失败，未导出备份。'
    }
  }
  $('#restore').onclick = ()=>dialog('恢复备份',`<label class="extra">选择记账助手的 JSON 备份文件
    <input name="backupFile" type="file" accept=".json" required></label>
    <p>先检查文件并显示记录笔数，确认后才会替换本机账本。</p>`,'检查备份',async({backupFile})=>{
    const form = modal.querySelector('form')
    try {
      const json = await backupFile.text()
      if (form.isConnected && modal.open) confirmRestore(json)
    } catch {
      return '无法读取此备份，版本或内容有误。原账本未更改。'
    }
  })
  if ($('#previous')) $('#previous').onclick = ()=>{
    try {
      const json = desktop?repository.previous():previous
      if (!json) {
        modal.querySelector('.error').textContent = '暂无上一个版本。'
        return
      }
      confirmRestore(json)
    } catch {
      modal.querySelector('.error').textContent = '无法读取上个版本，请选择其他备份文件。'
    }
  }
}
function confirmRestore(json) {
  const replacement = Book.validate(JSON.parse(json))
  const snapshot = repository.rawBook()
  dialog('确认替换本机账本？',`<p>备份包含 ${replacement.entries.length} 笔收支、${replacement.transfers.length} 笔互转、${replacement.checkpoints.length} 次余额核对和 ${replacement.pending.length} 笔待核对。</p>
    <p>备份含 ${replacement.statements.length} 份汇总。当前账本的流水、分类、余额、汇总及导入记录将被整体替换。${desktop?'原文件会保留在历史版本中。':'请先导出当前账本，恢复后无法直接撤销。'}</p>`,'确认恢复',async()=>{
    const form = modal.querySelector('form')
    const result = await repository.restore(replacement,snapshot,()=>form.isConnected && modal.open)
    return finishSave(result,'已恢复备份',()=>{
      writable = true
      document.title = '记账助手 · 本地账本'
      selected = anchor = today()
      month = monthOf(selected)
      range = 'week'
      view = 'daily'
      list = {}
      ensureSelection()
      scrollTo(0,0)
    })
  })
}
