import mermaid11 from 'mermaid'
import { version as version11 } from 'mermaid/package.json'
import mermaid12 from 'mermaid12'
import { version as version12 } from 'mermaid12/package.json'
import mermaid13 from 'mermaid13'
import { version as version13 } from 'mermaid13/package.json'

const picker = document.createElement('select')
picker.setAttribute('aria-label', 'Mermaid version')
picker.add(new Option(version11))
picker.add(new Option(version12))
picker.add(new Option(version13))
picker.value = version12

export const mermaidVersion = {
  picker,
  current() {
    if (picker.value === version11) return mermaid11
    if (picker.value === version12) return mermaid12
    return mermaid13
  },
}
