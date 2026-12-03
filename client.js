/**
 * git-approval — Client half.
 *
 * One sidebar action beside Settings. It opens a small dialog with one
 * allow/ask switch per git action, two bulk buttons, a "require an explicit
 * commit message" switch, and Restore defaults. The Host stores the policy and
 * enforces it in `tools/pre-execute`; this page only edits it.
 */
window.__ModuleLoader__.load({
  id: '@local/git-approval',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'git-approval'

    const EN = {
      title: 'Git approval',
      lead: 'Non-destructive actions run without asking. Actions that change history ask first.',
      allowAll: 'Allow all',
      askAll: 'Ask all',
      restore: 'Restore defaults',
      protectionsOff: 'godmode is on: every git and gh command runs automatically. Turn godmode off to bring the switches back.',
      allowAllHint: 'Allow all sets every listed action to Allow; it does not bypass commands outside the list. Use godmode for that.',
      godmode: 'godmode',
      godmodeOn: 'godmode: on',
      godmodeHint: 'Bypass every git and gh approval for this profile, including commands with no slider.',
      saved: 'Saved',
      saving: 'Saving…',
      loading: 'Loading…',
      loadError: 'Could not load the policy: {error}',
      restartHint: 'The policy engine is not active in this process yet. Restart dsh to enable this panel.',
      saveError: 'Could not save: {error}',
      commitMessage: 'Require an explicit commit message',
      commitMessageHint: 'When on, every commit pauses and the assistant asks you for the message (write it or choose Suggest with AI). Only the text you answered is accepted.',
      allow: 'Allow',
      ask: 'Ask',
      on: 'On',
      off: 'Off',
      footerActionLabel: 'Git approval',
      close: 'Close',
      switchLabel: '{action}: {mode}',
      actionUpdate: 'update',
      actionFetch: 'fetch',
      actionPull: 'pull',
      actionDiff: 'diff',
      actionPush: 'push',
      actionCommit: 'commit',
      actionRebase: 'rebase',
      actionMerge: 'merge',
      actionBranchCreate: 'create branch',
      actionBranchSwitch: 'switch branch',
      actionBranchRename: 'rename branch',
      actionBranchDelete: 'delete branch',
      actionTagCreate: 'create tag',
      actionTagDelete: 'delete tag',
      hint: 'Allow actions run immediately. Ask actions go through the approval prompt.',
    }

    const ZH = {
      title: 'Git 审批',
      lead: '非破坏性操作无需询问直接执行；会改变历史的操作先询问你。',
      allowAll: '全部允许',
      askAll: '全部询问',
      restore: '恢复默认',
      protectionsOff: 'godmode 已开启：所有 git 与 gh 命令都会自动执行。关闭 godmode 即可恢复各开关。',
      allowAllHint: '“全部允许”只是把列出的操作设为允许，不会绕过列表之外的命令；如需完全绕过请使用 godmode。',
      godmode: 'godmode',
      godmodeOn: 'godmode：开',
      godmodeHint: '为该配置完全跳过所有 git 与 gh 审批，包括没有开关的命令。',
      saved: '已保存',
      saving: '保存中…',
      loading: '加载中…',
      loadError: '无法加载策略：{error}',
      restartHint: '当前进程尚未启用策略引擎。重启 dsh 后可启用此面板。',
      saveError: '无法保存：{error}',
      commitMessage: '要求提交信息由你指定',
      commitMessageHint: '开启后，每次提交都会暂停，助手会询问提交信息（自己填写或选择 AI 建议）。只有你回答过的文本才会被接受。',
      allow: '允许',
      ask: '询问',
      on: '开',
      off: '关',
      footerActionLabel: 'Git 审批',
      close: '关闭',
      switchLabel: '{action}：{mode}',
      actionUpdate: 'update',
      actionFetch: 'fetch',
      actionPull: 'pull',
      actionDiff: 'diff',
      actionPush: 'push',
      actionCommit: 'commit',
      actionRebase: 'rebase',
      actionMerge: 'merge',
      actionBranchCreate: '创建分支',
      actionBranchSwitch: '切换分支',
      actionBranchRename: '重命名分支',
      actionBranchDelete: '删除分支',
      actionTagCreate: '创建标签',
      actionTagDelete: '删除标签',
      hint: '允许的操作立即执行；询问的操作会先走审批提示。',
    }

    const ACTION_GROUPS = [
      ['update', 'fetch', 'pull', 'diff', 'push', 'commit', 'rebase', 'merge'],
      ['branchCreate', 'branchSwitch', 'branchRename', 'branchDelete', 'tagCreate', 'tagDelete'],
    ]
    const ACTIONS = ACTION_GROUPS.flat()
    const LABELS = {
      update: 'actionUpdate',
      fetch: 'actionFetch',
      pull: 'actionPull',
      diff: 'actionDiff',
      push: 'actionPush',
      commit: 'actionCommit',
      rebase: 'actionRebase',
      merge: 'actionMerge',
      branchCreate: 'actionBranchCreate',
      branchSwitch: 'actionBranchSwitch',
      branchRename: 'actionBranchRename',
      branchDelete: 'actionBranchDelete',
      tagCreate: 'actionTagCreate',
      tagDelete: 'actionTagDelete',
    }

    const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

    const styles = {
      footerGlyph: { fontFamily: MONO, fontSize: '10px', fontWeight: 700, letterSpacing: '0.6px', lineHeight: '14px' },
      footer: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: '32px', height: '32px', borderRadius: '8px', border: '1px solid transparent',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer',
      },
      backdrop: {
        position: 'fixed', inset: 0, zIndex: 60, display: 'flex', alignItems: 'center',
        justifyContent: 'center', padding: '16px',
        background: 'var(--dsw-alias-bg-mask-1)', backdropFilter: 'var(--dsw-mask-blur)',
      },
      dialog: {
        display: 'flex', flexDirection: 'column', width: 'min(460px, 100%)',
        maxHeight: 'min(640px, 88vh)', borderRadius: '14px', overflow: 'hidden', outline: 'none',
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-overlay)',
      },
      head: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
        padding: '14px 16px 10px',
      },
      title: { margin: 0, fontSize: '15px', lineHeight: '22px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      close: {
        font: 'inherit', fontSize: '13px', lineHeight: '20px', padding: '2px 8px', borderRadius: '6px',
        cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)', background: 'transparent',
        border: '1px solid transparent',
      },
      body: { display: 'flex', flexDirection: 'column', gap: '10px', overflow: 'auto', padding: '0 16px 12px' },
      lead: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
      bulkRow: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
      godmode: {
        font: 'inherit', fontSize: '12px', lineHeight: '18px', padding: '5px 10px', borderRadius: '7px',
        cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)', background: 'transparent',
        border: '1px dashed var(--dsw-alias-border-l1)',
      },
      godmodeOn: {
        font: 'inherit', fontSize: '12px', lineHeight: '18px', padding: '5px 10px', borderRadius: '7px',
        cursor: 'pointer', fontWeight: 600, color: 'var(--dsw-alias-bg-base)',
        background: 'var(--dsw-alias-state-warn-primary)',
        border: '1px solid var(--dsw-alias-state-warn-primary)',
      },
      protectionsOff: {
        margin: 0, padding: '8px 10px', borderRadius: '8px', fontSize: '12px', lineHeight: '18px',
        color: 'var(--dsw-alias-state-warn-primary)',
        border: '1px solid var(--dsw-alias-state-warn-primary)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent)',
      },
      button: {
        font: 'inherit', fontSize: '12px', lineHeight: '18px', padding: '5px 10px', borderRadius: '7px',
        cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      quiet: {
        font: 'inherit', fontSize: '12px', lineHeight: '18px', padding: '5px 10px', borderRadius: '7px',
        cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)', background: 'transparent',
        border: '1px solid transparent',
      },
      list: { display: 'flex', flexDirection: 'column', gap: '2px' },
      row: {
        display: 'flex', alignItems: 'center', gap: '10px', padding: '5px 2px',
        fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-primary)',
      },
      rowLabel: { flex: '1 1 auto', fontFamily: MONO, fontSize: '12px' },
      mode: { flex: '0 0 auto', width: '38px', textAlign: 'right', fontSize: '11px', lineHeight: '16px', fontWeight: 600 },
      track: {
        flex: '0 0 auto', position: 'relative', width: '38px', height: '22px', borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1)', cursor: 'pointer', padding: 0,
      },
      knob: {
        position: 'absolute', top: '2px', left: '2px', width: '16px', height: '16px', borderRadius: '50%',
        background: 'var(--dsw-alias-bg-base)', transition: 'transform 120ms ease',
        boxShadow: '0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 30%, transparent)',
      },
      divider: { height: '1px', background: 'var(--dsw-alias-border-l1)', margin: '4px 0' },
      toggleRow: { display: 'flex', alignItems: 'flex-start', gap: '10px' },
      toggleText: { flex: '1 1 auto', display: 'flex', flexDirection: 'column', gap: '2px' },
      toggleLabel: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-primary)' },
      toggleHint: { fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-secondary)' },
      foot: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
        padding: '10px 16px 14px', borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      status: { fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-secondary)' },
      error: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' },
    }

    /** Call the policy endpoint. */
    async function api(method, body) {
      const response = await fetch('/git-approval/api/policy', {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }))
      if (response.ok !== true || data.ok !== true) throw new Error(data.error ?? `HTTP ${response.status}`)
      return data.policy
    }

    /** One allow/ask switch. */
    function Switch(props) {
      const checked = props.checked === true
      const color = props.tone === 'brand'
        ? (checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-state-idle-primary)')
        : checked ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)'
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked,
        'aria-label': props.label,
        disabled: props.disabled === true,
        style: { ...styles.track, background: color },
        onClick: () => {
          if (props.onChange) props.onChange(!checked)
        },
      }, h('span', {
        style: { ...styles.knob, transform: checked ? 'translateX(16px)' : 'translateX(0)' },
        'aria-hidden': 'true',
      }))
    }

    /** Shared open state for the sidebar action and the dialog. */
    function createLauncher() {
      const listeners = new Set()
      return {
        open: false,
        set(next) {
          if (this.open === next) return
          this.open = next
          for (const listener of [...listeners]) listener()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
      }
    }

    function useLauncherOpen(launcher) {
      const [open, setOpen] = React.useState(launcher.open)
      React.useEffect(() => launcher.subscribe(() => {
        setOpen(launcher.open)
      }), [launcher])
      return open
    }

    /** The sidebar-foot action. */
    function makeChip(launcher) {
      return function GitApprovalChip(props) {
        const t = typeof props?.t === 'function' ? props.t : (key) => key
        return h('button', {
          type: 'button',
          className: 'git-approval-footer',
          style: styles.footer,
          title: t('footerActionLabel'),
          'aria-label': t('footerActionLabel'),
          onClick: () => {
            launcher.set(true)
          },
        }, h('span', { 'aria-hidden': 'true', style: styles.footerGlyph }, 'git'))
      }
    }

    /** The policy dialog. */
    function makeDialog(launcher) {
      return function GitApprovalDialog(props) {
        const t = typeof props?.t === 'function' ? props.t : (key) => key
        const open = useLauncherOpen(launcher)
        const panelRef = React.useRef(null)
        const previousFocusRef = React.useRef(null)
        const [policy, setPolicy] = React.useState(null)
        const [error, setError] = React.useState('')
        const [saving, setSaving] = React.useState(false)
        const [notice, setNotice] = React.useState('')

        const load = async () => {
          setError('')
          try {
            setPolicy(await api('GET'))
          } catch (caught) {
            const message = String(caught?.message ?? caught)
            setError(/\b404\b/u.test(message) ? t('restartHint') : t('loadError', { error: message }))
          }
        }

        React.useEffect(() => {
          if (!open || policy !== null) return
          void load()
        }, [open, policy])

        React.useEffect(() => {
          if (!open) return undefined
          previousFocusRef.current = document.activeElement
          const onKeyDown = (event) => {
            if (event.key === 'Escape') {
              launcher.set(false)
              return
            }
            if (event.key !== 'Tab' || panelRef.current === null) return
            const focusable = panelRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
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
          window.addEventListener('keydown', onKeyDown)
          const timer = window.setTimeout(() => {
            if (panelRef.current !== null && typeof panelRef.current.focus === 'function') panelRef.current.focus()
          }, 0)
          return () => {
            window.removeEventListener('keydown', onKeyDown)
            window.clearTimeout(timer)
            const previous = previousFocusRef.current
            if (previous !== null && typeof previous.focus === 'function') {
              try {
                previous.focus()
              } catch {
                // The opener is gone.
              }
            }
          }
        }, [open])

        if (!open) return null

        const save = async (next) => {
          const previous = policy
          setPolicy(next)
          setSaving(true)
          setError('')
          setNotice('')
          try {
            setPolicy(await api('POST', next))
            setNotice(t('saved'))
          } catch (caught) {
            setPolicy(previous)
            setError(t('saveError', { error: String(caught?.message ?? caught) }))
          } finally {
            setSaving(false)
          }
        }

        const setMode = (action, mode) => {
          if (policy === null) return
          void save({
            enabled: true,
            actions: { ...policy.actions, [action]: mode },
            requireCommitMessage: policy.requireCommitMessage,
          })
        }

        const setAll = (mode, enabled = true) => {
          if (policy === null) return
          const actions = {}
          for (const action of ACTIONS) actions[action] = mode
          void save({ enabled, actions, requireCommitMessage: policy.requireCommitMessage })
        }

        const toggleGodmode = () => {
          if (policy === null) return
          void save({
            enabled: policy.enabled === false,
            actions: policy.actions,
            requireCommitMessage: policy.requireCommitMessage,
          })
        }

        const toggleMessage = () => {
          if (policy === null) return
          void save({
            enabled: true,
            actions: policy.actions,
            requireCommitMessage: policy.requireCommitMessage !== true,
          })
        }

        const restore = async () => {
          setSaving(true)
          setError('')
          setNotice('')
          try {
            setPolicy(await api('POST', { restore: true }))
            setNotice(t('saved'))
          } catch (caught) {
            setError(t('saveError', { error: String(caught?.message ?? caught) }))
          } finally {
            setSaving(false)
          }
        }

        const protectionsOff = policy !== null && policy.enabled === false
        const body = policy === null
          ? h('p', { style: styles.status, role: 'status' }, t('loading'))
          : h(React.Fragment, null,
            protectionsOff ? h('p', { style: styles.protectionsOff, role: 'status' }, t('protectionsOff')) : null,
            h('div', { style: styles.bulkRow },
              h('button', {
                type: 'button', style: styles.button, disabled: saving,
                onClick: () => {
                  setAll('allow')
                },
              }, t('allowAll')),
              h('button', {
                type: 'button', style: styles.button, disabled: saving,
                onClick: () => {
                  setAll('ask')
                },
              }, t('askAll')),
              h('button', {
                type: 'button',
                style: protectionsOff ? styles.godmodeOn : styles.godmode,
                disabled: saving,
                'aria-pressed': protectionsOff,
                title: t('godmodeHint'),
                onClick: () => {
                  toggleGodmode()
                },
              }, protectionsOff ? t('godmodeOn') : t('godmode'))),
            h('div', { style: styles.list },
              ACTION_GROUPS.map((group, groupIndex) => h(React.Fragment, { key: `group-${groupIndex}` },
                groupIndex > 0 ? h('div', { key: 'divider', style: styles.divider }) : null,
                group.map((action) => {
                  const allow = protectionsOff || policy.actions[action] === 'allow'
                  return h('div', { key: action, style: styles.row },
                    h('span', { style: styles.rowLabel }, t(LABELS[action])),
                    h('span', {
                      style: { ...styles.mode, color: allow ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' },
                    }, allow ? t('allow') : t('ask')),
                    h(Switch, {
                      checked: allow,
                      disabled: saving || protectionsOff,
                      label: t('switchLabel', { action: t(LABELS[action]), mode: allow ? t('allow') : t('ask') }),
                      onChange: (next) => {
                        setMode(action, next ? 'allow' : 'ask')
                      },
                    }))
                })))),
            h('div', { style: styles.divider }),
            h('div', { style: styles.toggleRow },
              h('div', { style: styles.toggleText },
                h('span', { style: styles.toggleLabel }, t('commitMessage')),
                h('span', { style: styles.toggleHint }, t('commitMessageHint'))),
              h('span', {
                style: {
                  ...styles.mode,
                  color: policy.requireCommitMessage === true
                    ? 'var(--dsw-alias-brand-primary)'
                    : 'var(--dsw-alias-label-secondary)',
                },
              }, policy.requireCommitMessage === true ? t('on') : t('off')),
              h(Switch, {
                checked: policy.requireCommitMessage === true && !protectionsOff,
                tone: 'brand',
                disabled: saving || protectionsOff,
                label: t('commitMessage'),
                onChange: () => {
                  toggleMessage()
                },
              })))

        return h('div', {
          style: styles.backdrop,
          onMouseDown: (event) => {
            if (event.target === event.currentTarget) launcher.set(false)
          },
        }, h('div', {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('title'),
          tabIndex: -1,
          ref: panelRef,
          style: styles.dialog,
        },
        h('div', { style: styles.head },
          h('h2', { style: styles.title }, t('title')),
          h('button', {
            type: 'button', style: styles.close, 'aria-label': t('close'),
            onClick: () => {
              launcher.set(false)
            },
          }, '✕')),
        h('div', { style: styles.body },
          h('p', { style: styles.lead }, t('lead')),
          h('p', { style: styles.lead }, t('allowAllHint')),
          body,
          error === '' ? null : h('p', { style: styles.error, role: 'alert' }, error)),
        h('div', { style: styles.foot },
          h('button', {
            type: 'button', style: styles.quiet, disabled: saving || policy === null,
            onClick: () => {
              void restore()
            },
          }, t('restore')),
          h('span', { style: styles.status, role: 'status' }, saving ? t('saving') : notice))))
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'git-approval: dictionaries')
        const t = ctx.locale.bind(NS)
        const launcher = createLauncher()
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'git-approval-launcher',
          order: 42,
          locale: NS,
        }, makeChip(launcher)))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'git-approval-launcher',
          order: 31,
          locale: NS,
        }, makeDialog(launcher)))
      },
    }
  },
})
