/** 信息核对 / 任务分配 —— 浏览器半。
 *  两个右侧栏标签：
 *    1. 「信息核对」：投任务名 → agent 回 ```json 清单 → 这里渲染成表单，填完投回答案；
 *       也支持「补全」模式（让小鱼先查证再补）。
 *    2. 「任务分配」：填任务名/总目标，可手动拆包，主按钮「自动分发」让 agent 自己拆自己派。
 *  两个标签通过 localStorage 桥联动：核对交答案 → 分配面板自动带上任务名和已确认信息。
 */
window.__ModuleLoader__.load({
  id: '@local/info-check',
  factory(require) {
    const React = require('react')
    const { useState, useMemo, useEffect, useCallback, useRef } = React
    const h = React.createElement

    const ID = '@local/info-check'
    const KIND = 'info-check'
    const DISPATCH_ID = ID + ':dispatch'
    const DISPATCH_KIND = KIND + '-dispatch'
    const CHECK_STORE = 'dsh.info-check.check.v1'
    const DISPATCH_STORE = 'dsh.info-check.dispatch.v1'
    const BRIDGE_STORE = 'dsh.info-check.bridge.v1'
    const BRIDGE_EVENT = 'dsh-info-check-bridge'
    const DISPATCH_ROLES = ['网络查找', '程序编程', '审核', '图像 / Unity', '我自己做']
    // UI 画布（手绘界面）标签
    const UI_ID = ID + ':ui'
    const UI_KIND = KIND + '-ui'
    const KB_API = (globalThis.localStorage && localStorage.getItem('dsh.clarify.kbApi')) || 'http://127.0.0.1:47600'
    // 待答表单走 host 自己的两条 exact 路由（同源、带登录态）。别用 /api 前缀：
    // /api 是 DSH 自己的通道，插进去会被它 404 掉。
    const FORMS_URL = '/info-check/forms'
    const ANSWERS_URL = '/info-check/answers'
    const DISMISS_URL = '/info-check/dismiss'
    const SEND_URL = '/info-check/send'
    const LOG_URL = '/info-check/log'

    function uuid() {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
      return 'xxxxxxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
      })
    }

    /** 埋点：面板里点了什么，写进 host 的日志（排查用，不影响功能）。 */
    function plog(msg) {
      try {
        fetch(LOG_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ msg: String(msg || '') }),
        }).catch(() => { /* 打点失败无所谓 */ })
      } catch { /* ignore */ }
    }

    function textOf(blocks) {
      if (!Array.isArray(blocks)) return ''
      let out = ''
      for (const b of blocks) {
        if (b && b.kind === 'text' && typeof b.text === 'string') out += b.text
      }
      return out
    }

    /** 找最后一个带 title + items 的 ```json 块（核对清单）。 */
    function parseChecklist(text) {
      if (!text) return null
      const re = /```json\s*([\s\S]*?)```/g
      let m
      let last = null
      while ((m = re.exec(text))) {
        try {
          const data = JSON.parse(m[1])
          if (data && typeof data === 'object' && data.title && Array.isArray(data.items)) last = data
        } catch { /* 跳过坏块 */ }
      }
      return last
    }

    function storeGet(key) {
      try { return JSON.parse(localStorage.getItem(key) || 'null') } catch { return null }
    }
    function storeSet(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)) } catch { /* 满了就算了 */ }
    }

    function readBridge(sessionId) {
      return storeGet(BRIDGE_STORE + '.' + String(sessionId || 'nosession'))
    }
    function writeBridge(sessionId, patch) {
      const key = BRIDGE_STORE + '.' + String(sessionId || 'nosession')
      const next = Object.assign({}, storeGet(key) || {}, patch, { at: Date.now() })
      storeSet(key, next)
      try { window.dispatchEvent(new CustomEvent(BRIDGE_EVENT, { detail: next })) } catch { /* 老浏览器 */ }
      return next
    }

    /** 监听桥的变化（本窗口事件 + storage 事件双保险）。 */
    function useBridge(sessionId) {
      const [bridge, setBridge] = useState(() => readBridge(sessionId) || {})
      useEffect(() => {
        const sync = () => setBridge(readBridge(sessionId) || {})
        window.addEventListener(BRIDGE_EVENT, sync)
        window.addEventListener('storage', sync)
        return () => {
          window.removeEventListener(BRIDGE_EVENT, sync)
          window.removeEventListener('storage', sync)
        }
      }, [sessionId])
      return bridge
    }

    const STYLES = `
      .ti-root{display:flex;flex-direction:column;gap:8px;padding:10px;font-size:13px;color:var(--dsw-alias-label-primary);height:100%;box-sizing:border-box;overflow:auto;}
      .ti-card{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;}
      .ti-label{font-weight:600;font-size:12px;color:var(--dsw-alias-label-secondary);margin:0;}
      .ti-input{box-sizing:border-box;width:100%;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;border-radius:6px;padding:6px 8px;font-size:12.5px;outline:none;font-family:inherit;}
      .ti-input:focus{border-color:var(--dsw-alias-brand-primary);}
      .ti-textarea{min-height:56px;resize:vertical;line-height:1.5;}
      .ti-modes{display:flex;gap:8px;}
      .ti-submit{flex:1 1 auto;border:1px solid #6b5cff;background:#6b5cff;color:#ffffff;border-radius:6px;padding:6px 10px;font-size:12.5px;font-weight:600;cursor:pointer;}
      .ti-submit:disabled{border-color:#3c3c46;background:#2f2f38;color:#8e8e9a;cursor:default;}
      .ti-ghost{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:inherit;border-radius:6px;padding:6px 10px;font-size:12.5px;cursor:pointer;}
      .ti-ghost:disabled{opacity:.5;cursor:default;}
      .ti-hint{font-size:11px;color:var(--dsw-alias-label-secondary);margin:0;line-height:1.5;}
      .ti-note{color:var(--dsw-alias-label-secondary);font-size:12px;margin:0;line-height:1.6;}
      .ti-err{color:var(--dsw-alias-state-error-primary,#c0392b);}
      .ti-warn{color:#c98b2c;}
      .ti-drag{outline:2px dashed #6b5cff;outline-offset:-4px;border-radius:10px;}
      .ti-drag .ti-imgbox{border-color:#6b5cff;background:rgba(107,92,255,.08);}
      .ti-bridge{display:flex;align-items:center;justify-content:space-between;gap:8px;border:1px dashed var(--dsw-alias-border-l2);border-radius:6px;padding:5px 8px;font-size:11.5px;color:var(--dsw-alias-label-secondary);}
      .ti-bridge button{border:0;background:transparent;color:var(--dsw-alias-brand-primary);cursor:pointer;font-size:11.5px;padding:0;}
      .ti-field{display:flex;flex-direction:column;gap:3px;}
      .ti-field-label{font-size:12px;line-height:1.45;}
      .ti-opt{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:inherit;border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer;margin:2px 4px 2px 0;}
      .ti-opt-on{background:#6b5cff;border-color:#6b5cff;color:#ffffff;}
      .ti-select{box-sizing:border-box;width:100%;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;border-radius:6px;padding:5px 8px;font-size:12.5px;}
      .ti-sw{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-secondary);}
      .ti-route{display:flex;align-items:center;gap:8px;}
      .ti-route .ti-label{margin:0;white-space:nowrap;}
      .ti-route-select{width:auto;flex:0 0 auto;min-width:130px;padding:4px 6px;font-size:12px;}
      .ti-pack{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;}
      .ti-pack-head{display:flex;justify-content:space-between;align-items:center;gap:6px;}
      .ti-mini{align-self:flex-start;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:6px;padding:3px 8px;font-size:11.5px;cursor:pointer;}
      .ti-actions{display:flex;gap:6px;flex-wrap:wrap;}
      .ti-row2{display:flex;align-items:center;gap:8px;}
      .ti-dismiss{align-self:center;padding:2px 8px;font-size:11px;line-height:1.4;}
      .ti-dismiss:hover{color:var(--dsw-alias-state-error-primary,#c0392b);border-color:var(--dsw-alias-state-error-primary,#c0392b);}
      .ti-row2 .ti-submit{flex:1 1 auto;}
      .ti-funcs{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}
      .ti-func{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0;}
      .ti-func .ti-submit{flex:0 0 auto;padding:6px 14px;}
      .ti-imgbox{display:flex;align-items:center;gap:6px;min-height:56px;border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;padding:6px;cursor:pointer;box-sizing:border-box;outline:none;}
      .ti-imgbox:focus{border-color:#6b5cff;}
      .ti-thumbs{display:flex;gap:4px;flex-wrap:wrap;flex:1 1 auto;}
      .ti-thumb{width:44px;height:44px;object-fit:cover;border-radius:5px;border:1px solid var(--dsw-alias-border-l2);}
      .ti-imgside{display:flex;align-items:center;gap:4px;}
      .ti-count{font-size:11px;color:var(--dsw-alias-label-secondary);}
      .ti-sw{display:flex;align-items:center;gap:4px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:help;white-space:nowrap;}
      .ti-sw input{accent-color:#6b5cff;}
      .ti-row{display:flex;gap:6px;}
      .ti-row .ti-input{flex:1 1 auto;}
      .ti-out-title{font-weight:600;font-size:12px;color:var(--dsw-alias-label-secondary);}
      .ti-src{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.5;word-break:break-all;}
      .ti-form{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 8px;display:flex;flex-direction:column;gap:6px;}
      .ti-form-head{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;}
      .ti-badge{display:inline-block;margin-left:6px;background:#6b5cff;color:#ffffff;border-radius:999px;padding:1px 7px;font-size:11px;font-weight:600;}
    `

    function Field({ item, value, onChange }) {
      const label = item.label || ''
      if (item.type === 'options') {
        const opts = Array.isArray(item.options) ? item.options : []
        return h('div', { className: 'ti-field' },
          h('div', { className: 'ti-field-label' }, label),
          h('select', {
            className: 'ti-select',
            value: value || '',
            onChange: (e) => onChange(e.target.value),
          },
            h('option', { value: '' }, '（选一个）'),
            opts.map((o, i) => h('option', { key: 'o' + i, value: o }, o))))
      }
      if (item.type === 'multi') {
        const opts = Array.isArray(item.options) ? item.options : []
        const picked = Array.isArray(value) ? value : []
        const toggle = (o) => {
          const next = picked.includes(o) ? picked.filter((x) => x !== o) : picked.concat([o])
          onChange(next)
        }
        return h('div', { className: 'ti-field' },
          h('div', { className: 'ti-field-label' }, label),
          h('div', null, opts.map((o, i) => h('button', {
            key: 'm' + i,
            type: 'button',
            className: 'ti-opt' + (picked.includes(o) ? ' ti-opt-on' : ''),
            onClick: () => toggle(o),
          }, o))),
          h('input', {
            className: 'ti-input',
            placeholder: '或者自己输入（多个用、分隔）',
            value: picked.filter((x) => !opts.includes(x)).join('、'),
            onChange: (e) => {
              const custom = e.target.value.split('、').map((s) => s.trim()).filter(Boolean)
              onChange(picked.filter((x) => opts.includes(x)).concat(custom))
            },
          }))
      }
      return h('div', { className: 'ti-field' },
        h('div', { className: 'ti-field-label' }, label),
        h('input', {
          className: 'ti-input',
          placeholder: '填这里',
          value: typeof value === 'string' ? value : '',
          onChange: (e) => onChange(e.target.value),
        }))
    }

    function timeLabel(ts) {
      if (!ts) return ''
      try {
        const d = new Date(ts)
        const pad = (n) => String(n).padStart(2, '0')
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
      } catch (e) {
        return ''
      }
    }

    /** 面板顶部的「待答表单」：任何会话（含子 AI）提交的清单都落到这里，点开就能填、交回。
     *  每张表单自己带一个「答完交给谁」：交给上级（小鱼）/ 回给提问的子 AI。 */
    function PendingForms({ sessionId, remote }) {
      const [forms, setForms] = useState([])
      const [openId, setOpenId] = useState('')
      const [values, setValues] = useState({})
      const [notes, setNotes] = useState({})
      const [hint, setHint] = useState('')
      const [status, setStatus] = useState('idle')
      const [dismissing, setDismissing] = useState('')
      const [loadErr, setLoadErr] = useState('')

      const load = useCallback(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        fetch(FORMS_URL + '?sessionId=' + encodeURIComponent(sessionId || ''), { headers: { accept: 'application/json' } })
          .then((r) => {
            if (!r.ok) throw new Error('HTTP ' + r.status)
            return r.json()
          })
          .then((j) => {
            setLoadErr('')
            setForms(Array.isArray(j && j.forms) ? j.forms : [])
          })
          .catch((e) => setLoadErr(String((e && e.message) || e)))
      }, [sessionId])

      useEffect(() => {
        load()
        const timer = setInterval(load, 5000)
        const onVis = () => { if (document.visibilityState === 'visible') load() }
        document.addEventListener('visibilitychange', onVis)
        return () => {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVis)
        }
      }, [load])

      const setField = (formId, label, v) => setValues((old) => Object.assign({}, old, {
        [formId]: Object.assign({}, old[formId] || {}, { [label]: v }),
      }))

      const submit = async (form) => {
        if (status === 'sending') return
        setStatus('sending')
        setHint('')
        const answers = values[form.id] || {}
        // 表单答题只落文件、等提问方自己取（v1.5 起不再从表单往外推）。
        const target = 'self'
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null
        try {
          const res = await fetch(ANSWERS_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: form.id, answers, target, note: notes[form.id] || '' }),
            signal: ctrl ? ctrl.signal : undefined,
          })
          const j = await res.json()
          if (!j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + res.status))
          setForms((old) => old.filter((f) => f.id !== form.id))
          setOpenId('')
          const n = Object.keys(answers).length
          // 交完顺手叫醒提问方：把答案作为一条消息推进它的会话，它不用干等轮询。
          const asker = form.sessionId && String(form.sessionId) !== String(sessionId) ? String(form.sessionId) : ''
          let woke = false
          if (asker) {
            const lines = (form.items || []).concat(form.optional || [])
              .map((f) => {
                const v = answers[f.label]
                if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return ''
                return (f.label || '') + '：' + (Array.isArray(v) ? v.join('、') : v)
              })
              .filter(Boolean)
            const myNote = String(notes[form.id] || '').trim()
            const text = '信息核对答案：' + (form.title || '') + '\n' + (lines.join('\n') || '（其余没填）')
              + (myNote ? '\n备注：' + myNote : '')
              + '\n\n（她在面板里交了这张清单；按规矩：缺的就追缺的，齐了停在「可开工」等她喊。）'
            try {
              const r2 = await fetch(SEND_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ from: sessionId, to: asker, text }),
              })
              const j2 = await r2.json().catch(() => null)
              woke = !!(r2.ok && j2 && j2.ok === true)
            } catch { /* 叫不醒就算了，它自己轮询也能拿到 */ }
          }
          setHint('已交：' + form.title + (n > 0 ? '（' + n + ' 项）' : '') + (woke ? ' · 已叫醒它' : ''))
          setTimeout(() => setHint(''), 8000)
        } catch (e) {
          setHint('提交失败：' + String((e && e.message) || e))
        } finally {
          if (timer) clearTimeout(timer)
          setStatus('idle')
        }
      }

      /** 手动清掉一张清单（只从待答列表移除，不删数据）。 */
      const dismiss = async (form) => {
        if (dismissing === form.id) return
        setDismissing(form.id)
        try {
          const res = await fetch(DISMISS_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: form.id }),
          })
          const j = await res.json().catch(() => null)
          if (!res.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + res.status))
          setForms((old) => old.filter((f) => f.id !== form.id))
          setOpenId('')
          setHint('已清掉：' + form.title)
          setTimeout(() => setHint(''), 5000)
        } catch (e) {
          setHint('清掉失败：' + String((e && e.message) || e))
        } finally {
          setDismissing('')
        }
      }

      const renderForm = (form) => {
        const open = openId === form.id
        const v = values[form.id] || {}
        const fields = (form.items || []).concat(form.optional || [])
        return h('div', { key: form.id, className: 'ti-form' },
          h('div', {
            className: 'ti-form-head',
            onClick: () => setOpenId(open ? '' : form.id),
          },
            h('span', { className: 'ti-out-title' }, (form.source ? form.source + '·问：' : '') + form.title),
            h('span', { className: 'ti-row2' },
              h('span', { className: 'ti-count' },
                (fields.length ? fields.length + ' 项' : '') +
                (form.createdAt ? ' · ' + timeLabel(form.createdAt) : '') +
                (open ? ' · 收起' : ' · 点开')),
              h('button', {
                type: 'button',
                className: 'ti-mini ti-dismiss',
                title: '清掉这张清单（只从待答列表移除）',
                disabled: dismissing === form.id,
                onClick: (e) => { e.stopPropagation(); dismiss(form) },
              }, dismissing === form.id ? '…' : '清掉'))),
          open ? h('div', null,
            (form.items || []).map((it, i) => h(Field, {
              key: 'i' + i, item: it, value: v[it.label],
              onChange: (x) => setField(form.id, it.label, x),
            })),
            (form.optional || []).length > 0 ? h('p', { className: 'ti-hint' }, '以下可选：') : null,
            (form.optional || []).map((it, i) => h(Field, {
              key: 'o' + i, item: it, value: v[it.label],
              onChange: (x) => setField(form.id, it.label, x),
            })),
            form.note ? h('p', { className: 'ti-note' }, form.note) : null,
            h('p', { className: 'ti-label' }, '备注（可选）'),
            h('textarea', {
              className: 'ti-input ti-textarea',
              value: notes[form.id] || '',
              placeholder: '还有什么要补充的，比如特殊要求、想改的地方',
              onChange: (e) => setNotes((old) => Object.assign({}, old, { [form.id]: e.target.value })),
            }),
            h('button', {
              type: 'button', className: 'ti-submit',
              disabled: status === 'sending',
              onClick: () => submit(form),
            }, status === 'sending' ? '提交中…' : '提交答案')) : null)
      }

      // 按来源分两区：source 空＝小鱼的清单；有 source＝子 AI 的清单（每个子 AI 自己填角色名）。
      const mine = forms.filter((f) => !f.source)
      const others = forms.filter((f) => !!f.source)

      return h('div', { className: 'ti-card' },
        h('div', { className: 'ti-row2' },
          h('div', { className: 'ti-out-title' },
            '待答表单',
            forms.length > 0 ? h('span', { className: 'ti-badge' }, String(forms.length)) : null),
          h('button', { type: 'button', className: 'ti-mini', onClick: load }, '刷新')),
        forms.length === 0
          ? h('p', { className: 'ti-hint' }, '子 AI 提交的核对清单会出现在这里，点开就能填、交回去。')
          : h('div', null,
            mine.length > 0 ? h('div', null,
              h('p', { className: 'ti-label' }, '我的清单'),
              mine.map(renderForm)) : null,
            others.length > 0 ? h('div', null,
              h('p', { className: 'ti-label' }, '子 AI 的清单'),
              others.map(renderForm)) : null),
        loadErr ? h('p', { className: 'ti-note ti-err' }, '取待答表单失败：' + loadErr) : null,
        hint ? h('p', { className: 'ti-note' }, hint) : null)
    }

    function CheckBody({ sessionId, remote, useChat, openTab }) {
      // 草稿按会话落 localStorage：刷新页面后任务名 / 已填项 / 备注都还在，
      // 不会出现「清单还在、任务名空了、提交答案永远点不动」。
      const draftKey = CHECK_STORE + '.' + String(sessionId || 'nosession')
      const [name, setName] = useState(() => String((storeGet(draftKey) || {}).name || ''))
      const [status, setStatus] = useState('idle') // idle | sending | sent | error
      const [values, setValues] = useState(() => (storeGet(draftKey) || {}).values || {})
      const [images, setImages] = useState([])
      const [strictOnly, setStrictOnly] = useState(() => {
        const d = storeGet(draftKey) || {}
        return typeof d.strictOnly === 'boolean' ? d.strictOnly : true
      })
      const [probeFirst, setProbeFirst] = useState(() => {
        const d = storeGet(draftKey) || {}
        return typeof d.probeFirst === 'boolean' ? d.probeFirst : true
      })
      const [hintText, setHintText] = useState('')
      const [noteText, setNoteText] = useState(() => String((storeGet(draftKey) || {}).noteText || ''))
      const fileRef = useRef(null)
      const rootRef = useRef(null)
      const [dragging, setDragging] = useState(false)
      // 核对 / 补全的请求投给谁：当前会话、上级、或在跑的子 AI（由 host 列出来）。
      const [targetsList, setTargetsList] = useState(() => [{ id: '', label: '当前会话' }])
      const [targetId, setTargetId] = useState('')
      const bridge = useBridge(sessionId)

      useEffect(() => {
        plog('mount version=2.2.7 sid=' + String(sessionId || ''))
        let stop = false
        const loadTargets = () => {
          fetch('/info-check/targets?sessionId=' + encodeURIComponent(sessionId || ''), { headers: { accept: 'application/json' } })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => {
              if (stop || !j || !Array.isArray(j.targets) || !j.targets.length) return
              setTargetsList(j.targets)
            })
            .catch(() => { /* 拉不到就只给「当前会话」 */ })
        }
        loadTargets()
        const timer = setInterval(loadTargets, 10000)
        return () => { stop = true; clearInterval(timer) }
      }, [sessionId])

      useEffect(() => {
        storeSet(draftKey, { name, values, noteText, strictOnly, probeFirst })
      }, [draftKey, name, values, noteText, strictOnly, probeFirst])

      // 只按 type 判断会漏：从资源管理器 / 压缩包 / 网页拖进来的文件常常没有 type，
      // 所以「有 image/* 类型」或「扩展名像图片」都收。
      const IMG_EXT = /\.(png|jpe?g|webp|gif|bmp|avif|tiff?)$/i
      const isImageFile = (f) => !!f && ((typeof f.type === 'string' && f.type.indexOf('image/') === 0) || IMG_EXT.test(String(f.name || '')))

      /** 从 DataTransfer 里尽量捞出文件：files 为空时退回 items。 */
      const filesFromDataTransfer = (dt) => {
        if (!dt) return []
        if (dt.files && dt.files.length) return Array.prototype.slice.call(dt.files)
        const items = dt.items || []
        const out = []
        for (let i = 0; i < items.length; i++) {
          if (items[i] && items[i].kind === 'file') {
            const f = items[i].getAsFile()
            if (f) out.push(f)
          }
        }
        return out
      }

      const addFiles = (input) => {
        const list = Array.prototype.slice.call(input || []).filter(Boolean)
        if (!list.length) return
        const imgs = list.filter(isImageFile)
        if (!imgs.length) {
          setHintText('这些不是图片，没加上：' + list.map((f) => f.name || '（无名）').join('、') + '（只认 png / jpg / webp / gif）')
          setTimeout(() => setHintText(''), 6000)
          return
        }
        imgs.forEach((f, i) => {
          const reader = new FileReader()
          reader.onload = () => {
            const url = String(reader.result || '')
            setImages((old) => old.concat([{ name: f.name || ('图' + (old.length + i + 1) + '.png'), dataUrl: url }]))
          }
          reader.readAsDataURL(f)
        })
      }

      /** 上传图片到知识库；单张失败不拦整次提交，返回 {paths, failed}。 */
      const uploadAll = async () => {
        const paths = []
        const failed = []
        for (const img of images) {
          try {
            const res = await fetch(KB_API + '/upload', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: img.name, data: img.dataUrl }),
            })
            const j = await res.json()
            if (j && j.ok && j.path) paths.push(j.path)
            else throw new Error((j && j.error) || '上传失败')
          } catch (e) {
            failed.push({ name: img.name, reason: String((e && e.message) || e) })
          }
        }
        return { paths, failed }
      }

      const settled = useChat((s) => {
        const nodes = s.legacy.nodes
        for (let i = nodes.length - 1; i >= 0; i--) {
          if (nodes[i].kind === 'assistant') return nodes[i].blocks
        }
        return null
      })
      const partial = useChat((s) => s.legacy.partial)
      const text = useMemo(() => {
        const blocks = partial && partial.blocks && partial.blocks.length > 0 ? partial.blocks : settled
        return textOf(blocks)
      }, [partial, settled])
      const checklist = useMemo(() => parseChecklist(text), [text])
      const checklistTitle = (checklist && checklist.title) ? String(checklist.title) : ''

      // 任务名空着就借清单标题补上（刷新后也能直接提交）。
      useEffect(() => {
        if (!checklistTitle) return
        setName((old) => (String(old).trim() ? old : checklistTitle))
      }, [checklistTitle])

      const sendText = (say, onSent, to) => {
        setStatus('sending')
        setHintText('')
        // 发送超时兜底：prompt 万一挂住（比如标签页绑的会话不对），10 秒后明确报错，
        // 不能一直卡在「发送中」让按钮看着点了没反应。
        const timeout = new Promise((_, reject) => {
          setTimeout(() => reject(new Error('发送超时：10 秒没回应，多半是当前标签页绑的会话不对。答案还在，点「复制答案」手动粘到对话里也行。')), 10000)
        })
        uploadAll().then(({ paths, failed }) => {
          let full = say
          if (paths.length) full += '\n图片：' + paths.join('、')
          if (failed.length) {
            // 知识库没开 / 端口不通时，不再整次作废：文字照发，并说明图没带上。
            full += '\n（图片没传上来：' + failed.map((f) => f.name).join('、') + '；我这边看不到图，需要的话在对话里直接贴）'
            setHintText('图片上传失败（知识库服务没开？）：' + failed[0].reason + ' —— 已改为只发文字，' + failed.length + ' 张图没带上')
            setTimeout(() => setHintText(''), 8000)
          }
          // 投给别的会话（子 AI）时浏览器发不了，交给 host 的 /info-check/send 投递。
          const other = to && String(to) !== String(sessionId) ? String(to) : ''
          const call = other
            ? fetch(SEND_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ from: sessionId, to: other, text: full }),
            }).then(async (r) => {
              const j = await r.json().catch(() => null)
              if (!r.ok || !j || j.ok !== true) throw new Error('投给子 AI 失败：' + ((j && j.error) || ('HTTP ' + r.status)))
              return j
            })
            : remote.session.prompt({
              requestId: uuid(),
              sessionId,
              mode: 'queue',
              content: [{ type: 'text', text: full }],
            })
          return Promise.race([call, timeout])
        }).then(
          () => { plog('sent ok target=' + (to || '(self)')); setStatus('sent'); setTimeout(() => setStatus('idle'), 1500); if (onSent) onSent() },
          (e) => {
            // 错误常驻，别 4 秒后自动消失——「点了没反应」就是这么来的。
            plog('send FAIL ' + String((e && e.message) || e || '发送失败'))
            setStatus('error')
            setHintText(String((e && e.message) || e || '发送失败'))
          },
        )
      }

      const submitMode = (mode) => {
        const t = name.trim()
        plog('click mode=' + mode + ' target=' + (targetId || '(self)') + ' version=2.0.0 name=' + t)
        if (!t || status === 'sending') return
        // 「交给子 AI（现场开）」＝不投给现成会话，而是让主线现场开一个子 AI 去做核对。
        const spawn = targetId === '__spawn__'
        const head = spawn
          ? (mode === '补全' ? ('信息补全指派：' + t) : ('信息核对指派：' + t))
          : (mode === '补全' ? ('信息补全：' + t) : ('信息核对：' + t))
        const flags = []
        if (mode === '补全') {
          flags.push(probeFirst ? '模式：先查证再补（查到的标来源，查不到标【我猜的】）' : '模式：直接列缺失项，不替我查')
        } else {
          flags.push(strictOnly ? '模式：只列缺什么，不查资料、不替我补' : '模式：可以顺手补上明显能确定的项，但要标清楚')
        }
        sendText(head + '\n' + flags.join('\n'), null, spawn ? undefined : (targetId || undefined))
      }

      const answerText = () => {
        if (!checklist) return ''
        const title = (checklist.title || name.trim() || '（未命名任务）')
        const lines = ['信息核对答案：' + title]
        const required = checklist.items || []
        const all = required.concat(checklist.optional || [])
        const open = []
        for (const it of all) {
          const v = values[it.label]
          if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) {
            if (required.indexOf(it) >= 0 && it.label) open.push(it.label)
            continue
          }
          lines.push((it.label || '') + '：' + (Array.isArray(v) ? v.join('、') : v))
        }
        // 没填完也照样发：把没定的项点名，下一轮只追这几项。
        if (open.length) lines.push('还没定：' + open.join('、'))
        if (noteText.trim()) lines.push('备注：' + noteText.trim())
        return lines.join('\n')
      }

      const filledCount = () => {
        if (!checklist) return 0
        const all = (checklist.items || []).concat(checklist.optional || [])
        let n = 0
        for (const it of all) {
          const v = values[it.label]
          if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue
          n += 1
        }
        return n
      }

      const submitAnswers = () => {
        if (!checklist || status === 'sending') return
        if (!sessionId) {
          setStatus('error')
          setHintText('这个标签页没绑到会话（sessionId 空），发不出去。刷新页面再试，或者点「复制答案」手动粘。')
          return
        }
        const say = answerText()
        if (!say) return
        sendText(say, () => {
          writeBridge(sessionId, {
            checklist: {
              title: checklist.title || name.trim() || '（未命名任务）',
              answered: filledCount(),
              total: (checklist.items || []).length,
            },
          })
        })
      }

      const setField = (label, v) => setValues((old) => Object.assign({}, old, { [label]: v }))
      // 只挡「正在发」：没填完也能提交，缺的项在答案里点名。
      const canSubmit = !!checklist && status !== 'sending'

      // 兜底拖拽：DSH 自己有个全页拖放层，常常先把 drop 吃掉，
      // 所以这里在 window 捕获阶段抢一次——坐标落在面板内就自己收，别让文件飞进聊天框。
      useEffect(() => {
        const inside = (e) => {
          const el = rootRef.current
          if (!el) return false
          const r = el.getBoundingClientRect()
          return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
        }
        const over = (e) => {
          if (!inside(e)) return
          e.preventDefault()
          e.stopPropagation()
          if (e.dataTransfer) { try { e.dataTransfer.dropEffect = 'copy' } catch (err) { /* 老浏览器 */ } }
          setDragging(true)
        }
        const leave = (e) => { if (inside(e)) setDragging(false) }
        const drop = (e) => {
          if (!inside(e)) return
          e.preventDefault()
          e.stopPropagation()
          setDragging(false)
          addFiles(filesFromDataTransfer(e.dataTransfer))
        }
        window.addEventListener('dragenter', over, true)
        window.addEventListener('dragover', over, true)
        window.addEventListener('dragleave', leave, true)
        window.addEventListener('drop', drop, true)
        return () => {
          window.removeEventListener('dragenter', over, true)
          window.removeEventListener('dragover', over, true)
          window.removeEventListener('dragleave', leave, true)
          window.removeEventListener('drop', drop, true)
        }
      }, [])

      return h('div', {
        className: 'ti-root' + (dragging ? ' ti-drag' : ''),
        ref: rootRef,
      },
        h('style', null, STYLES),
        h(PendingForms, { sessionId, remote }),
        h('div', { className: 'ti-card' },
          h('div', {
            className: 'ti-imgbox',
            tabIndex: 0,
            onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); setDragging(true) },
            onDrop: (e) => { e.preventDefault(); e.stopPropagation(); setDragging(false); addFiles(filesFromDataTransfer(e.dataTransfer)) },
            onPaste: (e) => {
              const items = (e.clipboardData && e.clipboardData.items) || []
              const files = []
              for (let i = 0; i < items.length; i++) {
                if (items[i].type && items[i].type.indexOf('image/') === 0) {
                  const f = items[i].getAsFile()
                  if (f) files.push(f)
                }
              }
              if (files.length) { e.preventDefault(); addFiles(files) }
            },
            onClick: () => { if (fileRef.current) fileRef.current.click() },
          },
            images.length === 0
              ? h('span', { className: 'ti-hint' }, '图片位置：拖进来 / 点这里选 / 聚焦后 Ctrl+V 粘贴')
              : h('div', { className: 'ti-thumbs' }, images.map((img, i) => h('img', {
                key: 'im' + i,
                src: img.dataUrl,
                className: 'ti-thumb',
                title: img.name + '（点掉删除）',
                onClick: (e) => { e.stopPropagation(); setImages((old) => old.filter((_, j) => j !== i)) },
              }))),
            images.length > 0
              ? h('div', { className: 'ti-imgside' },
                h('span', { className: 'ti-count' }, images.length + ' 张'),
                h('button', {
                  type: 'button', className: 'ti-mini',
                  onClick: (e) => { e.stopPropagation(); setImages([]) },
                }, '清空'))
              : null),
          h('input', {
            ref: fileRef, type: 'file', accept: 'image/*', multiple: true,
            style: { display: 'none' },
            onChange: (e) => { addFiles(e.target.files); e.target.value = '' },
          }),
          h('p', { className: 'ti-label' }, '任务名称'),
          h('input', {
            className: 'ti-input',
            type: 'text',
            value: name,
            placeholder: '输入任务名称，比如「给猕猴桃换发色」',
            onChange: (e) => setName(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') submitMode('核对') },
          }),
          h('div', { className: 'ti-funcs' },
            h('div', { className: 'ti-func' },
              h('button', {
                type: 'button', className: 'ti-submit',
                disabled: !name.trim() || status === 'sending',
                onClick: () => submitMode('核对'),
              }, '核对'),
              h('label', {
                className: 'ti-sw',
                title: '开着：只列还缺什么，不查资料、不替你补；关掉：可以顺手补明显能确定的项',
              },
                h('input', {
                  type: 'checkbox', checked: strictOnly,
                  onChange: (e) => setStrictOnly(e.target.checked),
                }),
                h('span', null, '只列缺什么'))),
            h('div', { className: 'ti-func' },
              h('button', {
                type: 'button', className: 'ti-submit',
                disabled: !name.trim() || status === 'sending',
                onClick: () => submitMode('补全'),
              }, '补全'),
              h('label', {
                className: 'ti-sw',
                title: '开着：我先查证再补，补上的标【查到的】/【我猜的】；关掉：只列缺什么',
              },
                h('input', {
                  type: 'checkbox', checked: probeFirst,
                  onChange: (e) => setProbeFirst(e.target.checked),
                }),
                h('span', null, '先查证再补'))),
            h('div', { className: 'ti-func' },
              h('label', {
                className: 'ti-sw',
                title: '核对 / 补全的请求投给谁：当前会话、上级，或某个在跑的子 AI',
              },
                h('span', null, '发给'),
                h('select', {
                  className: 'ti-select ti-route-select',
                  value: targetId,
                  onChange: (e) => setTargetId(e.target.value),
                }, targetsList.map((t) => h('option', { key: t.id || 'self', value: t.id || '' }, t.label))
                  .concat([h('option', { key: 'spawn', value: '__spawn__' }, '交给子 AI（我现场开一个）')]))))),
          status === 'sent' && h('p', { className: 'ti-note' }, '已提交，等我在对话里回清单。'),
          status === 'error' && h('p', { className: 'ti-note ti-err' }, hintText || '提交失败，请重试。'),
          status !== 'error' && hintText ? h('p', { className: 'ti-note ti-warn' }, hintText) : null,
          bridge.dispatch && h('div', { className: 'ti-bridge' },
            h('span', null, '已派活：' + (bridge.dispatch.title || '（未命名）') + (bridge.dispatch.count > 0 ? ' · ' + bridge.dispatch.count + ' 个包' : '')),
            h('button', {
              type: 'button',
              onClick: () => { try { if (openTab) openTab(DISPATCH_KIND) } catch (e) { console.warn('[info-check] 切换失败', e) } },
            }, '去派活 →'))),
        checklist ? h('div', { className: 'ti-card' },
          h('div', { className: 'ti-out-title' }, '待确认：' + (checklist.title || '')),
          (checklist.items || []).map((it, i) => h(Field, {
            key: 'i' + i, item: it, value: values[it.label], onChange: (v) => setField(it.label, v),
          })),
          (checklist.optional || []).length > 0
            ? h('p', { className: 'ti-hint' }, '以下可选：')
            : null,
          (checklist.optional || []).map((it, i) => h(Field, {
            key: 'o' + i, item: it, value: values[it.label], onChange: (v) => setField(it.label, v),
          })),
          checklist.note ? h('p', { className: 'ti-note' }, checklist.note) : null,
          h('p', { className: 'ti-label' }, '备注（可选）'),
          h('textarea', {
            className: 'ti-input ti-textarea',
            value: noteText,
            placeholder: '还有什么要补充的，比如特殊要求、想改的地方',
            onChange: (e) => setNoteText(e.target.value),
          }),
          h('button', {
            type: 'button', className: 'ti-submit', disabled: !canSubmit,
            onClick: submitAnswers,
          }, status === 'sending' ? '发送中…' : '提交答案'),
          h('button', {
            type: 'button', className: 'ti-mini',
            title: '发不出去时，先复制答案再手动粘到对话里',
            onClick: () => {
              const t = answerText()
              if (!t) { setHintText('没有可复制的内容'); return }
              const done = () => { setHintText('答案已复制，直接粘到对话里就行'); setTimeout(() => setHintText(''), 5000) }
              const fail = (err) => { setHintText('复制失败：' + String((err && err.message) || err)) }
              try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                  navigator.clipboard.writeText(t).then(done, fail)
                } else { fail(new Error('这个环境没有剪贴板 API')) }
              } catch (e) { fail(e) }
            },
          }, '复制答案'),
          h('p', { className: 'ti-hint' },
            '已填 ' + filledCount() + '／' + ((checklist.items || []).length + (checklist.optional || []).length) + ' 项 · 没填完也能提交，没填的我当成「还没定」，下一轮只追这些。')) : null,
        h('p', { className: 'ti-hint' }, '提交后我会把答案合并进下一轮清单；信息齐了就说「可开工」。'),
      )
    }

    function Pack({ pack, index, onChange, onRemove }) {
      const set = (k, v) => onChange(Object.assign({}, pack, { [k]: v }))
      return h('div', { className: 'ti-pack' },
        h('div', { className: 'ti-pack-head' },
          h('span', { className: 'ti-out-title' }, '包 ' + (index + 1)),
          h('button', { type: 'button', className: 'ti-mini', onClick: onRemove }, '删掉')),
        h('select', {
          className: 'ti-select', value: pack.role,
          onChange: (e) => set('role', e.target.value),
        }, DISPATCH_ROLES.map((r) => h('option', { key: r, value: r }, r))),
        h('input', { className: 'ti-input', placeholder: '目标（一句话，能判定做完没有）', value: pack.goal, onChange: (e) => set('goal', e.target.value) }),
        h('textarea', { className: 'ti-input ti-textarea', placeholder: '输入（绝对路径 / 链接 / 原文）', value: pack.input, onChange: (e) => set('input', e.target.value) }),
        h('input', { className: 'ti-input', placeholder: '交付物（落到哪个文件）', value: pack.deliverable, onChange: (e) => set('deliverable', e.target.value) }),
        h('input', { className: 'ti-input', placeholder: '验收标准（可判定）', value: pack.accept, onChange: (e) => set('accept', e.target.value) }),
        h('input', { className: 'ti-input', placeholder: '禁区（不许动的）', value: pack.forbid, onChange: (e) => set('forbid', e.target.value) }))
    }

    function DispatchBody({ sessionId, remote, useChat }) {
      const storeKey = DISPATCH_STORE + '.' + String(sessionId || 'nosession')
      const [draft, setDraft] = useState(() => storeGet(storeKey) || { title: '', goal: '', confirmed: '', packs: [] })
      const [status, setStatus] = useState('idle')
      const [showManual, setShowManual] = useState(false)
      const bridge = useBridge(sessionId)

      useEffect(() => { storeSet(storeKey, draft) }, [storeKey, draft])

      const update = (patch) => setDraft((old) => Object.assign({}, old, patch))
      const newPack = () => ({ role: DISPATCH_ROLES[0], goal: '', input: '', deliverable: '', accept: '', forbid: '' })

      const send = (say, onSent) => {
        setStatus('sending')
        Promise.resolve(remote.session.prompt({
          requestId: uuid(),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: say }],
        })).then(
          () => { plog('sent ok target=' + (to || '(self)')); setStatus('sent'); setTimeout(() => setStatus('idle'), 1500); if (onSent) onSent() },
          () => { setStatus('error'); setTimeout(() => setStatus('idle'), 2500) },
        )
      }

      /** 自动分发：只填任务名/目标/已确认信息，拆包和派活都归我。 */
      const buildAuto = () => {
        const lines = ['任务分发：' + (draft.title.trim() || '（未命名任务）')]
        if (draft.goal.trim()) lines.push('总目标：' + draft.goal.trim())
        if (draft.confirmed.trim()) lines.push('已确认信息：' + draft.confirmed.trim())
        lines.push('', '自动分发：按「网络查找 / 程序编程 / 审核 / 图像·Unity」能接的活自己拆包直接派，不用先发给我看；拆包时用上面的已确认信息；同时最多 5 个，按编号排队。')
        lines.push('边界：装软件 / 换工具 / 删改我没点名的文件 / 动需求外文件 / 花钱，才停下来问我。')
        lines.push('收尾：按验收标准逐条验收，不合格打回；最后给我一张进度表（编号 / 派给谁 / 状态 / 证据）。')
        return lines.join('\n')
      }

      const buildManual = () => {
        const lines = ['任务分配：' + (draft.title.trim() || '（未命名任务）')]
        if (draft.goal.trim()) lines.push('总目标：' + draft.goal.trim())
        if (draft.confirmed.trim()) lines.push('已确认信息：' + draft.confirmed.trim())
        draft.packs.forEach((p, i) => {
          lines.push('', '任务包：' + (i + 1) + ' · ' + p.role)
          lines.push('目标：' + (p.goal || '（未填）'))
          lines.push('输入：' + (p.input || '（未填）'))
          lines.push('交付物：' + (p.deliverable || '（未填）'))
          lines.push('验收标准：' + (p.accept || '（未填）'))
          lines.push('禁区：' + (p.forbid || '（未填）'))
        })
        lines.push('', '回执要求：完成 / 部分完成 / 失败 + 证据（文件路径或命令输出）。')
        return lines.join('\n')
      }

      const canAuto = draft.title.trim() !== ''
      const packsOk = draft.packs.length > 0 && draft.packs.every((p) => p.goal.trim() !== '')
      const canManual = draft.title.trim() !== '' && packsOk

      const copyChecklist = () => {
        const b = bridge.checklist
        if (!b) return
        const next = {
          title: b.title || draft.title,
          confirmed: (b.answered || 0) + ' 项已核' + (b.total && b.answered < b.total ? '，' + (b.total - b.answered) + ' 项还没定' : ''),
        }
        update({ title: next.title || draft.title, confirmed: next.confirmed })
      }

      return h('div', { className: 'ti-root' },
        h('style', null, STYLES),
        bridge.checklist && h('div', { className: 'ti-bridge' },
          h('span', null, '核对答案：' + (bridge.checklist.title || '（未命名）') + ' · ' + (bridge.checklist.answered || 0) + (bridge.checklist.total ? '／' + bridge.checklist.total : '') + ' 项'),
          h('button', { type: 'button', onClick: copyChecklist }, '抄进来')),
        h('div', { className: 'ti-card' },
          h('p', { className: 'ti-label' }, '任务名'),
          h('input', {
            className: 'ti-input', type: 'text', value: draft.title, placeholder: '比如「给猕猴桃换发色」',
            onChange: (e) => update({ title: e.target.value }),
          }),
          h('p', { className: 'ti-label' }, '总目标'),
          h('textarea', {
            className: 'ti-input ti-textarea', value: draft.goal, placeholder: '一句话说清要什么结果',
            onChange: (e) => update({ goal: e.target.value }),
          }),
          h('p', { className: 'ti-label' }, '已确认信息'),
          h('textarea', {
            className: 'ti-input ti-textarea', value: draft.confirmed, placeholder: '核对过的参数、路径、限制；也可以点上面的「抄进来」',
            onChange: (e) => update({ confirmed: e.target.value }),
          }),
          h('button', {
            type: 'button', className: 'ti-submit', disabled: !canAuto || status === 'sending',
            onClick: () => send(buildAuto(), () => writeBridge(sessionId, {
              dispatch: { title: draft.title, count: draft.packs.length },
            })),
          }, '自动分发（我拆我派）'),
          h('p', { className: 'ti-hint' }, '自动分发：我按角色拆包直接派，同时最多 5 个；只有要你拍板的事我才停下来问。')),
        h('button', { type: 'button', className: 'ti-mini', onClick: () => setShowManual(!showManual) },
          showManual ? '收起手动拆包' : '手动拆包（可选）'),
        showManual ? h('div', { className: 'ti-card' },
          draft.packs.map((p, i) => h(Pack, {
            key: 'p' + i, pack: p, index: i,
            onChange: (next) => update({ packs: draft.packs.map((x, j) => (j === i ? next : x)) }),
            onRemove: () => update({ packs: draft.packs.filter((_, j) => j !== i) }),
          })),
          h('button', { type: 'button', className: 'ti-mini', onClick: () => update({ packs: draft.packs.concat([newPack()]) }) }, '+ 加一个包'),
          h('button', {
            type: 'button', className: 'ti-submit', disabled: !canManual || status === 'sending',
            onClick: () => send(buildManual(), () => writeBridge(sessionId, {
              dispatch: { title: draft.title, count: draft.packs.length },
            })),
          }, '按我拆的包派')) : null,
        status === 'sent' && h('p', { className: 'ti-note' }, '已投递，等我在对话里拆包派活。'),
        status === 'error' && h('p', { className: 'ti-note ti-err' }, '投递失败，请重试。'),
      )
    }

    /* ---------------- UI 画布（手绘界面，给小鱼照着做） ---------------- */
    const UI_URL = '/info-check/designs'
    const UI_TYPES = ['按钮', '输入框', '文本', '卡片', '下拉', '勾选框', '图片位', '子画布']
    const UI_DEFAULT = {
      按钮: { w: 120, h: 34, text: '按钮' },
      输入框: { w: 200, h: 32, text: '' },
      文本: { w: 160, h: 22, text: '文字' },
      卡片: { w: 240, h: 140, text: '' },
      下拉: { w: 180, h: 32, text: '请选择', options: ['选项一', '选项二'] },
      勾选框: { w: 140, h: 24, text: '勾选', options: ['选项一', '选项二'] },
      图片位: { w: 120, h: 120, text: '' },
      子画布: { w: 220, h: 160, text: '' },
    }

    const UI_STYLES = `
      .ui-shell{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;}
      .ui-root{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:6px;padding:8px;font-size:12.5px;color:var(--dsw-alias-label-primary);height:100%;box-sizing:border-box;overflow:auto;}
      .ui-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
      .ui-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:0 0 auto;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);max-width:100%;box-sizing:border-box;}
      .ui-input{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;border-radius:5px;padding:4px 7px;font-size:12px;outline:none;font-family:inherit;}
      .ui-mini{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:5px;padding:3px 7px;font-size:11.5px;cursor:pointer;}
      .ui-mini:hover{border-color:#6b5cff;color:#8f84ff;}
      .ui-core{border:1px solid #6b5cff;background:#6b5cff;color:#fff;border-radius:5px;padding:4px 9px;font-size:12px;font-weight:600;cursor:pointer;}
      .ui-canvas{position:relative;margin-top:6px;border:1px dashed var(--dsw-alias-border-l2);border-radius:0;overflow:hidden;}
      .ui-grid{background-image:linear-gradient(rgba(255,255,255,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.05) 1px,transparent 1px);background-size:10px 10px;}
      .ui-el{position:absolute;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:0;background:rgba(107,92,255,.10);color:var(--dsw-alias-label-primary);font-size:11.5px;display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:move;user-select:none;white-space:pre-wrap;text-align:center;padding:2px;}
      .ui-el.sel{outline:2px solid #6b5cff;outline-offset:1px;}
      .ui-el.ui-child::after{content:'↳';position:absolute;left:2px;top:0;font-size:10px;color:#8f84ff;}
      .ui-select{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;border-radius:5px;padding:3px 6px;font-size:12px;}
      .ui-el.ui-sub{border:1px dashed #6b5cff;background:rgba(107,92,255,.06);background-image:linear-gradient(rgba(255,255,255,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.05) 1px,transparent 1px);background-size:10px 10px;align-items:flex-start;justify-content:flex-start;padding:4px;color:#8f84ff;}
      .ui-handle{position:absolute;right:-4px;bottom:-4px;width:10px;height:10px;background:#6b5cff;border-radius:2px;cursor:nwse-resize;}
      .ui-hint{font-size:11px;color:var(--dsw-alias-label-secondary);margin:0;line-height:1.5;}
      .ui-err{color:var(--dsw-alias-state-error-primary,#c0392b);}
      .ui-pad{display:flex;flex-direction:column;align-items:center;gap:2px;}
      .ui-pad-float{position:absolute;right:8px;bottom:8px;z-index:20;padding:3px;background:rgba(18,18,24,.82);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.35);}
      .ui-pad-grid{display:grid;grid-template-columns:20px 20px 20px;grid-template-rows:20px 20px 20px;gap:0;}
      .ui-pad-grid button{width:20px;height:20px;padding:0;font-size:11px;line-height:1;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:0;cursor:pointer;}
      .ui-pad-grid button:hover{border-color:#6b5cff;color:#8f84ff;}
      .ui-props{display:flex;flex-direction:column;gap:4px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:6px;}
      .ui-dock{flex:0 0 auto;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1));border-top:1px solid var(--dsw-alias-border-l2);box-shadow:0 -8px 18px rgba(0,0,0,.45);padding:8px;max-height:42vh;overflow:auto;box-sizing:border-box;}
      .ui-props-closed .ui-props-body{display:none;}
      .ui-ta{box-sizing:border-box;width:100%;min-height:48px;resize:vertical;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;border-radius:5px;padding:5px 7px;font-size:12px;font-family:inherit;outline:none;}
    `

    function UiCanvasBody({ sessionId }) {
      const [canvas, setCanvas] = useState({ w: 360, h: 720 })
      const [els, setEls] = useState([])
      const [selId, setSelId] = useState('')
      const [name, setName] = useState('新界面')
      const [drag, setDrag] = useState(null)
      const [designs, setDesigns] = useState([])
      const [sizeEdit, setSizeEdit] = useState(false)
      const [wDraft, setWDraft] = useState('360')
      const [hDraft, setHDraft] = useState('720')
      const [hint, setHint] = useState('')
      const [err, setErr] = useState('')
      // 视图缩放（Ctrl+滚轮在空白处）：只影响看，不改元素真实坐标/尺寸
      const [zoom, setZoom] = useState(1)
      const [optDraft, setOptDraft] = useState('')
      const [snap, setSnap] = useState(true) // 吸附开关（画布边 / 中线 / 其它元素）
      const [propsOpen, setPropsOpen] = useState(true) // 属性面板展开/收起
      const [paletteOpen, setPaletteOpen] = useState(true) // 「加元素」那一行展开/收起
      // 大画布平移：⬆⬅→⬇ 每次挪 40px；「动」按住拖动整块画布
      const padRef = useRef(null)
      const [padActive, setPadActive] = useState(false)
      // 轮盘自己的位置（离面板右/下角的距离）——「动」按住拖的是它，不是画布
      const [padPos, setPadPos] = useState({ right: 8, bottom: 8 })
      const canvasRef = useRef(null)

      const sel = els.find((e) => e.id === selId) || null

      // 拖拽 / 拉大小：挂在 window 上，鼠标移出画布也不丢
      useEffect(() => {
        if (!drag) return undefined
        const SNAP = 6 // 吸附阈值（屏幕像素，按 zoom 折算）
        const GRID = 10 // 网格步长，和画布背景网格（background-size:10px）一致
        // 网格吸附：离最近网格线在阈值内就吸上去
        const snapGrid = (v) => {
          const r = Math.round(v / GRID) * GRID
          return Math.abs(r - v) <= SNAP / zoom ? r : v
        }
        // 一条轴上的吸附：把左/上边或右/下边吸到最近的候选线（画布边、中线、其它元素的边）
        const snapAxis = (pos, size, targets) => {
          let best = null
          for (const t of targets) {
            const d1 = t - pos
            const d2 = t - (pos + size)
            for (const d of [d1, d2]) {
              if (Math.abs(d) > SNAP / zoom) continue
              if (!best || Math.abs(d) < Math.abs(best)) best = d
            }
          }
          return best === null ? pos : pos + best
        }
        // 拉大小只吸「正在拖的那条边」（右边/下边），绝不吸左边/上边，
        // 否则 w 会被吸回 el.x，元素立刻塌成一坨。
        const snapEdge = (fixed, size, targets) => {
          let best = null
          for (const t of targets) {
            const d = t - (fixed + size)
            if (Math.abs(d) > SNAP / zoom) continue
            if (!best || Math.abs(d) < Math.abs(best)) best = d
          }
          return best === null ? size : size + best
        }

        const move = (e) => {
          const dx = (e.clientX - drag.sx) / zoom
          const dy = (e.clientY - drag.sy) / zoom
          setEls((old) => {
            const cur = old.find((x) => x.id === drag.id)
            if (!cur) return old
            // 候选吸附线：画布四边 + 中线 + 其它元素的边
            const xs = [0, canvas.w / 2, canvas.w]
            const ys = [0, canvas.h / 2, canvas.h]
            for (const o of old) {
              if (o.id === drag.id) continue
              xs.push(o.x, o.x + o.w)
              ys.push(o.y, o.y + o.h)
            }
            return old.map((el) => {
              if (el.id !== drag.id) return el
              if (drag.mode === 'move') {
                // 夹在幕布内：左右上下都不许拖出画布
                const nx = Math.min(Math.max(0, Math.round(drag.ox + dx)), Math.max(0, canvas.w - el.w))
                const ny = Math.min(Math.max(0, Math.round(drag.oy + dy)), Math.max(0, canvas.h - el.h))
                // 已经离开起点超过阈值就别再吸回去
                const keepX = Math.abs(nx - drag.ox) > SNAP / zoom ? xs.filter((t) => Math.abs(t - drag.ox) > 1) : xs
                const keepY = Math.abs(ny - drag.oy) > SNAP / zoom ? ys.filter((t) => Math.abs(t - drag.oy) > 1) : ys
                const ex = snap ? snapAxis(nx, el.w, keepX) : nx
                const ey = snap ? snapAxis(ny, el.h, keepY) : ny
                // 边线没吸上就试网格，网格也没吸上就用原值
                const fx = Math.round(snap ? (ex === nx ? snapGrid(nx) : ex) : nx)
                const fy = Math.round(snap ? (ey === ny ? snapGrid(ny) : ey) : ny)
                return {
                  ...el,
                  x: Math.min(Math.max(0, fx), Math.max(0, canvas.w - el.w)),
                  y: Math.min(Math.max(0, fy), Math.max(0, canvas.h - el.h)),
                }
              }
              const nw = Math.max(10, Math.round(drag.ow + dx))
              const nh = Math.max(10, Math.round(drag.oh + dy))
              let ww = snap ? Math.max(10, Math.round(snapEdge(el.x, nw, xs))) : nw
              let hh = snap ? Math.max(10, Math.round(snapEdge(el.y, nh, ys))) : nh
              if (snap && ww === nw) ww = Math.max(10, Math.round(snapGrid(el.x + nw) - el.x))
              if (snap && hh === nh) hh = Math.max(10, Math.round(snapGrid(el.y + nh) - el.y))
              // 不许拉出幕布：右边最多到画布右边，下边最多到画布底
              ww = Math.min(ww, Math.max(10, canvas.w - el.x))
              hh = Math.min(hh, Math.max(10, canvas.h - el.y))
              return { ...el, w: ww, h: hh }
            })
          })
        }
        const up = () => setDrag(null)
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
        return () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
      }, [drag, zoom, snap])

      // Ctrl+滚轮缩放视图：必须用非 passive 监听，否则拦不住浏览器整页缩放
      useEffect(() => {
        const el = canvasRef.current
        if (!el) return undefined
        const onWheel = (e) => {
          if (!e.ctrlKey) return
          e.preventDefault()
          setZoom((z) => Math.round(Math.max(0.25, Math.min(4, z * (e.deltaY > 0 ? 0.9 : 1.1))) * 100) / 100)
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
      }, [])

      // 「动」按住时拖动的是轮盘本身（长按移动整体位置）
      useEffect(() => {
        if (!padActive) return undefined
        const move = (e) => {
          const start = padRef.current
          if (!start) return
          const dx = e.clientX - start.x
          const dy = e.clientY - start.y
          padRef.current = { x: e.clientX, y: e.clientY }
          setPadPos((p) => ({
            right: Math.max(0, Math.min(1200, p.right - dx)),
            bottom: Math.max(0, Math.min(1600, p.bottom - dy)),
          }))
        }
        const up = () => { setPadActive(false); padRef.current = null }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
        return () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
      }, [padActive])

      // 画布本身撑满内容、不滚动；真正能滚的是外层容器（面板）。
      // 所以往上找第一个「可滚」的祖先再滚，否则点方向键毫无反应。
      const panBy = (dx, dy) => {
        let el = canvasRef.current ? canvasRef.current.parentElement : null
        while (el && el !== document.body) {
          const cs = window.getComputedStyle(el)
          const scrollY = (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight
          const scrollX = (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth
          if (scrollY || scrollX) {
            el.scrollLeft += dx
            el.scrollTop += dy
            try {
              plog('pad pan ' + dx + ',' + dy + ' on ' + String(el.className || el.tagName) + ' top=' + Math.round(el.scrollTop) + ' left=' + Math.round(el.scrollLeft))
            } catch { /* ignore */ }
            return
          }
          el = el.parentElement
        }
        try { plog('pad pan ' + dx + ',' + dy + ' NO-SCROLLER') } catch { /* ignore */ }
      }

      const startPadDrag = (e) => {
        e.preventDefault()
        e.stopPropagation()
        padRef.current = { x: e.clientX, y: e.clientY }
        setPadActive(true)
      }

      const loadDesigns = useCallback(() => {
        fetch(UI_URL + '?sessionId=' + encodeURIComponent(sessionId || ''), { headers: { accept: 'application/json' } })
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
          .then((j) => setDesigns(Array.isArray(j && j.designs) ? j.designs : []))
          .catch((e) => setErr('取设计稿失败：' + String((e && e.message) || e)))
      }, [sessionId])

      useEffect(() => { loadDesigns() }, [loadDesigns])

      const addEl = (type) => {
        const d = UI_DEFAULT[type] || { w: 120, h: 32, text: type }
        const id = 'el-' + Math.random().toString(16).slice(2, 8)
        const maxY = els.reduce((m, e) => Math.max(m, e.y + e.h), 10)
        const next = { id, type, text: d.text, fn: '', note: '', parent: '', options: Array.isArray(d.options) ? d.options.slice() : [], x: 12, y: Math.min(maxY + 8, Math.max(10, canvas.h - d.h - 10)), w: d.w, h: d.h }
        setEls((old) => old.concat([next]))
        setSelId(id)
      }

      const patchSel = (patch) => setEls((old) => old.map((e) => (e.id === selId ? { ...e, ...patch } : e)))
      const delSel = () => {
        setEls((old) => old.filter((e) => e.id !== selId))
        setSelId('')
      }

      const save = async () => {
        setErr('')
        try {
          const doc = { title: name, canvas, elements: els }
          const res = await fetch(UI_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, name, doc }),
          })
          const j = await res.json().catch(() => null)
          if (!res.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + res.status))
          setDesigns(Array.isArray(j.designs) ? j.designs : [])
          setHint('已保存：' + (j.saved && j.saved.json ? j.saved.json : 'ok'))
          setTimeout(() => setHint(''), 6000)
        } catch (e) {
          setErr('保存失败：' + String((e && e.message) || e))
        }
      }

      const open = async (d) => {
        setErr('')
        try {
          const res = await fetch(UI_URL + '?sessionId=' + encodeURIComponent(sessionId || '') + '&name=' + encodeURIComponent(d.name), { headers: { accept: 'application/json' } })
          const j = await res.json().catch(() => null)
          if (!res.ok || !j || !j.doc) throw new Error('读不到这份设计稿')
          const doc = j.doc
          setEls(Array.isArray(doc.elements) ? doc.elements : [])
          if (doc.canvas) setCanvas({ w: doc.canvas.w || 360, h: doc.canvas.h || 720 })
          setName(doc.title || d.name)
          setSelId('')
          setHint('已载入：' + d.name)
          setTimeout(() => setHint(''), 5000)
        } catch (e) {
          setErr('载入失败：' + String((e && e.message) || e))
        }
      }

      /** 删掉一份已保存的设计稿（.json + .md 一起删）。 */
      const removeDesign = async (d) => {
        if (!window.confirm('删掉这份设计稿？\n' + d.name)) return
        setErr('')
        try {
          const res = await fetch(UI_URL + '?sessionId=' + encodeURIComponent(sessionId || '') + '&name=' + encodeURIComponent(d.name), { method: 'DELETE' })
          const j = await res.json().catch(() => null)
          if (!res.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + res.status))
          setDesigns(Array.isArray(j.designs) ? j.designs : [])
          setHint('已删除：' + d.name)
          setTimeout(() => setHint(''), 5000)
        } catch (e) {
          setErr('删除失败：' + String((e && e.message) || e))
        }
      }

      return h('div', { className: 'ui-shell' },
        h('div', { className: 'ui-bar' },
          h('input', { className: 'ui-input', type: 'text', value: name, placeholder: '界面名（比如 信息核对面板）', onChange: (e) => setName(e.target.value), style: { flex: '1 1 120px' } }),
          h('button', { type: 'button', className: 'ui-core', onClick: save }, '保存'),
          h('button', {
            type: 'button', className: 'ui-mini', title: '展开 / 收起「加元素」那一行',
            onClick: () => setPaletteOpen(!paletteOpen),
          }, paletteOpen ? '收起元素 ▴' : '展开元素 ▾'),
          h('button', { type: 'button', className: 'ui-mini', onClick: () => setSizeEdit(!sizeEdit) }, '改尺寸'),
          h('button', {
            type: 'button', className: 'ui-mini', title: '缩放复位到 100%',
            onClick: () => setZoom(1),
          }, Math.round(zoom * 100) + '%'),
          h('label', { className: 'ui-hint', title: '开着：拖动/拉大小时吸到画布边、中线、其它元素', style: { cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: snap, onChange: (e) => setSnap(e.target.checked) }),
            ' 吸附'),
          h('button', { type: 'button', className: 'ui-mini', onClick: loadDesigns }, '刷新')),
        sizeEdit ? h('div', { className: 'ui-row' },
          h('span', { className: 'ui-hint' }, '画布宽'),
          h('input', { className: 'ui-input', type: 'number', value: wDraft, onChange: (e) => setWDraft(e.target.value), style: { width: '64px' } }),
          h('span', { className: 'ui-hint' }, '高'),
          h('input', { className: 'ui-input', type: 'number', value: hDraft, onChange: (e) => setHDraft(e.target.value), style: { width: '64px' } }),
          h('button', {
            type: 'button', className: 'ui-mini',
            onClick: () => {
              const w = Math.max(200, Math.min(2000, Number(wDraft) || 360))
              const hh = Math.max(200, Math.min(4000, Number(hDraft) || 720))
              setCanvas({ w, h: hh })
              // 画布缩小时，把已有的元素收回幕布里
              setEls((old) => old.map((el) => ({
                ...el,
                x: Math.min(el.x, Math.max(0, w - el.w)),
                y: Math.min(el.y, Math.max(0, hh - el.h)),
                w: Math.min(el.w, w),
                h: Math.min(el.h, hh),
              })))
              setWDraft(String(w)); setHDraft(String(hh)); setSizeEdit(false)
            },
          }, '应用')) : null,
        paletteOpen ? h('div', { className: 'ui-bar' },
          h('span', { className: 'ui-hint' }, '加元素：'),
          UI_TYPES.map((tp) => h('button', { key: tp, type: 'button', className: 'ui-mini', onClick: () => addEl(tp) }, tp))) : null,

        h('div', { className: 'ui-root' },
        h('style', null, UI_STYLES),

        // 画布
        h('div', {
          ref: canvasRef,
          className: 'ui-canvas',
          style: { width: Math.round(canvas.w * zoom) + 'px', height: Math.round(canvas.h * zoom) + 'px', flex: '0 0 auto' },
          onClick: () => setSelId(''),
          title: 'Ctrl+滚轮 缩放视图（只影响看，不改元素尺寸）',
        },
          h('div', {
            className: 'ui-grid',
            style: { position: 'relative', width: canvas.w + 'px', height: canvas.h + 'px', transform: 'scale(' + zoom + ')', transformOrigin: 'top left' },
          },
          els.map((el) => h('div', {
            key: el.id,
            className: 'ui-el' + (el.id === selId ? ' sel' : '') + (el.type === '子画布' ? ' ui-sub' : '') + (el.parent ? ' ui-child' : ''),
            style: { left: el.x + 'px', top: el.y + 'px', width: el.w + 'px', height: el.h + 'px' },
            onMouseDown: (e) => {
              e.stopPropagation()
              setSelId(el.id)
              setDrag({ id: el.id, mode: 'move', sx: e.clientX, sy: e.clientY, ox: el.x, oy: el.y, ow: el.w, oh: el.h })
            },
            onClick: (e) => e.stopPropagation(),
          },
            el.type === '子画布'
              ? h('div', { style: { width: '100%', textAlign: 'left', fontSize: '10.5px', opacity: .9 } }, '子画布 · ' + el.w + '×' + el.h)
              : Array.isArray(el.options) && el.options.length && (el.type === '下拉' || el.type === '勾选框')
              ? h('div', { style: { textAlign: 'left', width: '100%', padding: '0 4px', fontSize: '11px' } },
                h('div', { style: { opacity: .85 } }, el.text || el.type),
                el.options.map((op, oi) => h('div', { key: oi }, (el.type === '勾选框' ? '☐ ' : '· ') + op)))
              : (el.text || el.type),
            el.id === selId ? h('div', {
              className: 'ui-handle',
              onMouseDown: (e) => {
                e.stopPropagation()
                setDrag({ id: el.id, mode: 'size', sx: e.clientX, sy: e.clientY, ox: el.x, oy: el.y, ow: el.w, oh: el.h })
              },
            }) : null)))),

        h('p', { className: 'ui-hint' }, '拖元素移动，拖右下角小方块改大小；Ctrl+滚轮在空白处缩放视图（' + Math.round(zoom * 100) + '%，25%–400%）；' + (snap ? '拖动时吸附画布边/中线/其它元素/10px 网格；' : '吸附已关；') + '选中后在下面写文案和功能说明。'),
        hint ? h('p', { className: 'ui-hint' }, hint) : null,
        err ? h('p', { className: 'ui-hint ui-err' }, err) : null,


        // 已保存的设计稿
        h('div', { className: 'ui-props' },
          h('p', { className: 'ui-hint' }, '已保存的设计稿（' + designs.length + '）'),
          designs.length === 0
            ? h('p', { className: 'ui-hint' }, '还没有。点上面「保存」就落到工作区 .dsh-info-check\\designs\\')
            : designs.slice(0, 20).map((d) => h('div', { key: d.name, className: 'ui-row' },
              h('span', { className: 'ui-hint', style: { flex: '1 1 auto' } }, d.name),
              h('button', { type: 'button', className: 'ui-mini', onClick: () => open(d) }, '载入'),
              h('button', { type: 'button', className: 'ui-mini', onClick: () => removeDesign(d) }, '删除'))))),
        // 属性
        sel ? h('div', { className: 'ui-props ui-dock' + (propsOpen ? '' : ' ui-props-closed') },
          h('div', { className: 'ui-row' },
            h('span', { className: 'ui-hint' }, '属性 · ' + sel.type),
            h('button', { type: 'button', className: 'ui-mini', onClick: () => setPropsOpen(!propsOpen) }, propsOpen ? '收起 ▾' : '展开 ▸'),
            h('button', { type: 'button', className: 'ui-mini', style: { marginLeft: 'auto' }, onClick: delSel }, '删掉这个')),
          h('div', { className: 'ui-props-body' },
          // 位置 / 尺寸可以直接输数字（原来只有只读文字）
          h('div', { className: 'ui-row' },
            h('span', { className: 'ui-hint' }, 'X'),
            h('input', {
              className: 'ui-input', type: 'number', value: sel.x, style: { width: '52px' },
              onChange: (e) => {
                const v = Number(e.target.value)
                if (!Number.isFinite(v)) return
                patchSel({ x: Math.min(Math.max(0, Math.round(v)), Math.max(0, canvas.w - sel.w)) })
              },
            }),
            h('span', { className: 'ui-hint' }, 'Y'),
            h('input', {
              className: 'ui-input', type: 'number', value: sel.y, style: { width: '52px' },
              onChange: (e) => {
                const v = Number(e.target.value)
                if (!Number.isFinite(v)) return
                patchSel({ y: Math.min(Math.max(0, Math.round(v)), Math.max(0, canvas.h - sel.h)) })
              },
            }),
            h('span', { className: 'ui-hint' }, '宽'),
            h('input', {
              className: 'ui-input', type: 'number', value: sel.w, style: { width: '52px' },
              onChange: (e) => {
                const v = Number(e.target.value)
                if (!Number.isFinite(v)) return
                patchSel({ w: Math.min(Math.max(10, Math.round(v)), Math.max(10, canvas.w - sel.x)) })
              },
            }),
            h('span', { className: 'ui-hint' }, '高'),
            h('input', {
              className: 'ui-input', type: 'number', value: sel.h, style: { width: '52px' },
              onChange: (e) => {
                const v = Number(e.target.value)
                if (!Number.isFinite(v)) return
                patchSel({ h: Math.min(Math.max(10, Math.round(v)), Math.max(10, canvas.h - sel.y)) })
              },
            })),
          // 所属画布：主画布，或某个子画布
          h('div', { className: 'ui-row' },
            h('span', { className: 'ui-hint' }, '所属画布'),
            h('select', {
              className: 'ui-select',
              value: sel.parent || '',
              onChange: (e) => patchSel({ parent: e.target.value }),
            },
              h('option', { value: '' }, '主画布'),
              els.filter((x) => x.type === '子画布' && x.id !== sel.id).map((x, i) =>
                h('option', { key: x.id, value: x.id }, '子画布 #' + (i + 1) + '（' + x.w + '×' + x.h + '）')))),
          h('input', { className: 'ui-input', type: 'text', value: sel.text || '', placeholder: '文案（界面上显示的字）', onChange: (e) => patchSel({ text: e.target.value }) }),
          (sel.type === '下拉' || sel.type === '勾选框') ? h('div', { className: 'ui-props' },
            h('p', { className: 'ui-hint' }, '选项（' + ((sel.options || []).length) + '）'),
            (sel.options || []).map((op, oi) => h('div', { key: 'op' + oi, className: 'ui-row' },
              h('span', { className: 'ui-hint', style: { flex: '1 1 auto' } }, op),
              h('button', {
                type: 'button', className: 'ui-mini',
                onClick: () => patchSel({ options: (sel.options || []).filter((_, j) => j !== oi) }),
              }, '删'))),
            h('div', { className: 'ui-row' },
              h('input', {
                className: 'ui-input', type: 'text', value: optDraft, placeholder: '新选项文字',
                onChange: (e) => setOptDraft(e.target.value),
                style: { flex: '1 1 100px' },
              }),
              h('button', {
                type: 'button', className: 'ui-mini',
                onClick: () => {
                  const v = String(optDraft || '').trim()
                  if (!v) return
                  patchSel({ options: (sel.options || []).concat([v]) })
                  setOptDraft('')
                },
              }, '加选项'))) : null,
          h('textarea', { className: 'ui-ta', value: sel.fn || '', placeholder: '功能说明：点了 / 填了会发生什么（这是给我看的关键）', onChange: (e) => patchSel({ fn: e.target.value }) }),
          h('textarea', { className: 'ui-ta', value: sel.note || '', placeholder: '备注（可选）：尺寸、颜色、状态、禁用条件…', onChange: (e) => patchSel({ note: e.target.value }) })))
          : h('p', { className: 'ui-hint' }, '还没选元素。点画布里的元素，或上面「加元素」。'),

        // 大画布位置：方向盘（照「新界面」设计稿：⬆ 20,0 / ⬅ 0,20 / 动 20,20 / → 40,20 / ⬇ 20,40，各 20×20）
        h('div', { className: 'ui-pad ui-pad-float', style: { right: padPos.right + 'px', bottom: padPos.bottom + 'px' } },
          h('div', { className: 'ui-pad-grid' },
            h('button', { type: 'button', title: '调整画布向上平移', style: { gridArea: '1 / 2' }, onClick: () => panBy(0, 10) }, '⬆'),
            h('button', { type: 'button', title: '调整画布向左平移', style: { gridArea: '2 / 1' }, onClick: () => panBy(10, 0) }, '⬅'),
            h('button', {
              type: 'button', title: '长按移动整体位置',
              style: Object.assign({ gridArea: '2 / 2' }, padActive ? { borderColor: '#6b5cff', color: '#8f84ff' } : {}),
              onMouseDown: startPadDrag,
            }, '动'),
            h('button', { type: 'button', title: '调整画布向右平移', style: { gridArea: '2 / 3' }, onClick: () => panBy(-10, 0) }, '→'),
            h('button', { type: 'button', title: '调整画布向下平移', style: { gridArea: '3 / 2' }, onClick: () => panBy(0, -10) }, '⬇')),
        ),
      )
    }


    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote.session'],
      apply(ctx) {
        ctx.effect(
          () => ctx.sidebarRightTabs.register({
            id: ID,
            kind: KIND,
            title: () => '信息核对',
            guide: [{ id: 'info-check', order: 21.5, title: () => '信息核对', description: () => '拆待核对清单，核对 / 补全两种模式' }],
          }),
          'info-check: tab type',
        )
        ctx.effect(
          () => ctx.sidebarRightTabs.register({
            id: DISPATCH_ID,
            kind: DISPATCH_KIND,
            title: () => '任务分配',
            guide: [{ id: 'info-check-dispatch', order: 22, title: () => '任务分配', description: () => '拆任务包派给子 AI，自动分发或手填' }],
          }),
          'info-check: dispatch tab type',
        )
        ctx.effect(
          () => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: ID,
            inject: () => ({
              remote: ctx.remote,
              openTab: (kind) => { try { ctx.sidebarRight.openTab(kind) } catch (e) { console.warn('[info-check]', e) } },
            }),
          }, CheckBody)),
          'info-check: tab body',
        )
        ctx.effect(
          () => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: DISPATCH_ID,
            inject: () => ({ remote: ctx.remote }),
          }, DispatchBody)),
          'info-check: dispatch tab body',
        )

        // UI 画布（手绘界面）：拖 / 新建 / 拉大小 + 每个元素写功能说明，保存成工作区文件
        ctx.effect(
          () => ctx.sidebarRightTabs.register({
            id: UI_ID,
            kind: UI_KIND,
            title: () => 'UI 画布',
            guide: [{ id: 'info-check-ui', order: 24, title: () => 'UI 画布', description: () => '拖出来画界面，写清每个按钮干什么' }],
          }),
          'info-check: ui tab type',
        )
        ctx.effect(
          () => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: UI_ID,
          }, UiCanvasBody)),
          'info-check: ui tab body',
        )
      },
    }
  },
})
