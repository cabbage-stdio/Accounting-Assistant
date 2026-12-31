(() => {
  'use strict'

  const ledger = typeof module === 'undefined' ? Ledger : require('../domain/ledger.js')
  const maxBytes = 16 * 1024 * 1024
  const maxRows = 30000
  const maxColumns = 128
  const utf8 = new TextDecoder('utf-8', {fatal:true})
  const fail = message => { throw new Error(message) }

  // 带引号的备注可跨行，错误位置始终指向记录开始的物理行。
  function csv(bytes) {
    let text
    try { text = utf8.decode(bytes) }
    catch { text = new TextDecoder('gb18030', {fatal:true}).decode(bytes) }
    if (text.includes('\0')) fail('请将表格另存为 UTF-8 CSV')
    const lines = []
    let cells = [], value = '', quoted = false, closed = false, line = 1, start = 1
    for (let i = 0; i <= text.length; i++) {
      const ch = text[i]
      const newline = ch === '\n' || ch === '\r'
      if (ch === '\r' && text[i+1] === '\n') i++
      if (quoted) {
        if (ch === '"' && text[i+1] === '"') { value += '"'; i++ }
        else if (ch === '"') { quoted = false; closed = true }
        else if (ch == null) fail('第 ' + start + ' 行的引号未闭合')
        else value += newline ? '\n' : ch
      } else if (ch === ',' || newline || ch == null) {
        if (cells.length >= maxColumns) fail('列数过多，请只保留交易明细列')
        cells.push(value.trim())
        value = ''
        closed = false
        if (ch !== ',') {
          if (cells.some(Boolean)) lines.push({line:start,cells})
          cells = []
          start = line + 1
        }
      } else if (ch === '"' && !closed && !value.trim()) quoted = true
      else if (closed && ch.trim()) fail('第 ' + start + ' 行的引号格式异常')
      else value += ch
      if (newline) line++
      if (value.length > 32768 || lines.length > maxRows) fail('单元格过长或超过 3 万行，请分批导入')
    }
    return lines
  }

  // 只解压单表 XLSX 的指定 XML 到内存；同时限制目录声明的大小和实际输出。
  async function xlsx(bytes) {
    const view = new DataView(bytes.buffer)
    const u16 = i => view.getUint16(i,true)
    const u32 = i => view.getUint32(i,true)
    let end = bytes.length - 22
    while (end > 0 && u32(end) !== 0x06054b50) end--
    if (end <= 0 || u16(end+10) > 1024) fail('无法识别此 XLSX，请先解密或另存为 CSV')
    const files = new Map()
    let index = u32(end+16), sheet
    for (let i = 0; i < u16(end+10); i++) {
      if (u32(index) !== 0x02014b50) fail('XLSX 目录损坏')
      const next = index + 46 + u16(index+28)
      const name = utf8.decode(bytes.subarray(index+46,next))
      if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
        if (sheet) fail('请只保留一张账单工作表，或将指定表另存为 CSV')
        sheet = name
      }
      if (files.has(name)) fail('XLSX 包含重复文件')
      files.set(name,index)
      index = next + u16(index+30) + u16(index+32)
    }
    if (!sheet || !files.has('xl/workbook.xml')) fail('未找到 XLSX 工作表')
    let remaining = 2 * maxBytes
    const crcTable = Array.from({length:256},(_,n) => {
      for (let b = 0; b < 8; b++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
      return n
    })
    async function xml(name) {
      const i = files.get(name), offset = u32(i+42)
      const method = u16(i+10), size = u32(i+24)
      const start = offset + 30 + u16(offset+26) + u16(offset+28)
      const stop = start + u32(i+20)
      if (u32(offset) !== 0x04034b50 || stop > bytes.length || u16(i+8) & 1 || ![0,8].includes(method)) {
        fail('不支持加密或损坏的 XLSX，请另存为 CSV')
      }
      remaining -= size
      if (remaining < 0) fail('表格解压后过大，请按月导入')
      let stream = new Blob([bytes.subarray(start,stop)]).stream()
      if (method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'))
      const reader = stream.getReader(), data = new Uint8Array(size)
      let written = 0, crc = -1
      while (true) {
        const {done,value} = await reader.read()
        if (done) break
        if (written + value.length > size) {
          await reader.cancel()
          fail('XLSX 解压大小异常')
        }
        for (const b of value) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255]
        data.set(value,written)
        written += value.length
      }
      if (written !== size || (~crc >>> 0) !== u32(i+16)) fail('XLSX 校验失败，请重新导出')
      const content = utf8.decode(data)
      if (/<!DOCTYPE|<!ENTITY/i.test(content)) fail('不支持此 XLSX 结构')
      const doc = new DOMParser().parseFromString(content,'application/xml')
      if (doc.getElementsByTagName('parsererror').length) fail('XLSX 内容损坏')
      return doc
    }
    const tags = (el,name) => el.getElementsByTagNameNS('*',name)
    const strings = el => Array.from(tags(el,'t'),node => node.textContent).join('').trim()
    const workbook = await xml('xl/workbook.xml')
    if (/^(1|true)$/i.test(tags(workbook,'workbookPr')[0]?.getAttribute('date1904'))) {
      fail('1904 年日期制请另存为 CSV 导入')
    }
    const shared = files.has('xl/sharedStrings.xml') ?
      Array.from(tags(await xml('xl/sharedStrings.xml'),'si'),strings) : []
    const rows = tags(await xml(sheet),'row')
    if (rows.length > maxRows) fail('表格超过 3 万行，请分批导入')
    const lines = []
    let characters = 0
    for (const row of rows) {
      const line = Number(row.getAttribute('r') ?? lines.length + 1)
      if (!Number.isSafeInteger(line) || line < 1) fail('XLSX 行号异常')
      const cells = [], numeric = new Set()
      let error = ''
      for (const cell of tags(row,'c')) {
        const ref = cell.getAttribute('r')
        const letters = ref?.match(/^([A-Z]+)\d+$/)?.[1]
        const col = ref == null ? cells.length :
          Array.from(letters || '').reduce((v,c) => v*26 + c.charCodeAt(0)-64,0)-1
        if (col < 0 || col >= maxColumns || col in cells) fail('XLSX 列位置异常或超过 128 列')
        const type = cell.getAttribute('t')
        let value = tags(cell,'v')[0]?.textContent.trim() || ''
        if (tags(cell,'f').length || type === 'e' || type === 'b') error = '含公式或错误单元格，请先另存为纯值'
        else if (type === 's') {
          if (!/^\d+$/.test(value) || shared[value] == null) fail('XLSX 文本引用异常')
          value = shared[value]
        } else if (type === 'inlineStr') value = strings(cell)
        else if (!type || type === 'n') numeric.add(col)
        characters += value.length
        if (value.length > 32768 || characters > 2*maxBytes) fail('表格文字过多，请分批导入')
        cells[col] = value
      }
      if (error || cells.some(Boolean)) lines.push({line,cells,numeric,error})
    }
    return lines
  }

  const aliases = {
    date:['交易日期','记账日期','入账日期','日期'],
    time:['交易时间','时间','付款时间','交易创建时间','交易发生时间','交易日期时间','交易日期/时间','交易日期及时间','记账时间','入账时间'],
    direction:['收/支','收入/支出','收支','收支类型','收支方向','借贷标志','借贷方向','借贷','收支标志','收支类别','方向'],
    amount:['金额','交易金额','发生额','发生金额','本币金额','人民币金额','交易金额人民币','收支金额'],
    debit:['支出金额','支出','借方','借方金额','借方发生额','付方发生额','转出金额','支出额'],
    credit:['收入金额','收入','贷方','贷方金额','贷方发生额','收方发生额','转入金额','收入额'],
    currency:['币种','货币','交易币种'],
    method:['支付方式','付款方式','收/付款方式','收付款方式','实际账户','扣款账户','账户','支付账户'],
    category:['分类','类别','消费分类','交易分类','交易类型'],
    note:['备注','附言','用途'], product:['商品','商品说明','商品名称','摘要','交易摘要','交易名称'],
    merchant:['交易对方','对方户名','对手名称','对方名称','对手户名','商家名称','商户名称'],
    externalId:['交易单号','交易订单号','交易号','交易流水号','银行流水号','流水号','交易编号','交易序号','交易ID'],
    status:['交易状态','当前状态','状态'], refund:['成功退款','退款金额']
  }
  const clean = text => text.normalize('NFKC').replace(/\s+/g,'').replace(/\((?:元|人民币元?|CNY)\)$/,'')
  function headers(cells) {
    const names = cells.map(clean)
    const fields = {}
    for (const [key,options] of Object.entries(aliases)) {
      const field = options.find(name => names.includes(name))
      if (field) fields[key] = names.indexOf(field)
    }
    return fields
  }
  const hasDate = f => f.date != null || f.time != null
  const hasAmount = f => f.amount != null || f.debit != null || f.credit != null

  function sourceOf(lines,header) {
    const meta = lines.slice(0,header+1).map(r=>r.cells.join(' ')).join('\n')
    if (/微信支付|微信账单|微信交易|财付通/.test(meta) || /当前状态.*交易单号.*商户单号/.test(meta)) return '微信支付'
    if (/支付宝|收\/付款方式|交易订单号.*商家订单号/.test(meta)) return '支付宝'
    if (/银行|借方|贷方|借贷|余额|交易金额|支出金额|收入金额/.test(meta)) return '银行卡'
    return '通用'
  }

  function dateOf(value) {
    const match = /^(\d{4})(?:[-/.年](\d{1,2})[-/.月](\d{1,2})日?|(\d{2})(\d{2}))$/.exec(value)
    if (!match) return ''
    const date = [match[1],(match[2] || match[4]).padStart(2,'0'),(match[3] || match[5]).padStart(2,'0')].join('-')
    return date >= '1900-01-01' && date <= ledger.today() &&
      Number.isFinite(Date.parse(date)) && ledger.shift(date,0) === date ? date : ''
  }

  function stamp(raw,numericDate,time,numericTime) {
    // Excel 数值日期从 1900 年 3 月起可用固定偏移，与本地时区无关。
    if (numericDate && /^\d{2,5}(?:\.\d+)?$/.test(raw) && Number(raw) >= 61) {
      const iso = new Date(Math.round((Number(raw)-25569)*86400)*1000).toISOString()
      raw = iso.slice(0,!Number.isInteger(Number(raw)) && !time ? 19 : 10)
    }
    const parts = raw.split(/[T\s]+/)
    if (parts.length > 2 || (parts[1] && time)) fail('交易日期与时间冲突')
    const date = dateOf(parts[0])
    if (!date) fail('交易日期无效或晚于今天')
    time = time || parts[1]
    if (!time) return {date,time:'00:00',dateOnly:true}
    if (numericTime && /^0(?:\.\d+)?$/.test(time)) {
      time = new Date(Math.round(Number(time)*86400)*1000).toISOString().slice(11,19)
    }
    const match = /^(\d{1,2}):?(\d{2})(?::?(\d{2})(?:\.\d+)?)?$/.exec(time)
    if (!match || +match[1]>23 || +match[2]>59 || +match[3]>59) fail('交易时间无效')
    return {date,time:match[1].padStart(2,'0') + ':' + match[2]}
  }

  function money(text) {
    const cleaned = text.normalize('NFKC').replace(/^([+-]?)¥\s*/,'$1').replace(/元$/,'').trim()
    if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(cleaned)) fail('金额格式无效，最多两位小数')
    const absolute = cleaned.replace(/^[+-]|,/g,'')
    if (/^0+(?:\.0+)?$/.test(absolute)) return 0
    return ledger.parseFen(absolute) ?? fail('金额超出范围')
  }

  function transaction(row,fields,width) {
    const {line,cells,numeric,error} = row
    if (error) fail(error)
    if (cells.slice(width).some(Boolean)) fail('明细列数超过表头，请检查逗号与引号')
    const get = key => cells[fields[key]] || ''
    const currency = get('currency')
    if (currency && !/^(?:人民币(?:元)?|CNY|RMB|156)$/i.test(currency)) fail('仅支持人民币')
    const dateColumn = fields.date ?? fields.time
    const split = dateColumn !== fields.time
    const dateTime = stamp(cells[dateColumn] || '',numeric?.has(dateColumn),
      split && get('time'),split && numeric?.has(fields.time))
    const direction = get('direction')
    const sign = text => /^[-－]/.test(text) ? 'expense' : /^[+＋]/.test(text) ? 'income' : ''
    let type = /^(?:支出|支|借|借方|付款|转出|出账|出|D)$/.test(direction) ? 'expense' :
      /^(?:收入|收|贷|贷方|收款|转入|入账|入|C|\+)$/.test(direction) ? 'income' : ''
    const unclear = direction && !type
    let fen, reason = ''
    if (fields.debit != null || fields.credit != null) {
      const amount = text => !text || text === '-' ? 0 : money(text)
      const debit = amount(get('debit')), credit = amount(get('credit'))
      if (debit && credit) fail('借贷两列同时有金额')
      fen = debit || credit
      const side = debit ? 'expense' : 'income'
      if (type && side !== type || credit && sign(get('credit')) === 'expense') reason = '借贷方向冲突'
      type = side
    } else {
      const value = get('amount')
      fen = money(value)
      const signed = sign(value.replace(/^[¥￥]\s*/,''))
      if (signed && type && type !== signed) reason = '金额符号与收支方向冲突'
      if (!type) {
        if (!signed || direction) reason = '收支方向待确认'
        type = signed || 'expense'
      }
    }
    if (!fen) fail('金额为空或为零')
    const status = get('status'), category = get('category'), product = get('product')
    // 在逐笔核对原因被退款、互转等覆盖前，区分明确的收支和补给核对表单的默认方向。
    const skip = /失败|关闭|未支付|未付款|待支付|待付款|已取消|交易取消|已撤销|处理中|未完成/.test(status)?'failed':
      /^(?:\/|中性(?:交易)?|不计(?:入)?收支|不计入收入和支出)$/.test(clean(direction))?'neutral':
      reason || unclear?'unknown':''
    const merchant = get('merchant'), memo = get('note')
    const note = [...new Set([merchant,product,memo].filter(v=>v && v !== '/'))].join(' · ')
    const kind = [category,product,merchant,memo,status,direction].join(' ')
    if (/[+＋]|组合支付/.test(get('method'))) reason = '组合支付待确认'
    else if (/退款|退货|冲正|撤销|退回|退费/.test(kind) || (get('refund') && get('refund') !== '-' && money(get('refund')))) reason = '退款或冲正待确认'
    else if (/转账|提现|充值|转入|转出|还款|不计收支|不计入收支|理财/.test(kind)) reason = '资金流向待确认'
    else if (status && !/^(?:交易成功|支付成功|已支付|已转账|已入账|已存入零钱|已收钱|已收款|对方已收钱|已到账|成功|正常|已完成|交易完成)$/.test(status)) reason = '交易状态待确认'
    let externalId = get('externalId')
    if (externalId === '/' || externalId === '-') externalId = ''
    const uncertainId = /^[\d.]+e[+-]?\d+$/i.test(externalId) || (numeric?.has(fields.externalId) && externalId.length > 15)
    if (uncertainId) {
      externalId = ''
      reason = '交易单号精度待确认'
    }
    return {line,...dateTime,type,fen,externalId,method:get('method'),note,category,reason,
      ...(uncertainId?{uncertainId:true}:{}),...(skip?{summarySkip:skip}:{})}
  }

  const emptyTotals = ()=>({incomeFen:0,expenseFen:0,incomeCount:0,expenseCount:0,neutralCount:0,failedCount:0,unknownCount:0})

  function statement({rows,source},hash) {
    const byDay = new Map(), byMonth = new Map()
    for (const {date,type,fen,summarySkip} of rows) {
      const month = date.slice(0,7)
      if (!byDay.has(date)) byDay.set(date,{date,...emptyTotals()})
      if (!byMonth.has(month)) byMonth.set(month,{month,...emptyTotals()})
      for (const sums of [byDay.get(date),byMonth.get(month)]) {
        sums[(summarySkip || type)+'Count']++
        if (!summarySkip) sums[type+'Fen'] += fen
      }
    }
    const days = [...byDay.values()].sort((a,b)=>a.date.localeCompare(b.date))
    const months = [...byMonth.values()].sort((a,b)=>a.month.localeCompare(b.month))
    return {hash,source,start:days[0].date,end:days.at(-1).date,months,days}
  }

  function totals(periods) {
    const sums = emptyTotals()
    for (const period of periods) {
      for (const key of Object.keys(sums)) sums[key] += period[key]
    }
    return sums
  }

  function parseLines(lines) {
    const rows = [], errors = []
    let header = -1, fields, seenDate = false, seenAmount = false
    for (let i = 0; i < Math.min(lines.length,200); i++) {
      const f = headers(lines[i].cells)
      seenDate ||= hasDate(f)
      seenAmount ||= hasAmount(f)
      if (hasDate(f) && hasAmount(f)) { fields = f; header = i; break }
    }
    if (header < 0) fail(!seenDate ? '未找到交易日期或交易时间列' :
      !seenAmount ? '未找到金额或借贷金额列' : '日期和金额必须在同一行表头中')
    const names = lines[header].cells.map(clean)
    const width = names.findLastIndex(Boolean) + 1
    for (const col of Object.values(fields)) {
      if (names.lastIndexOf(names[col]) !== col) fail('表头有重名列，请只保留一组交易字段')
    }
    const source = sourceOf(lines,header)
    const meta = lines.slice(0,header).map(r=>r.cells.join(' ')).join('\n')
    const cutoff = /(?:终止时间|结束时间|截止日期|截止时间|更新至)[：:\[【\s]*(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)(?:[ T]+(\d{1,2}:\d{2}(?::\d{2})?))?/.exec(meta)
    const through = cutoff && (!cutoff[2] || /^23:59(?::59)?$/.test(cutoff[2])) ? dateOf(cutoff[1]) : ''
    for (const row of lines.slice(header+1)) {
      try { rows.push(transaction(row,fields,width)) }
      catch (error) { errors.push({line:row.line,message:error.message}) }
    }
    if (!rows.length && !errors.length) fail('表头后没有交易明细')
    return {rows,errors,source,through}
  }

  // 招行「交易流水」不列每页小计，按记账顺序用相邻两笔的联机余额校验，跨页不重置。
  function cmbPdf(pages) {
    const rows = []
    const names = ['记账日期','货币','交易金额','联机余额','交易摘要','对手信息']
    const fields = {date:0,currency:1,amount:2,product:3,direction:4}
    let period, previousBalanceFen
    for (const [index,page] of pages.entries()) {
      const number = index+1
      const reject = message=>fail('PDF 第 '+number+' 页 · '+message)
      const items = page.items.filter(a=>a.str.trim()).sort((a,b)=>b.y-a.y || a.x-b.x)
      const header = items.find(a=>clean(a.str)===names[0])
      const columns = header && items.filter(a=>Math.abs(a.y-header.y)<1).sort((a,b)=>a.x-b.x)
      if (!columns || columns.length!==names.length || columns.some((a,i)=>clean(a.str)!==names[i])) {
        reject('未识别招行交易流水完整表头，请使用银行原始文件')
      }
      const meta = items.filter(a=>a.y>header.y).map(a=>clean(a.str))
      const accounts = meta.filter(s=>/^账号:.+/.test(s))
      if (!index) {
        period = meta.find(s=>/^\d{4}-\d\d-\d\d--\d{4}-\d\d-\d\d$/.test(s))?.split('--')
        if (!period || !dateOf(period[0]) || !dateOf(period[1]) || period[0]>period[1]) reject('交易日期范围无效')
        if (!meta.includes('招商银行交易流水') || accounts.length!==1) reject('未识别招行单账户流水')
      } else if (accounts.length || meta.includes('招商银行交易流水')) {
        reject('出现另一份账单，请按单个账户分别导入')
      }
      const footers = items.filter(a=>a.y<page.height/10 && a.x>columns[5].x && /^\d+\/\d+$/.test(clean(a.str)))
      if (footers.length!==1 || clean(footers[0].str)!==number+'/'+pages.length) reject('页码不符，请检查是否缺页或顺序有误')
      const amountLabel = items.find(a=>a.y<header.y && header.y-a.y<4*header.height &&
        Math.abs(a.x-columns[2].x)<1 && clean(a.str)==='Amount')
      if (!amountLabel) reject('未识别招行交易金额英文表头')

      // 前五列同一基线左对齐。对手信息可能换行且含个人信息，不用它定位或填充备注。
      const lines = []
      for (const item of items) {
        if (item.y>=amountLabel.y || item.y<=footers[0].y || item.x>=columns[5].x-1) continue
        // 仅跳过末页底部的说明，不能让明细内的横线截断后续流水。
        if (number===pages.length && item.y<page.height/8 && item.x<=header.x && /^[—―-]{4,}$/.test(item.str.trim())) {
          if (items.some(a=>a.y<item.y && a.y>footers[0].y && a.x>columns[1].x-1 && a.x<columns[5].x-1)) {
            reject('页尾说明区出现交易字段，请检查版式')
          }
          break
        }
        if (!lines.length || lines.at(-1)[0].y-item.y>=1) lines.push([])
        lines.at(-1).push(item)
      }
      if (!lines.length) reject('没有可核对的交易明细')
      for (const [i,line] of lines.entries()) {
        const position = i+1
        const invalid = message=>reject('第 '+position+' 笔 · '+message)
        line.sort((a,b)=>a.x-b.x)
        if (line.length!==5 || line.some((a,k)=>Math.abs(a.x-columns[k].x)>=1)) invalid('交易字段缺失或位置异常')
        const [date,currency,amount,balance,summary] = line.map(a=>a.str.trim().normalize('NFKC'))
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || date<period[0] || date>period[1] || (rows.length && date<rows.at(-1).date)) {
          invalid('记账日期超出范围或顺序异常')
        }
        if (!/^[+-]?[\d,]+\.\d\d$/.test(amount)) invalid('交易金额格式无效')
        if (!/^[+-]?[\d,]+\.\d\d$/.test(balance)) invalid('联机余额格式无效')
        const cells = [date,currency,amount,summary,amount.startsWith('-')?'支出':'收入']
        let row, balanceFen
        try {
          row = transaction({line:rows.length+1,cells},fields,cells.length)
          balanceFen = money(balance)*(balance.startsWith('-')?-1:1)
        } catch (error) { invalid(error.message) }
        const changeFen = row.type==='expense'?-row.fen:row.fen
        if (previousBalanceFen!==undefined && previousBalanceFen+changeFen!==balanceFen) {
          invalid('交易金额与联机余额变动不符，请检查流水是否连续')
        }
        previousBalanceFen = balanceFen
        rows.push({...row,page:number,position})
      }
    }
    return {rows,errors:[],source:'银行卡',account:'招商银行',through:'',pdfPages:pages.length}
  }

  // 中国银行「账本明细清单」每页各有一份收支合计。整份校验通过才交给预览。
  function bocPdf(pages) {
    const rows = []
    const names = ['交易卡号/账号','记账日期时间','币种','交易金额','交易类型','交易分类','交易渠道','交易附言及备注','对方卡号/账号','对方账户名称']
    const fields = {time:0,currency:1,amount:2,direction:3,product:4,category:5,note:6}
    const center = a=>a.x+a.width/2
    let card, period
    for (const [index,page] of pages.entries()) {
      const number = index+1
      const reject = message=>fail('PDF 第 '+number+' 页 · '+message)
      const items = page.items.filter(a=>a.str.trim()).sort((a,b)=>b.y-a.y || a.x-b.x)
      if (!items.some(a=>clean(a.str)==='中国银行账本明细清单')) {
        reject('请选择中国银行「账本明细清单」或招商银行「交易流水」文字版 PDF')
      }
      const header = items.find(a=>clean(a.str)===names[0])
      const columns = header && items.filter(a=>Math.abs(a.y-header.y)<1).sort((a,b)=>a.x-b.x)
      if (!columns || columns.length!==names.length || columns.some((a,i)=>clean(a.str)!==names[i])) {
        reject('未识别完整表头，请使用银行原始文件')
      }
      const footer = items.find(a=>clean(a.str)==='页数:' && a.y<header.y)
      const pageNo = footer && items.find(a=>Math.abs(a.y-footer.y)<1 && a.x>footer.x)
      if (!pageNo || clean(pageNo.str)!==number+'/'+pages.length) reject('页码不符，请检查是否缺页或顺序有误')
      const meta = items.filter(a=>a.y>header.y).map(a=>clean(a.str))
      const range = meta.find(s=>s.startsWith('交易日期:'))?.match(/^交易日期:(\d{4}-\d\d-\d\d)至(\d{4}-\d\d-\d\d)$/)
      if (!range || !dateOf(range[1]) || !dateOf(range[2]) || range[1]>range[2] || period && range[0]!==period) {
        reject('交易日期范围无效或各页不一致')
      }
      period = range[0]
      function total(label) {
        const values = meta.filter(s=>s.startsWith(label+':'))
        const value = values[0]?.slice(label.length+1)
        if (values.length!==1 || !/^[\d,]+\.\d\d$/.test(value)) reject(label+'格式无效')
        try { return money(value) }
        catch { reject(label+'金额无效') }
      }
      // 按基线组合文本，忽略大号水印。换行备注和对方账号不参与定位，也不写入账本。
      const lines = []
      for (const item of items) {
        if (item.y>=header.y-1 || item.y<=footer.y+1 || item.height>header.height) continue
        if (!lines.length || lines.at(-1)[0].y-item.y>=1) lines.push([])
        lines.at(-1).push(item)
      }
      const start = rows.length
      for (const line of lines) {
        if (!line.some(a=>center(a)<columns[4].x)) continue
        const position = rows.length-start+1
        const invalid = message=>reject('第 '+position+' 笔 · '+message)
        function column(i) {
          const label = columns[i]
          // 金额靠右，其他单元格居中。
          const near = a=>i===3 ? Math.abs(a.x+a.width-label.x-label.width) : Math.abs(center(a)-center(label))
          const matches = line.filter(a=>near(a)<header.height)
          if (matches.length!==1) invalid(names[i]+'缺失或位置异常')
          return matches[0].str.trim()
        }
        const current = column(0)
        if (card && current!==card) invalid('含多个卡号或账号，请按单张卡分别导出')
        card = current
        const timestamp = column(1), currency = column(2), amount = column(3).normalize('NFKC')
        if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(timestamp) || timestamp.slice(0,10)<range[1] || timestamp.slice(0,10)>range[2]) {
          invalid('记账日期时间无效或超出账单范围')
        }
        if (!/^[+-]?[\d,]+\.\d\d$/.test(amount)) invalid('交易金额格式无效')
        const memo = line.find(a=>a.x>columns[6].x+columns[6].width && a.x<columns[8].x && /^附言[：:]/.test(a.str))
        const note = memo?.str.slice(3,131).trim().replace(/[A-Za-z0-9*$_-]+/g,part=>/\d{4}/.test(part)?'••••':part) || ''
        const cells = [timestamp,currency,amount,amount.startsWith('-')?'支出':'收入',column(4),column(5),note]
        try {
          const row = transaction({line:rows.length+1,cells},fields,cells.length)
          if (/^(微信支付|财付通)/.test(note)) row.channel = '微信支付'
          else if (/^支付宝/.test(note)) row.channel = '支付宝'
          rows.push({...row,page:number,position})
        } catch (error) { invalid(error.message) }
      }
      if (rows.length===start) reject('没有可核对的交易明细')
      const {incomeFen,expenseFen} = ledger.summary(rows.slice(start))
      if (incomeFen!==total('总收入') || expenseFen!==total('总支出')) reject('明细与本页收支合计不符，已停止导入')
    }
    // 银行账本可能筛选过交易或只覆盖当天的一部分，不自动推进账户截止日。
    return {rows,errors:[],source:'银行卡',account:'中国银行',through:'',pdfPages:pages.length}
  }

  async function parse(file) {
    try {
      if (!file?.size || file.size > maxBytes) fail('请选择非空且不超过 16 MB 的文件')
      if (/\.pdf$/i.test(file.name)) {
        const pages = await PdfReader.read(file)
        if (!pages.length) fail('PDF 没有可读取的页面')
        return pages[0].items.some(a=>clean(a.str)==='招商银行交易流水')?cmbPdf(pages):bocPdf(pages)
      }
      if (!/\.(xlsx|csv)$/i.test(file.name)) fail('请选择 CSV、XLSX 或中行、招行文字版 PDF 文件')
      const bytes = new Uint8Array(await file.arrayBuffer())
      return parseLines(/\.xlsx$/i.test(file.name) ? await xlsx(bytes) : csv(bytes))
    } catch (error) {
      const message = error.constructor === Error ? error.message : '文件无法读取，请检查格式、编码或是否已解密'
      return {rows:[],errors:[{line:0,message}],source:'通用'}
    }
  }
  const api = {parse,statement,totals}
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else globalThis.BillParser = api
})()
