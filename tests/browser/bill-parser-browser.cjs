const assert = require('node:assert/strict')
const {pathToFileURL} = require('node:url')
const {resolve} = require('node:path')
const {chromium} = require('playwright')
const JSZip = require('jszip')

// 只在测试时用 JSZip 创建虚构文件，不向应用引入外部脚本。
async function sample(options={}) {
  const zip = new JSZip()
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  const stamp = Date.parse('2025-06-01T12:00:00Z') / 86400000 + 25569
  zip.file('xl/workbook.xml','<workbook '+ns+'><workbookPr date1904="'+(options.legacy?1:0)+'"/></workbook>')
  zip.file('xl/sharedStrings.xml','<sst '+ns+'><si><t>微信支付账单明细</t></si><si><t>支出</t></si><si><r><t>午</t></r><r><t>餐</t></r></si></sst>')
  const headers = ['交易时间','收/支','金额(元)','交易对方','备注','交易单号','支付方式','当前状态']
  const header = headers.map((str,i)=>'<c r="'+String.fromCharCode(65+i)+'3" t="inlineStr"><is><t>'+str+'</t></is></c>').join('')
  const xml = '<worksheet '+ns+'><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row>'+
    '<row r="3">'+header+'</row>'+
    '<row r="4"><c r="A4"><v>'+stamp+'</v></c><c r="B4" t="s"><v>1</v></c>'+
    '<c r="C4"><v>25.98</v></c><c r="D4" t="s"><v>2</v></c>'+
    '<c r="F4" t="inlineStr"><is><t>0001234567890123456789</t></is></c>'+
    '<c r="G4" t="inlineStr"><is><t>零钱</t></is></c>'+
    '<c r="H4" t="inlineStr"><is><t>支付成功</t></is></c></row>'+
    '<row r="8"><c r="A8"><v>'+stamp+'</v></c><c r="C8"><f>10+1</f><v>11</v></c></row>'+
    '</sheetData></worksheet>'
  zip.file('xl/worksheets/sheet1.xml',xml)
  if (options.multiple) zip.file('xl/worksheets/sheet2.xml',xml)
  return zip.generateAsync({type:'base64',compression:options.compression||'DEFLATE'})
}

async function main() {
  const browser = await chromium.launch({channel:'msedge',headless:true})
  try {
    const page = await browser.newPage({offline:true})
    await page.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href)
    const parse = async options=>page.evaluate(encoded=>{
      const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
      return BillParser.parse(new File([bytes],'模拟.xlsx'))
    },await sample(options))
    for (const compression of ['DEFLATE','STORE']) {
      const result = await parse({compression})
      assert.deepEqual(result.errors,[{line:8,message:'含公式或错误单元格，请先另存为纯值'}])
      assert.equal(result.source,'微信支付')
      assert.deepEqual(result.rows,[{
        line:4,date:'2025-06-01',time:'12:00',type:'expense',fen:2598,externalId:'0001234567890123456789',
        method:'零钱',note:'午餐',category:'',reason:''
      }])
    }
    assert.match((await parse({legacy:true})).errors[0].message,/1904/)
    assert.match((await parse({multiple:true})).errors[0].message,/一张/)
    console.log('离线 XLSX 读取通过，覆盖压缩、非压缩、稀疏列、公式、数值日期、共享字符串、多表与日期制校验')
  } finally { await browser.close() }
}
main().catch(error=>{console.error(error);process.exitCode=1})
