let nextId = 0

export function requestQuadrantPoint(host: HTMLElement, x: number, y: number, subscribe: (cancel: () => void) => () => void, validate: (x: number, y: number) => string | null, commit: (x: number, y: number) => void, closed: () => void) {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', 'Add point nearby')
  dialog.style.cssText = 'border:1px solid var(--mw-chrome-border,#333);background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border-radius:8px;padding:20px;max-width:min(90vw,400px);font:inherit'
  const form = document.createElement('form')
  const inputs = [x, y].map((initial, index) => {
    const label = document.createElement('label')
    label.textContent = index === 0 ? 'X coordinate (0 to 1)' : 'Y coordinate (0 to 1)'
    const input = document.createElement('input')
    input.type = 'number'; input.required = true; input.min = '0'; input.max = '1'; input.step = 'any'; input.value = String(initial)
    input.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:8px 0;background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border:1px solid var(--mw-chrome-dim,#a1a1a1)'
    label.append(input); form.append(label)
    return input
  })
  const error = document.createElement('div')
  error.id = `mw-quadrant-error-${++nextId}`; error.setAttribute('role', 'alert')
  for (const input of inputs) {
    input.setAttribute('aria-describedby', error.id)
    input.addEventListener('input', () => { error.textContent = ''; for (const field of inputs) field.removeAttribute('aria-invalid') })
  }
  const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = 'Add point'
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel'
  for (const button of [submit, cancel]) button.style.cssText = 'background:var(--mw-chrome-bg,#0a0a0a);color:var(--mw-chrome-fg,#ededed);border:1px solid var(--mw-chrome-border,#333);border-radius:4px;padding:5px 8px;cursor:pointer'
  cancel.style.marginLeft = '8px'
  form.append(error, submit, cancel); dialog.append(form)
  dialog.addEventListener('keydown', event => event.stopPropagation()); host.append(dialog)
  let done = false
  const unsubscribe = subscribe(() => finish())
  function finish() { if (done) return; done = true; unsubscribe(); dialog.close(); dialog.remove(); closed() }
  cancel.addEventListener('click', finish)
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish() })
  form.addEventListener('submit', event => {
    event.preventDefault()
    const a = Number(inputs[0].value), b = Number(inputs[1].value)
    const problem = validate(a, b)
    if (problem) { error.textContent = problem; for (const input of inputs) input.setAttribute('aria-invalid', 'true'); inputs[0].focus(); return }
    finish(); commit(a, b)
  })
  dialog.showModal(); inputs[0].focus(); inputs[0].select()
  return finish
}
