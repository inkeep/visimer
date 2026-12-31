let nextErrorId = 0

export function requestJsonProperty(
  host: HTMLElement,
  subscribe: (cancel: () => void) => () => void,
  validate: (key: string) => string | null,
  commit: (key: string) => void,
  closed: () => void,
  dialogLabel: 'Add JSON property' | 'Add YAML property' = 'Add JSON property',
): () => void {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', dialogLabel)
  dialog.style.cssText = 'border:1px solid var(--mw-chrome-border,#333);background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border-radius:8px;padding:20px;max-width:min(90vw,400px);font:inherit;box-shadow:0 8px 32px #0003'
  const form = document.createElement('form')
  const label = document.createElement('label')
  label.textContent = 'Property name'
  const input = document.createElement('input')
  input.type = 'text'
  input.required = true
  input.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:8px 0;background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border:1px solid var(--mw-chrome-dim,#a1a1a1)'
  label.append(input)
  const error = document.createElement('div')
  error.id = `mw-json-property-error-${++nextErrorId}`
  error.setAttribute('role', 'alert')
  error.style.cssText = 'color:var(--mw-chrome-fg,#ededed);margin:8px 0'
  input.setAttribute('aria-describedby', error.id)
  input.addEventListener('input', () => { error.textContent = ''; input.removeAttribute('aria-invalid') })
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.textContent = 'Add property'
  const cancelButton = document.createElement('button')
  cancelButton.type = 'button'
  cancelButton.textContent = 'Cancel'
  for (const button of [submit, cancelButton]) {
    button.style.cssText = 'background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border:1px solid var(--mw-chrome-border,#333);border-radius:4px;padding:5px 8px;cursor:pointer'
  }
  cancelButton.style.marginLeft = '8px'
  form.append(label, error, submit, cancelButton)
  dialog.append(form)
  dialog.addEventListener('keydown', event => event.stopPropagation())
  host.append(dialog)
  let done = false
  const unsubscribe = subscribe(() => finish())
  function finish() {
    if (done) return
    done = true
    unsubscribe()
    dialog.close()
    dialog.remove()
    closed()
  }
  cancelButton.addEventListener('click', finish)
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish() })
  form.addEventListener('submit', event => {
    event.preventDefault()
    const key = input.value
    const problem = validate(key)
    if (problem) {
      error.textContent = problem
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      return
    }
    finish()
    commit(key)
  })
  dialog.showModal()
  input.focus()
  return finish
}
