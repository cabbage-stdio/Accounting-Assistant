// Exercise the packed app across restarts with a disposable profile and on-disk test ledger.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { fileURLToPath } = require('node:url')
const { setTimeout: delay } = require('node:timers/promises')

const binary = fs.readFileSync(path.resolve(__dirname, '../../output/记账助手.exe'))
assert.ok(binary.includes(Buffer.from('ACCOUNTING_ASSISTANT_TEST_ROOT', 'utf16le')),
  'Build a launcher supporting isolated test profiles first')
const temp = fs.realpathSync(os.tmpdir())
const root = fs.mkdtempSync(path.join(temp, 'AA-ledger-'))
const launcher = path.join(root, '记账助手.exe')
fs.writeFileSync(launcher, binary, {flag:'wx'})
const profile = path.join(root, 'WebView2')
const ledger = path.join(root, 'Data', 'ledger.json')
let lastEndpoint = ''

async function connect(app) {
  // Only this profile's own random loopback port and browser id are accepted.
  for (let i = 0; i < 150 && app.exitCode === null; i++) {
    await delay(100)
    for (const dir of [profile, path.join(profile, 'EBWebView')]) {
      const file = path.join(dir, 'DevToolsActivePort')
      if (!fs.existsSync(file)) continue
      const [port, id] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/)
      if (!/^\d+$/.test(port) || !/^\/devtools\/browser\/[a-f0-9-]+$/i.test(id)) continue
      const endpoint = 'ws://127.0.0.1:' + port + id
      if (endpoint === lastEndpoint) continue
      lastEndpoint = endpoint
      return chromium.connectOverCDP(endpoint, {timeout: 10000})
    }
  }
  throw Error('No new WebView2 endpoint in the isolated profile')
}

// Windows omits hidden windows from Process.MainWindowHandle. Send WM_CLOSE only
// to the titled form on the test process's own UI thread, even when it is hidden.
function closeTestWindow(app) {
  const command = `
    $p = Get-Process -Id ${app.pid} -ErrorAction Stop
    if ($p.Path -ne $env:TEST_LAUNCHER) { throw 'Wrong application' }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TestWindow {
    delegate bool Callback(IntPtr hwnd, IntPtr state);
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(int thread, Callback action, IntPtr state);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
    public static void Close(int thread) {
        EnumThreadWindows(thread, (hwnd, state) => {
            if (GetWindowTextLength(hwnd) > 0) PostMessage(hwnd, 0x10, IntPtr.Zero, IntPtr.Zero);
            return true;
        }, IntPtr.Zero);
    }
}
'@
    foreach ($thread in $p.Threads) { [TestWindow]::Close($thread.Id) }
    if (!$p.WaitForExit(5000)) { exit 1 }
  `
  execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',command],
    {windowsHide:true,env:{...process.env, TEST_LAUNCHER:launcher}})
}

async function run(check,status='本地账本') {
  const app = spawn(launcher, [], {windowsHide:true, stdio:'ignore', env:{
    ...process.env, ACCOUNTING_ASSISTANT_TEST_ROOT:root, WEBVIEW2_USER_DATA_FOLDER:profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=0'
  }})
  let browser
  try {
    browser = await connect(app)
    const [context] = browser.contexts()
    const page = context.pages()[0] || await context.waitForEvent('page', {timeout:10000})
    page.setDefaultTimeout(6000)
    await page.waitForURL('file://**/index.html')
    const relative = path.relative(path.join(root, 'Runtime'), fileURLToPath(page.url()))
    assert.match(relative, /^[0-9a-f]{32}[\\/]index\.html$/i)
    await context.setOffline(true)
    await page.reload()
    assert.equal(await page.evaluate(()=>navigator.onLine), false)
    assert.equal(await page.locator('footer .nav[data-action="settings"] small').textContent(), status)
    await check(page)
  } finally {
    if (browser) await browser.close()
    if (app.exitCode === null && app.pid) {
      try { closeTestWindow(app) }
      catch (error) {
        app.kill()
        await delay(1500)
        throw error
      }
    }
    await delay(600)
    assert.equal(app.exitCode, 0)
  }
}

async function submit(page) {
  await page.locator('dialog [type="submit"]').click()
  await page.locator('dialog').waitFor({state:'hidden'})
}

function ledgerState() {
  const history = path.join(root,'Data','history')
  return {
    json:fs.readFileSync(ledger,'utf8'),
    modified:fs.statSync(ledger,{bigint:true}).mtimeNs,
    backups:fs.readdirSync(history).sort().map(name=>[name,fs.readFileSync(path.join(history,name),'utf8')])
  }
}

async function verifyBillReview(page) {
  const csv = '微信支付账单\n交易时间,收/支,金额,支付方式,商品,交易单号\n2025-04-05 10:08,支出,1,零钱,早点,S1'
  const before = ledgerState()
  const confirm = page.locator('dialog [type=submit]')
  const reviewed = page.locator('dialog [name=reviewed]')
  const file = page.locator('dialog input[type=file]')
  async function preview() {
    await file.setInputFiles({name:'虚构账单.csv',mimeType:'text/csv',buffer:Buffer.from(csv)})
    await page.locator('#statementTotals').waitFor()
    assert.deepEqual(ledgerState(),before)
    await page.getByRole('button',{name:'核对明细入账'}).click()
    await page.locator('.counts').waitFor()
    assert.equal(await reviewed.isChecked(),false)
    assert.equal(await confirm.isDisabled(),true)
    assert.deepEqual(ledgerState(),before)
  }

  await page.locator('[data-action="import"]').click()
  await preview()
  const expense = page.locator('[name=expectedExpense]')
  if (!await expense.isVisible()) await page.locator('details.previewExpect summary').click()
  await expense.fill('1.01')
  if (await reviewed.isEnabled()) await reviewed.check()
  assert.equal(await confirm.isDisabled(),true)
  await expense.press('Enter')
  assert.ok(await page.locator('dialog[open] #preview').isVisible())
  assert.deepEqual(ledgerState(),before)
  await page.locator('dialog .modalActions [data-action=close]').click()
  await page.locator('dialog').waitFor({state:'hidden'})
  assert.deepEqual(ledgerState(),before)

  await page.locator('[data-action="import"]').click()
  await preview()
  await reviewed.check()
  await page.locator('#pickAgain').click()
  await file.waitFor()
  assert.deepEqual(ledgerState(),before)
  await preview()
  await reviewed.check()
  await submit(page)
  const state = ledgerState()
  const book = JSON.parse(state.json)
  assert.equal(book.entries.length,3)
  assert.equal(book.entries.filter(r=>r.fen===100 && r.date==='2025-04-05').length,1)
  assert.equal(book.imports.length,1)
  assert.equal(state.backups.length,before.backups.length+1)
  assert.equal(state.backups.at(-1)[1],before.json)
  console.log('PASS preview, mismatch, cancellation and reselect leave ledger and history untouched until confirmed')
}

async function expense(page, amount, category, note) {
  await page.locator('#toolbar [data-action="new"]').click()
  await page.locator('dialog [name="amount"]').fill(amount)
  await page.locator('dialog [name="account"]').selectOption('微信零钱')
  await page.locator('dialog [name="category"]').selectOption(category)
  await page.locator('dialog [name="note"]').fill(note)
  await submit(page)
}

async function verify(page, balance, spending, count) {
  const peek = page.locator('.savings .peek')
  await peek.hover()
  await page.mouse.down()
  assert.equal(await peek.textContent(), '¥' + balance + '.00')
  await page.mouse.up()
  assert.equal(await peek.textContent(), '••••••')
  assert.equal(await page.locator('.money').first().textContent(), '¥' + spending + '.00')
  assert.equal(await page.locator('.details .entry').count(), count)
  const data = JSON.parse(fs.readFileSync(ledger, 'utf8'))
  assert.equal(data.checkpoints.length, 1)
  assert.equal(data.checkpoints[0].fen, 10000)
  assert.equal(data.entries.length, count)
  assert.equal(data.entries.filter(r => r.category==='吃饭' && r.fen===1500).length, 1)
  if (count === 2) assert.equal(data.entries.filter(r => r.category==='交通' && r.fen===200).length, 1)
  console.log('PASS balance=%d expense=%d entries=%d', balance, spending, count)
}

async function main() {
  await run(async page=>{
    assert.equal(await page.locator('.details .entry').count(), 0)
    assert.ok(await page.locator('.brand img').evaluate(img=>img.complete && img.naturalWidth>0))
    assert.equal(await page.evaluate(()=>typeof globalThis.pdfjsLib),'undefined')
    const engineLoaded = await page.evaluate(async()=>{
      // 用损坏的虚构文件触发按需加载，不依赖本机账单。
      await PdfReader.read(new File(['invalid'],'fixture.pdf')).catch(()=>{})
      return !!(globalThis.pdfjsLib?.getDocument && globalThis.pdfjsWorker?.WorkerMessageHandler)
    })
    assert.ok(engineLoaded)
    console.log('PASS packed icon and on-demand PDF engine load offline')
    await page.locator('[data-action="checkpoint"]').first().click()
    await page.locator('dialog [name="微信零钱"]').fill('100')
    await submit(page)
    await expense(page,'15','吃饭','午饭')
    await verify(page,85,15,1)
  })
  await run(async page=>{
    await verify(page,85,15,1)
    await expense(page,'2','交通','车费')
    await verify(page,83,17,2)
  })
  await run(async page=>{
    await verify(page,83,17,2)
    await verifyBillReview(page)
    const before = JSON.parse(ledgerState().json)
    const csv = '微信支付账单\n交易时间,收/支,金额,商品\n2025-03-30,支出,21,测试午餐\n2025-04-01,收入,9,群收款'
    await page.locator('[data-action=import]').click()
    await page.locator('dialog input[type=file]').setInputFiles({name:'虚构跨月.csv',mimeType:'text/csv',buffer:Buffer.from(csv)})
    await page.locator('#statementTotals').waitFor()
    assert.deepEqual(JSON.parse(ledgerState().json),before)
    const balance = await page.evaluate(()=>window.Ledger && accountState['微信零钱'].fen)
    await submit(page)
    const saved = JSON.parse(ledgerState().json)
    assert.equal(saved.statements.length,1)
    assert.equal(saved.statements[0].months.length,2)
    assert.deepEqual({...saved,statements:[]},before)
    assert.doesNotMatch(JSON.stringify(saved.statements),/测试午餐|虚构跨月/)
    assert.equal(await page.evaluate(()=>accountState['微信零钱'].fen),balance)
  })
  const imported = fs.readFileSync(ledger,'utf8')
  await run(async page=>{
    await page.locator('[data-action=import]').click()
    await page.locator('.statementHistory button').click()
    assert.match(await page.locator('#statementTotals').innerText(),/¥21.00/)
    await page.locator('[name=statementMonth]').selectOption('2025-04')
    assert.match(await page.locator('#statementTotals').innerText(),/¥9.00/)
    await submit(page)
    assert.equal(ledgerState().json,imported)
    console.log('PASS saved statement only, relaunch and monthly totals without ledger changes')
    await page.locator('footer .nav[data-action="settings"]').click()
    await page.getByRole('button',{name:'清空账本',exact:true}).click()
    assert.ok(await page.locator('dialog [type=submit]').isDisabled())
    await page.locator('[name=confirmClear]').check()
    await submit(page)
    assert.deepEqual(JSON.parse(fs.readFileSync(ledger,'utf8')),await page.evaluate(()=>Book.create()))
  })
  await run(async page=>{
    assert.equal(await page.locator('.entry').count(),0)
    await page.locator('footer .nav[data-action="settings"]').click()
    await page.locator('#previous').click()
    await submit(page)
    assert.equal(fs.readFileSync(ledger,'utf8'),imported)
    console.log('PASS clear, relaunch, recover entries, checkpoints and import receipts')
    await page.getByRole('button',{name:'记一笔',exact:true}).click()
    await page.locator('[name=amount]').fill('8')
    await submit(page)
  })
  // 损坏的只是临时测试副本。只有确认恢复之后才允许改写。
  fs.writeFileSync(ledger,'{')
  await run(async page=>{
    assert.equal(fs.readFileSync(ledger,'utf8'),'{')
    await page.locator('footer .nav[data-action="settings"]').click()
    await page.locator('#previous').click()
    await page.locator('dialog [type=submit]').click()
    await page.locator('dialog').waitFor({state:'hidden'})
    assert.equal(fs.readFileSync(ledger,'utf8'),imported)
    console.log('PASS native import, read-only protection and confirmed recovery')
  },'只读 · 检查备份')
  const dailyBill = '微信支付账单\n交易时间,收/支,金额,支付方式,商品,交易单号\n'+
    '2025-06-01 11:00,支出,15,零钱通,午餐,D1\n2025-06-01 11:00,支出,15,零钱通,午餐,D2\n'+
    '2025-06-01 15:00,支出,5,招商银行,车票,D3\n2025-06-01 20:00,收入,50,/,收款,D4'
  const openDaily = async page=>{
    await page.locator('[data-action=import]').click()
    await page.locator('dialog input[type=file]').setInputFiles({name:'虚构.csv',mimeType:'text/csv',buffer:Buffer.from(dailyBill)})
    await page.locator('#directImport').click()
  }
  const balances = page=>page.evaluate(()=>accountNames.map(name=>accountState[name].fen))
  let before
  await run(async page=>{
    before = await balances(page)
    await openDaily(page)
    await submit(page)
    assert.equal(await page.locator('.details .statsOnly').count(),4)
    assert.equal(await page.locator('.dayTotals .income').textContent(),'¥50.00')
    assert.equal(await page.locator('.dayTotals .expense').textContent(),'¥35.00')
    assert.deepEqual(await balances(page),before)
  })
  await run(async page=>{
    assert.equal(JSON.parse(ledgerState().json).entries.filter(row=>row.statsOnly).length,4)
    assert.deepEqual(await balances(page),before)
    const original = ledgerState()
    await openDaily(page)
    assert.match(await page.locator('#modalTitle').innerText(),/没有新增流水/)
    await submit(page)
    assert.deepEqual(ledgerState(),original)
    console.log('PASS daily import, four individual entries, unchanged balances and idempotent relaunch')
    assert.equal(JSON.parse(original.json).version,2)
    await page.locator('footer .nav[data-action="settings"]').click()
    await page.locator('#importHistory').click()
    await page.locator('[data-batch]').first().click()
    await page.locator('dialog [name=confirmUndo]').check()
    await submit(page)
    assert.deepEqual(await balances(page),before)
    assert.equal(JSON.parse(ledgerState().json).entries.filter(row=>row.statsOnly).length,0)
  })
  await run(async page=>{
    const restored = JSON.parse(ledgerState().json)
    assert.equal(restored.entries.filter(row=>row.statsOnly).length,0)
    assert.ok(restored.statements.some(s=>s.start==='2025-06-01'))
    assert.deepEqual(await balances(page),before)
    await openDaily(page)
    assert.match(await page.locator('#modalTitle').innerText(),/导入每日账本/)
    console.log('PASS v2 batch undo survives relaunch, original summary retained and re-import available')
  })
}

main().finally(async()=>{
  assert.equal(fs.realpathSync(root), root)
  assert.equal(path.dirname(root), temp)
  assert.match(path.basename(root), /^AA-ledger-[A-Za-z0-9]{6}$/)
  // WebView2 的后台进程可能比测试窗口稍晚释放配置文件。
  await fs.promises.rm(root, {recursive:true, maxRetries:10, retryDelay:150})
}).catch(error=>{ console.error(error); process.exitCode = 1 })
