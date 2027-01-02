let nextId = 0

export function requestSankeyFlow(host: HTMLElement, source: string, targets: string[], subscribe: (cancel: () => void) => () => void, validate: (target: string, value: number) => string | null, commit: (target: string, value: number) => void, closed: () => void) {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', `Add flow from ${source}`)
  dialog.style.cssText = 'border:1px solid var(--mw-chrome-border,#333);background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border-radius:8px;padding:20px;max-width:min(90vw,400px);font:inherit'
  const form = document.createElement('form')
  const heading = document.createElement('div')
  heading.textContent = `Add flow from ${source}`
  const targetLabel = document.createElement('label')
  targetLabel.textContent = 'Target node'
  const target = document.createElement('input')
  target.required = true
  const list = document.createElement('datalist')
  list.id = `mw-sankey-targets-${++nextId}`
  target.setAttribute('list', list.id)
  for (const name of targets) { const option = document.createElement('option'); option.value = name; list.append(option) }
  targetLabel.append(target, list)
  const valueLabel = document.createElement('label')
  valueLabel.textContent = 'Flow value'
  const value = document.createElement('input')
  value.type = 'number'; value.required = true; value.min = '0'; value.step = 'any'; value.value = '1'
  valueLabel.append(value)
  for (const input of [target, value]) input.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:8px 0;background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border:1px solid var(--mw-chrome-dim,#a1a1a1)'
  const error = document.createElement('div')
  error.id = `mw-sankey-error-${nextId}`; error.setAttribute('role', 'alert')
  target.setAttribute('aria-describedby', error.id); value.setAttribute('aria-describedby', error.id)
  for (const input of [target, value]) input.addEventListener('input', () => { error.textContent = ''; target.removeAttribute('aria-invalid'); value.removeAttribute('aria-invalid') })
  const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = 'Add flow'
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel'
  for (const button of [submit, cancel]) button.style.cssText = 'background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border:1px solid var(--mw-chrome-border,#333);border-radius:4px;padding:5px 8px;cursor:pointer'
  cancel.style.marginLeft = '8px'
  form.append(heading, targetLabel, valueLabel, error, submit, cancel); dialog.append(form)
  dialog.addEventListener('keydown', event => event.stopPropagation()); host.append(dialog)
  let done = false
  const unsubscribe = subscribe(() => finish())
  function finish() { if (done) return; done = true; unsubscribe(); dialog.close(); dialog.remove(); closed() }
  cancel.addEventListener('click', finish)
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish() })
  form.addEventListener('submit', event => {
    event.preventDefault()
    const name = target.value, amount = Number(value.value)
    const problem = validate(name, amount)
    if (problem) {
      error.textContent = problem
      const invalid = !Number.isFinite(amount) || amount <= 0 ? value : target
      invalid.setAttribute('aria-invalid', 'true'); invalid.focus(); return
    }
    finish(); commit(name, amount)
  })
  dialog.showModal(); target.focus()
  return finish
}
