(() => {
  'use strict'
  const Book = typeof module==='undefined' ? globalThis.Book : require('../domain/book.js')
  const key = 'accounting-assistant:preview:1'
  const beforeClear = key+':before-clear'

  function create(env) {
    const desktop = !!env.chrome?.webview
    const changeKey = desktop ? key+':updated' : key
    const native = ()=>env.chrome.webview.hostObjects.sync.ledgerStore
    const rawBook = ()=>desktop ? native().Read() : env.localStorage.getItem(key)
    const previous = ()=>desktop ? native().ReadPrevious() : env.sessionStorage.getItem(beforeClear)

    function read() {
      const raw = rawBook()
      if (desktop && raw) return {raw,book:Book.validate(JSON.parse(raw))}
      if (desktop && previous()) throw Error('账本文件缺失，请从历史版本恢复')
      const json = desktop ? env.localStorage.getItem(key) : raw
      if (json===null) return {raw,book:Book.create()}
      const data = JSON.parse(json)
      const legacy = desktop || data.version===undefined ? json : null
      return {raw,book:Book.validate(data,true),legacy}
    }

    function write(raw,book,backup) {
      const json = JSON.stringify(Book.validate(book))
      if (desktop) {
        if (!native().Write(raw,json)) throw Error('账本已变更')
        // 文件已经原子替换。其他窗口的通知即使失败，也不能让用户再记一次。
        try { env.localStorage.setItem(changeKey,env.crypto.randomUUID()) } catch {}
        return
      }
      if (!backup) return env.localStorage.setItem(key,json)
      const old = previous()
      env.sessionStorage.setItem(beforeClear,backup)
      try {
        env.localStorage.setItem(key,json)
      } catch (error) {
        if (old===null) env.sessionStorage.removeItem(beforeClear)
        else env.sessionStorage.setItem(beforeClear,old)
        throw error
      }
    }

    function migrate(legacy) {
      return env.navigator.locks.request(key,()=>{
        const current = read()
        if (current.legacy===legacy) write(current.raw,current.book)
      })
    }
    function failed(error) {
      try { return {error,book:read().book} }
      catch { return {error:'无法读取最新账本，未保存本次改动。请检查备份。',readOnly:true} }
    }
    async function update(change,active=()=>true) {
      try {
        return await env.navigator.locks.request(key,()=>{
          if (!active()) return
          let current
          try { current = read() }
          catch { return {error:'无法读取最新账本，未保存本次改动。请检查备份。',readOnly:true} }
          // 锁内解析得到的账本是独立草稿，保存成功前不交给界面。失败时重读，丢弃草稿。
          const result = change(current.book)
          if (typeof result==='string') return failed(result)
          const next = result?.book || current.book
          if (result?.backup && desktop && !current.raw) return failed('尚未完成本地保存，请重新打开后再试。')
          try { write(current.raw,next,result?.backup) }
          catch {
            return failed('账本已变更或写入失败。本次没有保存，请检查存储空间后重试。')
          }
          return {book:next}
        })
      } catch (error) {
        if (!(error instanceof DOMException)) throw error
        return {error:'暂时无法锁定账本，请稍后重试。'}
      }
    }
    // 显式恢复可以替换损坏的文件，比较确认时的原文，不能要求旧文件先通过校验。
    async function restore(replacement,snapshot,active=()=>true) {
      try {
        return await env.navigator.locks.request(key,()=>{
          if (!active()) return
          if (rawBook()!==snapshot) return {error:'账本已变更，请重新检查后再恢复。'}
          write(snapshot,replacement)
          return {book:replacement}
        })
      } catch {
        return {error:'无法安全恢复备份，请检查本机存储或关闭其他窗口后再试。'}
      }
    }
    return {desktop,changeKey,read,rawBook,previous,migrate,update,restore}
  }

  const api = {create,key}
  if (typeof module!=='undefined' && module.exports) module.exports = api
  else globalThis.BookStore = api
})()
