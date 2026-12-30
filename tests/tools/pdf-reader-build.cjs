// 仅更新依赖时运行 node tests/tools/pdf-reader-build.cjs。需要本地 pdfjs-dist@5.6.205。
const {readFileSync, writeFileSync, copyFileSync} = require('node:fs')
const {join, resolve, dirname} = require('node:path')
const assert = require('node:assert/strict')
const source = dirname(require.resolve('pdfjs-dist/package.json'))
const vendor = resolve(__dirname, '../../vendor/pdfjs')
const {version} = require('pdfjs-dist/package.json')
assert.equal(version, '5.6.205')

// file:// 页面不能跨源导入 ES 模块。上游两个独立包已有全局导出，保留它们并去掉模块语法。
function classic(name, namespace) {
  const code = readFileSync(join(source, 'build', name + '.min.mjs'), 'utf8')
  assert.ok(code.includes('globalThis.' + namespace + '={'))
  assert.match(code, /export\{[^{}]+\};\s*$/)
  const body = code.replace(/export\{[^{}]+\};\s*$/, '').replaceAll('import.meta.url', 'document.currentScript.src')
  return ';(() => {\n"use strict";\n' + body + '\n})();\n'
}

const header = '/*! pdfjs-dist ' + version + ', Apache-2.0 (pdfjs-LICENSE.txt). ' +
  'Modified for offline use: combined worker and main as classic scripts, removed module exports and adapted import.meta.url. */\n'
writeFileSync(join(vendor, 'pdf-engine.js'), header + classic('pdf.worker', 'pdfjsWorker') + classic('pdf', 'pdfjsLib'))
copyFileSync(join(source, 'LICENSE'), join(vendor, 'pdfjs-LICENSE.txt'))
