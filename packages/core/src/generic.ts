export function genericSource(text: string) {
  return text.replace(/(?<=[\p{L}\p{N}_])<[\p{L}\p{N}_., [\]<>]+>(?=$|[\s,.[\]])/gu, type => type.replace(/[<>]/g, '~'))
}

const tildes = (text: string) => text.split('~').length - 1

export function genericDisplay(text: string, encoded = false) {
  const [open, close] = encoded ? ['#lt;', '#gt;'] : ['<', '>']
  const sets: string[] = []
  for (const part of text.split(',')) {
    const last = sets.at(-1)
    if (last !== undefined && tildes(last) % 2 && tildes(part) % 2) sets[sets.length - 1] = last + ',' + part
    else sets.push(part)
  }
  return sets.map(set => {
    const parts = set.split('~')
    const count = parts.length - 1
    const skipped = count % 2 && set.startsWith('~') ? 1 : 0
    const pairs = Math.floor((count - skipped) / 2)
    return parts.map((part, index) => {
      if (!index) return part
      const at = index - 1 - skipped
      return (at >= 0 && at < pairs ? open : at >= count - skipped - pairs ? close : '~') + part
    }).join('')
  }).join(',')
}
