(() => {
  'use strict'

  const maxBytes = 16 * 1024 * 1024
  const maxPages = 200
  const maxItems = 300000
  const maxChars = 4000000
  const encrypted = '暂不支持加密 PDF，请选择未加密的账单'
  class ReadError extends Error {}
  let loading

  // 本地脚本只在首次选择 PDF 时加载。与 PDF.js 同步加载其 worker，避免 file:// 跨源请求。
  function loadEngine() {
    return loading ||= new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'vendor/pdfjs/pdf-engine.js'
      script.onload = script.onerror = () => {
        script.remove()
        if (globalThis.pdfjsLib?.getDocument && globalThis.pdfjsWorker?.WorkerMessageHandler) {
          resolve(globalThis.pdfjsLib)
        } else {
          loading = null
          reject(new ReadError('本地 PDF 组件加载失败，请检查程序文件或更新 WebView2'))
        }
      }
      document.head.append(script)
    })
  }

  async function extract(pdf) {
    if (pdf.numPages > maxPages) throw new ReadError('PDF 超过 200 页，请分段导出')
    if ((await pdf.getMetadata()).info.EncryptFilterName) throw new ReadError(encrypted)
    const pages = []
    let itemCount = 0, charCount = 0
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const label = 'PDF 第 ' + number + ' 页'
      if (page.rotate !== 0) throw new ReadError(label + '有旋转，请使用原始方向的账单')
      const [left,bottom,right,top] = page.view
      const items = []
      for await (const chunk of page.streamTextContent()) {
        for (const {str,transform,width,height} of chunk.items) {
          charCount += str.length
          if (++itemCount > maxItems || charCount > maxChars) throw new ReadError('PDF 文字过多，请分段导出')
          if (!str.trim()) continue
          const x = transform[4], y = transform[5]
          if (![x,y,width,height].every(Number.isFinite)) throw new ReadError(label + '文字位置异常')
          items.push({str,x,y,width,height})
        }
      }
      if (!items.length) throw new ReadError(label + '没有可识别的文字，暂不支持扫描件或图片')
      pages.push({width:right-left,height:top-bottom,items})
      page.cleanup()
    }
    return pages
  }

  async function read(file) {
    if (!file?.size || file.size > maxBytes) throw new Error('请选择非空且不超过 16 MB 的 PDF')
    try {
      const engine = await loadEngine()
      const task = engine.getDocument({
        data:new Uint8Array(await file.arrayBuffer()),
        isEvalSupported:false, useWorkerFetch:false, useWasm:false, useSystemFonts:false,
        disableFontFace:true, stopAtErrors:true, verbosity:0
      })
      try { return await extract(await task.promise) }
      finally { await task.destroy() }
    } catch (error) {
      // 底层异常可能包含原文，只向账单预览传递固定提示。
      if (error instanceof ReadError) throw new Error(error.message)
      if (error?.name === 'PasswordException') throw new Error(encrypted)
      throw new Error('PDF 无法读取，请检查文件是否完整，或改用 CSV / XLSX 账单')
    }
  }

  globalThis.PdfReader = {read}
})()
