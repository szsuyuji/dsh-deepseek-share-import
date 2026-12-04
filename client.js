/**
 * Browser half of the DeepSeek share import bundle.
 *
 * Adds one action beside Settings in the sidebar foot and one dialog in the
 * frame-wide overlay layer. The dialog posts the pasted share link to the
 * Host route registered by `index.js`; the Host fetches and stores the Session.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-deepseek-share-import',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'deepseekShareImport'
    const ROUTE = 'api/deepseek-share-import'

    const ZH = {
      'action.label': '导入 DeepSeek 分享',
      'dialog.title': '导入 DeepSeek 分享',
      'dialog.description': '粘贴 chat.deepseek.com 的分享链接，导入为当前工作区里的一个会话。',
      'dialog.url': '分享链接',
      'dialog.urlPlaceholder': 'https://chat.deepseek.com/share/…',
      'dialog.workspace': '导入到工作区',
      'dialog.cancel': '取消',
      'dialog.import': '导入',
      'dialog.importing': '正在导入…',
      'dialog.done': '完成',
      'dialog.result': '已导入「{title}」到工作区「{workspace}」。',
      'dialog.resultHint': '如果左侧列表还没出现，刷新页面即可看到。',
      'error.invalidUrl': '这不是有效的分享链接，应为 https://chat.deepseek.com/share/<id>。',
      'error.failed': '导入失败：{message}',
    }

    const EN = {
      'action.label': 'Import DeepSeek share',
      'dialog.title': 'Import a DeepSeek share',
      'dialog.description': 'Paste a chat.deepseek.com share link to import it as a session in a workspace.',
      'dialog.url': 'Share link',
      'dialog.urlPlaceholder': 'https://chat.deepseek.com/share/…',
      'dialog.workspace': 'Workspace',
      'dialog.cancel': 'Cancel',
      'dialog.import': 'Import',
      'dialog.importing': 'Importing…',
      'dialog.done': 'Done',
      'dialog.result': 'Imported "{title}" into workspace "{workspace}".',
      'dialog.resultHint': 'Reload the page if the sidebar list has not shown it yet.',
      'error.invalidUrl': 'That is not a share link; expected https://chat.deepseek.com/share/<id>.',
      'error.failed': 'Import failed: {message}',
    }

    /** Shared open/closed state of the import dialog. */
    let open = false
    const listeners = new Set()
    const getOpen = () => open
    const subscribe = (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
    const setOpen = (next) => {
      if (open === next) return
      open = next
      for (const listener of listeners) listener()
    }

    const CSS = `
      .dssi-trigger {
        display: inline-flex; align-items: center; justify-content: center; gap: 8px;
        min-height: 30px; padding: 0 8px; max-width: 100%;
        border: 0; border-radius: 8px; background: transparent; cursor: pointer;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px;
        text-align: left; white-space: nowrap; overflow: hidden;
      }
      .dssi-trigger:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
      .dssi-trigger:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dssi-trigger-icon { flex: none; display: block; }
      .dssi-trigger-label { overflow: hidden; text-overflow: ellipsis; }
      .dssi-backdrop {
        position: fixed; inset: 0; z-index: 60; pointer-events: auto;
        display: flex; align-items: center; justify-content: center; padding: 16px;
        background: rgba(15, 23, 42, 0.42);
      }
      .dssi-panel {
        box-sizing: border-box; width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 32px);
        overflow: auto; padding: 18px 18px 14px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px;
        background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
        box-shadow: 0 18px 48px rgba(15, 23, 42, 0.28);
        font-size: 13px; line-height: 1.5;
      }
      .dssi-title { margin: 0 0 4px; font-size: 15px; font-weight: 600; }
      .dssi-description { margin: 0 0 14px; color: var(--dsw-alias-label-secondary); }
      .dssi-field { display: block; margin-bottom: 12px; }
      .dssi-label { display: block; margin-bottom: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .dssi-input, .dssi-select {
        box-sizing: border-box; width: 100%; height: 34px; padding: 0 10px;
        border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px;
        background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
        font: inherit; font-size: 13px;
      }
      .dssi-input:focus-visible, .dssi-select:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 0; border-color: transparent;
      }
      .dssi-error { margin: 2px 0 10px; color: var(--dsw-alias-state-error-primary); }
      .dssi-success { margin: 2px 0 6px; color: var(--dsw-alias-state-success-primary); }
      .dssi-hint { margin: 0 0 12px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .dssi-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
      .dssi-button {
        min-height: 32px; padding: 0 14px; border-radius: 8px; cursor: pointer;
        border: 1px solid var(--dsw-alias-border-l2); background: transparent;
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px;
      }
      .dssi-button:hover { background: var(--dsw-alias-bg-layer-2); }
      .dssi-button[disabled] { cursor: default; opacity: 0.55; }
      .dssi-button-primary { border-color: transparent; background: var(--dsw-alias-brand-primary); color: #fff; }
      .dssi-button-primary:hover { background: var(--dsw-alias-brand-primary); opacity: 0.9; }
    `

    const Style = () => h('style', { 'data-dsh-plugin': 'deepseek-share-import' }, CSS)

    /** The link glyph used by the sidebar action. */
    function Icon(props) {
      return h('svg', {
        className: 'dssi-trigger-icon', width: props.size ?? 16, height: props.size ?? 16,
        viewBox: '0 0 36 36', 'aria-hidden': 'true', focusable: 'false',
      },
        h('path', {
          d: 'M10 7h16a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4h-9l-6 5v-5h-1a4 4 0 0 1-4-4v-8a4 4 0 0 1 4-4Z',
          fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M18 11.5v6.2m-2.6-2.6L18 17.7l2.6-2.6',
          fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      )
    }

    /** The sidebar action beside Settings. */
    function ImportAction(props) {
      const wide = props.wide !== false
      const t = props.t
      return h(React.Fragment, null,
        h(Style),
        h('button', {
          type: 'button',
          className: 'dssi-trigger',
          title: t('action.label'),
          'aria-label': t('action.label'),
          'aria-haspopup': 'dialog',
          onClick: () => { setOpen(true) },
        },
          h(Icon, { size: wide ? 16 : 18 }),
          wide ? h('span', { className: 'dssi-trigger-label' }, t('action.label')) : null,
        ),
      )
    }

    /** Post one import request to the Host route. */
    async function requestImport(share, workspaceId, signal) {
      const target = new URL(ROUTE, document.baseURI)
      const carrier = globalThis.__DSH_TRANSPORT__?.fetch
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: share, workspaceId }),
        signal,
      }
      let response
      try {
        response = carrier === undefined
          ? await globalThis.fetch(target.href, { ...init, credentials: 'same-origin' })
          : await carrier(target.href, init)
      } catch (error) {
        return { ok: false, error: { message: error instanceof Error ? error.message : String(error) } }
      }
      let payload
      try {
        payload = await response.json()
      } catch (_notJson) {
        return { ok: false, error: { message: `HTTP ${response.status}` } }
      }
      if (payload === null || typeof payload !== 'object') return { ok: false, error: { message: `HTTP ${response.status}` } }
      return payload
    }

    /** Await one optional store reload; a failure only delays the sidebar update. */
    async function reload(method, receiver) {
      if (typeof method !== 'function') return
      try {
        await method.call(receiver)
      } catch (_failure) {
        // The success view already tells the user to reload the page.
      }
    }

    /** The import dialog in the overlay layer. */
    function ImportDialog(props) {
      const openNow = useSyncExternalStore(subscribe, getOpen)
      const t = props.t
      const injected = props.importShare
      const workspaces = props.useWorkspaces(state => state.items) ?? []
      // The session the reader is looking at picks the default target workspace.
      const openSessionId = props.useSessions((state) => {
        const byId = state && typeof state === 'object' ? state.byId : undefined
        if (byId === null || typeof byId !== 'object') return undefined
        return Object.values(byId).find(session => (session?.retainedBy?.mainView ?? 0) > 0)?.id
      })
      const [share, setShare] = useState('')
      const [workspaceId, setWorkspaceId] = useState('')
      const [phase, setPhase] = useState('editing')
      const [error, setError] = useState('')
      const [done, setDone] = useState(null)
      const panelRef = useRef(null)

      // A closed dialog forgets the previous attempt; reopening starts clean.
      useEffect(() => {
        if (!openNow) return undefined
        setPhase(current => (current === 'running' ? current : 'editing'))
        setError('')
        setDone(null)
        return undefined
      }, [openNow])

      useEffect(() => {
        if (!openNow) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            // A running import keeps the dialog until the answer arrives; the
            // Host request is not abandoned by closing.
            if (phase !== 'running') setOpen(false)
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => { window.removeEventListener('keydown', onKeyDown) }
      }, [openNow, phase])

      // Keep Tab inside the dialog, like the host modals do.
      useEffect(() => {
        if (!openNow) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Tab' || panelRef.current === null) return
          const focusable = [...panelRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]')]
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown)
        return () => { document.removeEventListener('keydown', onKeyDown) }
      }, [openNow, phase])

      const items = Array.isArray(workspaces) ? workspaces : []
      const preferredId = openSessionId === undefined || openSessionId === null
        ? undefined
        : items.find(item => Array.isArray(item.sessionIds) && item.sessionIds.includes(openSessionId))?.workspaceId
      const selectedId = workspaceId !== '' && items.some(item => item.workspaceId === workspaceId)
        ? workspaceId
        : (preferredId ?? items[0]?.workspaceId ?? '')
      const running = phase === 'running'

      if (!openNow) return null

      const close = () => {
        if (running) return
        setOpen(false)
      }
      const submit = async () => {
        const value = share.trim()
        if (!/^https?:\/\/chat\.deepseek\.com\/share\/[A-Za-z0-9_-]+\/?$/u.test(value)) {
          setError(t('error.invalidUrl'))
          return
        }
        if (selectedId === '') {
          setError(t('error.failed', { message: 'no workspace' }))
          return
        }
        setPhase('running')
        setError('')
        const answer = await injected(value, selectedId)
        if (answer?.ok === true) {
          const title = typeof answer.title === 'string' ? answer.title : value
          const workspace = typeof answer.workspaceTitle === 'string' ? answer.workspaceTitle : selectedId
          setDone({ title, workspace })
          setPhase('done')
          return
        }
        setPhase('editing')
        setError(t('error.failed', { message: String(answer?.error?.message ?? 'unknown error') }))
      }

      const body = phase === 'done' && done !== null
        ? h(React.Fragment, null,
          h('p', { className: 'dssi-success', role: 'status' }, t('dialog.result', { title: done.title, workspace: done.workspace })),
          h('p', { className: 'dssi-hint' }, t('dialog.resultHint')),
        )
        : h(React.Fragment, null,
          h('p', { className: 'dssi-description' }, t('dialog.description')),
          h('label', { className: 'dssi-field' },
            h('span', { className: 'dssi-label' }, t('dialog.url')),
            h('input', {
              className: 'dssi-input',
              type: 'text',
              value: share,
              placeholder: t('dialog.urlPlaceholder'),
              autoFocus: true,
              spellCheck: false,
              disabled: running,
              onChange: (event) => { setShare(event.target.value); setError('') },
              onKeyDown: (event) => {
                if (event.key === 'Enter' && !running) { event.preventDefault(); void submit() }
              },
            }),
          ),
          h('label', { className: 'dssi-field' },
            h('span', { className: 'dssi-label' }, t('dialog.workspace')),
            h('select', {
              className: 'dssi-select',
              value: selectedId,
              disabled: running,
              onChange: (event) => { setWorkspaceId(event.target.value) },
            }, items.map(item => h('option', { key: item.workspaceId, value: item.workspaceId }, item.title || item.path || item.workspaceId))),
          ),
          error === '' ? null : h('p', { className: 'dssi-error', role: 'alert' }, error),
        )

      return h(React.Fragment, null,
        h(Style),
        h('div', {
          className: 'dssi-backdrop',
          onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
        },
          h('div', {
            className: 'dssi-panel',
            role: 'dialog',
            ref: panelRef,
            'aria-modal': 'true',
            'aria-labelledby': 'dssi-dialog-title',
          },
            h('h2', { className: 'dssi-title', id: 'dssi-dialog-title' }, t('dialog.title')),
            body,
            h('div', { className: 'dssi-actions' },
              phase === 'done'
                ? h('button', { className: 'dssi-button dssi-button-primary', type: 'button', onClick: close }, t('dialog.done'))
                : h(React.Fragment, null,
                  h('button', { className: 'dssi-button', type: 'button', disabled: running, onClick: close }, t('dialog.cancel')),
                  h('button', {
                    className: 'dssi-button dssi-button-primary', type: 'button', disabled: running, onClick: () => { void submit() },
                  }, running ? t('dialog.importing') : t('dialog.import')),
                ),
            ),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'workspaces'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'deepseek-share-import: dictionaries')
        const injected = {
          importShare: async (share, workspaceId) => {
            const answer = await requestImport(share, workspaceId, new AbortController().signal)
            // The Host stored the Session without a live Agent, so ask the mounted
            // stores to reload; a client build without these methods keeps the
            // answer and the dialog tells the user to reload the page.
            await reload(ctx.sessions?.refresh, ctx.sessions)
            await reload(ctx.workspaces?.refresh, ctx.workspaces)
            return answer
          },
        }
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'deepseek-share-import',
          order: 20,
          locale: NS,
          inject: () => injected,
        }, ImportAction))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'deepseek-share-import.dialog',
          order: 40,
          locale: NS,
          inject: () => injected,
        }, ImportDialog))
      },
    }
  },
})
