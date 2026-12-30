const assert = require('node:assert/strict')
const {pathToFileURL} = require('node:url')
const {resolve} = require('node:path')
const {chromium} = require('playwright')
const {PDFDocument,degrees} = require('pdf-lib')

// 仅用虚构 PDF 测试文字提取和坐标。此处不涉及真实账单或格式匹配。
async function sample(count, options={}) {
  const doc = await PDFDocument.create()
  for (let number = 1; number <= count; number++) {
    const page = doc.addPage([600,800])
    if (options.rotated === number) page.setRotation(degrees(90))
    if (options.blank !== number) page.drawText('Test ' + number, {x:35,y:684,size:14})
  }
  return doc.saveAsBase64()
}

async function main() {
  const browser = await chromium.launch({channel:'msedge',headless:true})
  try {
    const page = await browser.newPage({offline:true})
    const requests = [], errors = []
    page.on('request',request=>requests.push(request.url()))
    page.on('pageerror',error=>errors.push(error.message))
    page.on('console',message=>{
      if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text())
    })
    await page.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href)
    assert.ok(await page.evaluate(()=>!!globalThis.PdfReader))
    assert.equal(await page.evaluate(()=>typeof globalThis.pdfjsLib),'undefined')
    const read = encoded=>page.evaluate(b64=>{
      const data = Uint8Array.from(atob(b64),c=>c.charCodeAt(0))
      return PdfReader.read(new File([data],'模拟.pdf'))
    },encoded)
    const pages = await read(await sample(2))
    assert.equal(pages.length,2)
    assert.equal(pages[0].width,600)
    assert.equal(pages[0].height,800)
    assert.equal(pages[0].items[0].x,35)
    assert.equal(pages[0].items[0].y,684)
    assert.equal(pages[0].items[0].height,14)
    assert.ok(pages[0].items[0].width > 0)
    assert.equal(pages[1].items[0].str,'Test 2')
    await assert.rejects(read(await sample(2,{blank:2})),/第 2 页.*文字/)
    await assert.rejects(read(await sample(1,{rotated:1})),/第 1 页.*旋转/)
    await assert.rejects(read(await sample(201)),/200 页/)
    await assert.rejects(read(Buffer.from('test-secret').toString('base64')),/PDF 无法读取/)
    await assert.rejects(page.evaluate(()=>PdfReader.read(new File([new Uint8Array(16*1024*1024+1)],'大.pdf'))),/16 MB/)
    assert.deepEqual(await read(await sample(2)),pages)
    assert.equal(requests.filter(url=>url.endsWith('/vendor/pdfjs/pdf-engine.js')).length,1)
    assert.ok(requests.every(url=>url.startsWith('file:')))
    assert.deepEqual(errors,[])
    console.log('离线 PDF 读取通过，覆盖按需加载、文字坐标、多页、无文字页、旋转、页数、大小、损坏和重试')
  } finally { await browser.close() }
}
main().catch(error=>{console.error(error);process.exitCode=1})
