'use strict'

const $ = selector => document.querySelector(selector)
const { today, shift, inPeriod, summary, yuan, series } = Ledger
const page = $('#page')
const modal = $('#modal')
const repository = BookStore.create(window)
const graphKey = BookStore.key + ':graph'
const pages = {
  daily: ['calendar','每日账本'], all: ['list','全部流水'], stats: ['stats','收支统计'],
  accounts: ['wallet','我的账户'], review: ['check','待核对']
}
const ranges = {week:'7天', days:'30天', month:'本月', year:'本年', custom:'自定义'}
const {methods,accounts:accountNames,categories} = Book
const weekday = ['日','一','二','三','四','五','六']
const pad = n => String(n).padStart(2,'0')
const dateLabel = d => `${+d.slice(5,7)}月${+d.slice(8)}日`
const monthOf = d => d.slice(0,7)
const safe = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const yearMonth = ym => `${ym.slice(0,4)}年${+ym.slice(5,7)}月`
const price = fen => `${fen < 0 ? '−' : ''}¥${yuan(Math.abs(fen))}`
const totalFen = rows => rows.reduce((sum,r) => sum + r.fen,0)
const expense = row => row.type === 'expense'
function reviewNote(row) {
  const note = row.note||row.category
  const brief = note.replace(/\d{12,}/g,id=>'…'+id.slice(-4))
  return brief===note?safe(note):`<span title="${safe(note)}">${safe(brief)}</span>`
}
function button(action, title, symbol, value = '', size = 18) {
  return `<button type="button" class="icon" data-action="${action}" data-value="${safe(value)}" aria-label="${title}" title="${title}">${icon(symbol,size)}</button>`
}
let noticeTimeout
function notify(message) {
  clearTimeout(noticeTimeout)
  const notice = $('#notice')
  notice.textContent = message
  notice.classList.add('visible')
  noticeTimeout = setTimeout(() => notice.classList.remove('visible'), 3000)
}

const {desktop,changeKey} = repository
let writable = !!navigator.locks
let book = Book.create()
let graph = 'bar'
function storageUnavailable() {
  writable = false
  document.title = '记账助手 · 只读'
  notify('无法安全读写账本，原数据未覆盖。请在设置中检查备份。')
}
function loadBook() {
  try {
    const current = repository.read()
    book = current.book
    if (!writable) return storageUnavailable()
    if (current.legacy) repository.migrate(current.legacy).catch(storageUnavailable)
    graph = (localStorage.getItem(graphKey) || book.graph)==='line'?'line':'bar'
  } catch {
    storageUnavailable()
  }
}

let view = 'daily'
let currentDay = today()
let selected = currentDay
let month = monthOf(selected)
let anchor = selected
let range = 'week'
let custom = [shift(selected,-6),selected]
let list = {}
let filter = ''
let expanded = false
let midnightTimer
function refreshDay() {
  const day = today()
  if (day===currentDay) return
  // 只有原来跟随今天的视图才跨日，保留手选的历史日和自定义期间。
  if (selected===currentDay && range!=='custom') {
    selected = anchor = day
    month = monthOf(day)
    filter = ''
  }
  currentDay = day
  render()
}
function watchDay() {
  refreshDay()
  const midnight = new Date()
  midnight.setHours(24,0,0,0)
  clearTimeout(midnightTimer)
  midnightTimer = setTimeout(watchDay,midnight.getTime()-Date.now()+50)
}
function monthBounds(day) {
  const first = monthOf(day) + '-01'
  const next = monthOf(shift(first,31)) + '-01'
  return [first,shift(next,-1)]
}
function bounds() {
  if (range === 'custom') return custom
  if (range === 'month' || range === 'year') {
    const [start,end] = range === 'month' ? monthBounds(anchor) : [anchor.slice(0,4)+'-01-01',anchor.slice(0,4)+'-12-31']
    // 未到的日期没有账单，不用零支出拉低折线。
    return [start, end > today()?today():end]
  }
  return [shift(anchor, range === 'days' ? -29 : -6),anchor]
}
function rangeText(start,end) {
  const show = d => d.slice(0,4) === today().slice(0,4) ? dateLabel(d) : d
  return start === end ? show(start) : `${show(start)} – ${show(end)}`
}
function dayName() {
  return selected === today() ? '今日' : selected === shift(today(),-1) ? '昨日' : '当日'
}
function go(name, query = {}) {
  view = name
  filter = ''
  list = query
  if (view === 'all') list.limit = 50
  if (view === 'stats' && range === 'week') {
    range = 'month'
    anchor = selected
  }
  if (view === 'daily') ensureSelection()
  closeMenu()
  render()
  scrollTo(0,0)
}
function ensureSelection() {
  const [start,end] = bounds()
  if (selected < start || selected > end) {
    if (range === 'custom') range = 'week'
    anchor = selected
  }
}
function chooseDay(day) {
  if (day > today() || day < '1900-01-01') return
  closeMenu()
  const previous = selected
  selected = day
  month = monthOf(selected)
  ensureSelection()
  if (view !== 'daily') go('daily')
  else {
    filter = ''
    render()
    if (day!==previous) {
      $('.date').classList.add(day>previous?'forward':'backward')
      $('.monthGrid [aria-pressed=true]').classList.add('picked')
    }
  }
}
function chooseRange(key) {
  if (key === 'custom') return openRange()
  range = key
  anchor = selected
  filter = ''
  render()
}
function selectPoint(point) {
  if (point.start > today()) return
  if (point.start !== point.end) {
    if (selected < point.start || selected > point.end) selected = point.end
    month = monthOf(selected)
    anchor = selected
    range = 'month'
    const [start,end] = bounds()
    if (start !== point.start || end !== point.end) {
      custom = [point.start,point.end]
      range = 'custom'
    }
    view = 'stats'
    filter = ''
    render()
  } else chooseDay(point.start)
}

function calendar() {
  const first = month+'-01'
  const blanks = (new Date(first+'T12:00').getDay()+6)%7
  const days = +monthBounds(first)[1].slice(-2)
  const labels = '一二三四五六日'.split('').map(x=>`<span>${x}</span>`).join('')
  const buttons = Array.from({length:days},(_,i)=>{
    const d = month+'-'+pad(i+1)
    return `<button data-action="day" data-value="${d}" aria-label="${d}" aria-pressed="${d === selected}" class="${d === today()?'today':''}" ${d>today()?'disabled':''}>${i+1}</button>`
  }).join('')
  return `<div class="calendar">
    <div class="month"><button data-action="today" title="回到今天">${yearMonth(month)}</button>
    ${button('month','上一月','arrowLeft','-1',14)}
    <button class="icon" aria-label="下一月" data-action="month" data-value="1" ${month===monthOf(today())?'disabled':''}>${icon('arrowRight',14)}</button></div>
    <div class="monthGrid">${labels}${'<i></i>'.repeat(blanks)}${buttons}</div>
  </div>`
}
function concealed(key = 'total') {
  return `<button type="button" class="peek" data-balance="${key}" aria-label="按住查看预计${key === 'total'?'总存款':key+'余额'}" title="按住查看，松开隐藏"><span>••••••</span>${icon('hide',17)}</button>`
}
function sidebar() {
  const count = book.pending.length + differences().length
  const nav = Object.entries(pages).map(([id,[symbol,label]])=>`
    <button class="nav" ${view === id?'aria-current="page"':''} data-action="go" data-value="${id}">${icon(symbol,19)}${label}
    ${id === 'review' && count?`<small title="待核对流水 ${price(totalFen(book.pending))}">${count}</small>`:''}</button>`).join('')
  $('#sidebar').innerHTML = `
    <div class="brand"><img src="assets/book.svg" width="25" height="25" alt="">记账助手</div>
    <nav>${nav}</nav>${calendar()}
    <footer>
      ${accountStatus()}
      <div class="savings"><span>预计存款</span>${concealed()}</div>
      <button class="nav" data-action="settings">${icon('gear')}设置<small>${writable?(desktop?'本地账本':'浏览器账本'):'只读 · 检查备份'}</small></button>
    </footer>`
}
function toolbar() {
  const day = new Date(selected+'T12:00')
  const head = view === 'daily'?`
    <button class="date" data-action="pickDay" title="选择日期"><time datetime="${selected}">${selected.slice(0,4) !== today().slice(0,4) ? selected.slice(0,4)+'年':''}${dateLabel(selected)}</time> <span>周${weekday[day.getDay()]}</span></button>
    ${button('shift','前一天','arrowLeft','-1')}
    <button class="icon" data-action="shift" data-value="1" aria-label="后一天" ${selected === today()?'disabled':''}>${icon('arrowRight',18)}</button>
    ${selected !== today()?'<button class="backToday" data-action="today">今天</button>':''}`:`<h1>${pages[view][1]}</h1>`
  $('#toolbar').innerHTML = `<div class="headName">${button('menu','打开导航','menu')}${head}</div>
    <div class="tools">${view==='daily' && book.pending.length ? `<button class="reviewHint textLink" data-action="go" data-value="review">待核对 ${book.pending.length} 笔 · ${price(totalFen(book.pending))}</button>`:''}${button('search','搜索流水 (Ctrl + K)','search','',20)}
    ${view==='stats' && book.statements.length?'<button class="textLink" data-action="import">已存汇总</button>':''}
    <button class="import" data-action="import" aria-label="导入账单" title="选择 CSV、XLSX 或 PDF 查看收支">${icon('download')}<span>导入账单</span></button>
    <button class="primary" data-action="new" title="记一笔 (Ctrl + Enter)">${icon('add',18)}记一笔</button></div>`
}

function metric(label, fen, action) {
  const [units,cents] = yuan(Math.abs(fen)).split('.')
  const body = `<span class="metricLabel">${label}</span>
    <span class="money"><span>${fen<0?'−':''}¥</span>${units}<span class="cents">.${cents}</span></span>`
  return `<button class="metric${units.length>6?' wide':''}" data-action="metric" data-value="${action}" title="查看${label}明细">${body}</button>`
}
function trends(stats,period) {
  const choices = Object.entries(ranges).map(([key,label])=>`<button data-action="range" data-value="${key}" aria-pressed="${range === key}">${label}</button>`).join('')
  const opts = ['bar','line'].map((key,i)=>`<button data-action="graph" data-value="${key}" aria-label="${i?'折线图':'柱状图'}" title="${i?'折线图':'柱状图'}" aria-pressed="${graph === key}">${icon(key,16)}</button>`).join('')
  const caption = stats || range==='custom' ? rangeText(...bounds()) : period.expenseFen ? '合计 '+price(period.expenseFen) : ''
  return `<section class="trend">
    <div class="sectionHead"><h2>支出趋势</h2>${caption?`<span class="period">${caption}</span>`:''}
    <div class="graphTools"><div class="switch ranges" aria-label="统计范围">${choices}</div><div class="switch graphs" aria-label="图表类型">${opts}</div></div></div>
    <div id="plot"></div>
  </section>`
}
function plot(animate=true) {
  const recent = anchor === today() && (range === 'week' || range === 'days')
  drawSpendingChart($('#plot'),series(book.entries,...bounds()),{
    emptyLabel:recent ? `近 ${range==='week'?7:30} 天暂无支出` : '所选时段暂无支出',
    mode:graph,selectedDate:view === 'daily'?selected:'',onSelect:selectPoint,animate
  })
}
function allCategories() {
  return categories.concat(book.extraCategories)
}
function categoryList(rows,stats) {
  const {byCategory,expenseFen} = summary(rows)
  const defaults = allCategories()
  const names = [...new Set(defaults.concat(Object.keys(byCategory)))]
  const amountFen = name => Object.hasOwn(byCategory,name) ? byCategory[name] : 0
  if (stats) names.sort((a,b)=>amountFen(b)-amountFen(a))
  const hasEntries = names.filter(c=>amountFen(c)>0)
  const top = [...hasEntries,...names.filter(c=>!amountFen(c))]
  const show = expanded || stats ? top : top.slice(0,Math.max(hasEntries.length,4))
  function categoryAmount(fen) {
    const share = expenseFen ? 100 * fen / expenseFen : 0
    if (stats) return `<small>${Math.round(share)}%</small><b>${price(fen)}</b>`
    if (!fen) return '<b class="zero-balance" aria-label="0 元">—</b>'
    return `<i class="portion" style="--share:${share}%" aria-hidden="true"></i><b>${price(fen)}</b>`
  }
  return `<section class="categories">
    <div class="sectionHead"><h2>${stats?'支出':dayName()}分类</h2>
    ${stats?'':`<button class="textLink" data-action="expand" aria-expanded="${expanded}">${expanded?'收起':'全部分类'}${icon('down',14)}</button>`}</div>
    ${show.map(name=>`<div class="category">
      <button data-action="category" data-value="${safe(name)}" aria-pressed="${filter===name}">
        ${icon(name,20)}<span>${safe(name)}</span>${categoryAmount(amountFen(name))}
      </button>${stats?'':button('new','添加'+safe(name)+'支出','circleAdd',name,18)}</div>`).join('')}
   </section>`
}
function empty(text) {
  return `<div class="empty">${icon('empty',25)}${text}</div>`
}
function paymentLabel(row,full) {
  return safe(full && row.account!==row.channel && row.account!=='仅统计'
    ? `${row.channel} · ${row.account}` : row.channel)
}
function transactionTime(row) {
  return row.dateOnly?'—':row.time
}
function rowHTML(row,full) {
  const incoming = row.type === 'income'
  return `<button class="entry ${full?'full':''}" data-action="edit" data-value="${safe(row.id)}" title="编辑或删除这笔流水">
    <time>${full?`<span>${row.date}</span> `:''}${transactionTime(row)}</time>
    <span class="note">${safe(row.note||row.category)}</span>
    ${full?`<span class="tag">${safe(row.category)}</span>`:''}
    <span class="method">${paymentLabel(row,full)}${row.statsOnly?'<small class="statsOnly">仅统计</small>':''}</span>
    <b class="${incoming?'income':''}">${incoming?'+':'−'}${price(row.fen)}</b>
    ${icon('edit',15)}</button>`
}
function details(rows,stats) {
  const shown = filter ? rows.filter(r=>expense(r)&&r.category===filter):rows
  const totals = stats ? null : summary(rows)
  const noRows = filter || stats ? empty(filter?'这个分类还没有支出':'这段时间没有流水')
    : `<div class="empty"><span>${selected===today()?'今天还没有流水':'当天没有流水'}</span><small>按 <kbd>Ctrl</kbd> + <kbd>Enter</kbd> 记一笔</small></div>`
  return `<section class="details">
    <div class="sectionHead"><h2>${stats?'期间':dayName()}流水</h2>
    ${filter?`<button class="removeFilter" data-action="category" data-value="${safe(filter)}">${safe(filter)}${icon('close',13)}</button>`:`<small>${rows.length} 笔</small>`}
    <button class="textLink" data-action="seeAll">查看全部${icon('arrowRight',14)}</button></div>
    ${totals?`<div class="dayTotals">
      <span>${dayName()}收入 <b class="income">${price(totals.incomeFen)}</b></span>
      <span>${dayName()}支出 <b class="expense">${price(totals.expenseFen)}</b></span>
    </div>`:''}
    ${shown.length?(stats?shown.slice(0,8):shown).map(r=>rowHTML(r,stats)).join(''):noRows}</section>`
}
function spendingPanel() {
  const {previous,days,averageFen,previousFen,changeFen,ranking,largest} = Ledger.spendingAnalysis(book.entries,...bounds(),range)
  const difference = fen => (fen>0?'+':'')+price(fen)
  const percent = previousFen ? (changeFen/previousFen).toLocaleString('zh-CN',{style:'percent',signDisplay:'exceptZero',maximumFractionDigits:1}) : '上期无支出'
  const rows = ranking.map(({name,currentFen,previousFen},i)=>`<tr>
    <th scope="row">${currentFen?i+1+'. ':''}${safe(name)}</th>
    <td>${price(previousFen)}</td><td>${price(currentFen)}</td><td>${difference(currentFen-previousFen)}</td>
  </tr>`).join('')
  const top = largest.map(r=>`<button data-action="edit" data-value="${safe(r.id)}">
    <time>${r.date}</time><span>${reviewNote(r)}</span><b>${price(r.fen)}</b>
  </button>`).join('')
  return `<details class="analysis" ${$('.analysis')?.open?'open':''}>
    <summary><strong>消费分析</strong><span>日均消费 <b>${price(averageFen)}</b></span>
      <span>支出${range==='year'?'同比':'环比'} <b>${percent}</b></span>${icon('down',16)}</summary>
    <small>本期共 ${days} 天，含无消费日。上期为 ${rangeText(...previous)}，支出 ${price(previousFen)}，本期变化 ${difference(changeFen)}。</small>
    <div class="analysisGrid">
      <section><h2>消费排行与分类趋势</h2>
        ${rows?`<table><thead><tr><th>分类</th><th>上期</th><th>本期</th><th>增减</th></tr></thead><tbody>${rows}</tbody></table>`:'<small>两期均无支出</small>'}</section>
      <section><h2>大额支出 <small>本期单笔前 5</small></h2>${top||'<small>本期无支出</small>'}</section>
    </div>
  </details>`
}
function home(stats) {
  const previousPlot = $('#plot')
  const restoreKeyboard = document.activeElement.matches('.spend-slot:focus-visible')
  const interval = bounds().join('/')
  const periodRows = inPeriod(book.entries,...bounds())
  const period = summary(periodRows)
  const rows = stats?periodRows:inPeriod(book.entries,selected,selected)
  const monthSummary = stats?period:summary(inPeriod(book.entries,...monthBounds(selected)))
  const {incomeFen,expenseFen} = monthSummary
  const prefix = stats ? '期间' : monthOf(selected) === monthOf(today())?'本月':`${+selected.slice(5,7)}月`
  page.innerHTML = `<section class="metrics">
    ${!stats?metric(dayName()+'支出',summary(rows).expenseFen,'day'):''}
    ${metric(prefix+'支出',expenseFen,'expense')}
    ${metric(prefix+'收入',incomeFen,'income')}
    ${metric(prefix+'结余',incomeFen-expenseFen,'both')}
  </section>
  ${trends(stats,period)}
  ${stats?spendingPanel():''}
  <div class="lower ${stats?'stats':''}">${categoryList(rows,stats)}${details(rows,stats)}</div>`
  $('#plot').dataset.interval = interval
  plot(previousPlot?.dataset.interval !== interval)
  if (restoreKeyboard) $('.spend-slot[tabindex="0"]')?.focus({preventScroll:true})
}

function options(values,selectedValue) {
  return values.map(item=>`<option ${item === selectedValue?'selected':''} value="${safe(item)}">${safe(item)}</option>`).join('')
}
function listPage() {
  page.innerHTML = `<section class="history">
    <div class="filters">
      <label class="search">${icon('search',17)}<input aria-label="搜索流水" type="search" id="query" placeholder="搜索备注、分类或账户" autocomplete="off"></label>
      <select id="kind" aria-label="收支方向"><option value="">全部收支</option><option value="expense">支出</option><option value="income">收入</option></select>
      <select id="category" aria-label="分类筛选"><option value="">全部分类</option>${options([...allCategories(),'未分类'],list.category)}</select>
      <select id="account" aria-label="筛选账户"><option value="">全部账户</option>${options([...accountNames,'仅统计'],list.account)}</select>
      <button class="secondary" data-action="dates">${icon('calendar',16)}${list.start?rangeText(list.start,list.end):'全部日期'}</button>
      <button class="textLink" data-action="clear">重置</button>
    </div>
    <div id="historyRows"></div>
  </section>`
  for (const field of ['query','kind','category','account']) {
    const el = $('#'+field)
    el.value = list[field] || ''
    el.oninput = () => {
      list[field] = el.value
      list.limit = 50
      if (field==='kind' && el.value==='income') list.category = $('#category').value = ''
      if (field==='category' && el.value && list.kind==='income') list.kind = $('#kind').value = ''
      historyRows()
    }
  }
  historyRows()
}
function historyRows() {
  const {query,account,kind,category,start,end,limit} = list
  const term = (query||'').trim().toLowerCase()
  const rows = inPeriod(book.entries,start||'',end||'9999-12-31').filter(row=>{
    const matchesAccount = account==='仅统计' ? row.statsOnly : !account||row.account===account
    return (!kind||row.type===kind) && (!category||row.category===category) && matchesAccount &&
      (!term || [row.note,row.category,row.channel,row.account,row.date,yuan(row.fen).replaceAll(',','')].join(' ').toLowerCase().includes(term))
  })
  const totals = summary(rows)
  const csv = rows.length?'<button class="textLink" id="exportRows">导出明细</button>':''
  const batch = rows.some(expense)?'<button class="textLink" id="recategorize">批量改分类</button>':''
  const rules = book.categoryRules.length?'<button class="textLink" id="categoryRules">分类记忆</button>':''
  $('#historyRows').innerHTML = `<div class="resultCount">共 ${rows.length} 笔 <span>支出 ${price(totals.expenseFen)}</span><span>收入 ${price(totals.incomeFen)}</span>${csv}${batch}${rules}</div>
    ${rows.length ? rows.slice(0,limit).map(r=>`<div class="historyLine">${rowHTML(r,true)}
      ${button('deleteEntry','删除这笔流水','trash',r.id,16)}</div>`).join(''):empty('没有匹配的流水')}
    ${rows.length>limit?'<button class="secondary more" data-action="more">显示更多</button>':''}`
  if (csv) $('#exportRows').onclick = ()=>exportRows(rows)
  if (batch) $('#recategorize').onclick = ()=>recategorizeDialog(rows.filter(expense))
  if (rules) $('#categoryRules').onclick = categoryRulesDialog
}

// 切页与换区间会重建按钮。用新布局中的相对位置移动底色，文字和点击区域始终就位。
function slideSelection(selector,previous) {
  const active = $(selector)
  if (!active || !previous || previous===active.dataset.value) return
  const from = active.parentElement.querySelector(`[data-value="${previous}"]`)?.getBoundingClientRect()
  const to = active.getBoundingClientRect()
  if (!from || !to.width) return
  active.style.setProperty('--from',`translate(${from.left-to.left}px,${from.top-to.top}px) scaleX(${from.width/to.width})`)
  active.classList.add('sliding')
}
function render() {
  const oldPage = $('.nav[aria-current]')?.dataset.value
  const oldRange = $('.ranges [aria-pressed=true]')?.dataset.value
  updateAccounts()
  sidebar()
  toolbar()
  if (view==='all') listPage()
  else if (view==='accounts') accounts()
  else if (view==='review') review()
  else home(view==='stats')
  slideSelection('.nav[aria-current]',oldPage)
  if (oldPage===view) slideSelection('.ranges [aria-pressed=true]',oldRange)
}
function closeMenu() {
  document.body.classList.remove('drawer')
  $('#shade').hidden = true
}
function showDetails(period,kind,category) {
  const [start,end] = period
  go('all',{start,end,kind,category})
}
const actions = {
  go, day:chooseDay, range:chooseRange,
  menu() {
    $('#shade').hidden = !document.body.classList.toggle('drawer')
  },
  month(value) {
    const first = month+'-01'
    const next = monthOf(shift(first,value==='1'?31:-1))
    if (next<=monthOf(today()) && next>='1900-01') {
      month = next
      $('.calendar').outerHTML = calendar()
    }
  },
  today:()=>chooseDay(today()),
  shift:step=>chooseDay(shift(selected,Number(step))),
  pickDay:()=>openRange('day'),
  dates:()=>openRange('list'),
  graph(key) {
    if (graph===key) return
    graph = key
    try {
      if (writable) localStorage.setItem(graphKey,key)
    } catch {
      notify('无法保存图表偏好，本次切换仅当前窗口有效。')
    }
    document.querySelectorAll('.graphs button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.value===key))
    plot()
  },
  metric(key) {
    if (key==='day') return showDetails([selected,selected],'expense')
    showDetails(view==='stats'?bounds():monthBounds(selected),key==='both'?'':key)
  },
  seeAll:()=>showDetails(view==='stats'?bounds():[selected,selected],'',filter),
  category(name) {
    filter = filter===name?'':name
    const rows = inPeriod(book.entries,...(view==='stats'?bounds():[selected,selected]))
    document.querySelectorAll('.category [data-action="category"]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.value===filter))
    $('.details').outerHTML = details(rows,view==='stats')
  },
  expand() {
    expanded = !expanded
    $('.categories').outerHTML = categoryList(inPeriod(book.entries,selected,selected),false)
  },
  account:account=>go('all',{account}),
  clear:()=>go('all'),
  more() {list.limit+=50;historyRows()},
  search() {
    if (view!=='all') go('all')
    $('#query').focus()
    $('#query').select()
  },
  new:category=>entryDialog({category}),
  edit:id=>entryDialog({row:book.entries.find(r=>r.id===id)}),
  deleteEntry:id=>deleteEntry(book.entries.find(r=>r.id===id)),
  editCheck:id=>editCheck(id),
  difference:id=>differenceDialog(id),
  editTransfer:id=>editTransfer(id),
  check:id=>entryDialog({pending:book.pending.find(r=>r.id===id)}),
  batchReview:key=>batchReviewDialog(key),
  ignore:id=>ignorePending(id),
  settings:()=>settingsDialog(),
  import:()=>importDialog(),
  checkpoint:account=>checkpointDialog(account),
  transfer:id=>transferDialog(book.pending.find(row=>row.id===id)),
  linkTransfer:id=>linkTransferDialog(id),
  removeTransfer:id=>removeTransfer(id),
  history:account=>checkpointHistory(account),
  match:id=>matchDialog(id),
  removeCheck:id=>removeCheck(id),
  reviewMore:()=>{list.limit=(list.limit||50)+50;review()},
  close:()=>modal.close()
}
document.addEventListener('click',e=>{
  const btn = e.target.closest('[data-action]')
  if (btn && !btn.disabled) actions[btn.dataset.action](btn.dataset.value)
})
let peeking
function mask() {
  if (!peeking) return
  peeking.innerHTML = `<span>••••••</span>${icon('hide',17)}`
  peeking = null
}
function peek(button) {
  mask()
  peeking = button
  button.innerHTML = `<span>${price(balance(button.dataset.balance))}</span>${icon('show',17)}`
}
document.addEventListener('pointerdown',e=>{
  const btn = e.target.closest('.peek')
  if (!btn || e.button!==0) return
  btn.setPointerCapture(e.pointerId)
  peek(btn)
})
for (const type of ['pointerup','pointercancel','lostpointercapture','visibilitychange','contextmenu']) document.addEventListener(type,mask)
document.addEventListener('focusout',e=>{if(e.target===peeking) mask()})
window.addEventListener('blur',mask)
document.addEventListener('keyup',e=>{if(e.key===' '||e.key==='Enter') mask()})
document.addEventListener('keydown',e=>{
  if (modal.open || e.repeat) return
  if (e.key==='Escape') closeMenu()
  if (e.ctrlKey && e.key.toLowerCase()==='k') {e.preventDefault();actions.search()}
  if (e.ctrlKey && e.key==='Enter') {e.preventDefault();return actions.new()}
  if (e.target.matches('.peek') && (e.key===' '||e.key==='Enter')) {
    e.preventDefault()
    peek(e.target)
  }
})
window.addEventListener('storage',event=>{
  if (!writable || (event.key!==changeKey && event.key!==null)) return
  loadBook()
  render()
})
window.addEventListener('focus',watchDay)
document.addEventListener('visibilitychange',()=>{ if (!document.hidden) watchDay() })
window.addEventListener('DOMContentLoaded',()=>{
  loadBook()
  render()
  watchDay()
})
