export type Setup = '11.13.0' | '11.17.2' | '12.4.1' | '13.0.0' | 'pele'

interface KnownTexts {
  everywhere?: string[]
  also?: Partial<Record<Setup, string[]>>
}

const legacyShares = (texts: string[]) => ({ '11.13.0': texts, '11.17.2': texts, '12.4.1': texts })
const mermaid = (texts: string[]) => ({ ...legacyShares(texts), '13.0.0': texts })

export const notEditable: Record<string, KnownTexts> = {
  flow2: { also: { '11.13.0': ['self'] } },
  flowTitle: { everywhere: ['Flow title'] },
  sequence: { everywhere: ['Boxed', 'Seq title', '[Every day]', '[bad]', '[first]', '[good]', '[maybe]', '[second]', 'alt', 'loop', 'opt', 'par'] },
  class: { everywhere: ['1', 'Space', 'a note', 'free note', 'many', '«abstract»'] },
  classNotes: { everywhere: ['0..*', '1', 'Loose', 'Remember', 'Shapes', '«interface»'] },
  pie: { everywhere: ['Pets'], also: { ...legacyShares(['40%', '60%']), pele: ['40%', '60%'] } },
  gantt: { everywhere: ['2026-01-04', '2026-01-11', '2026-01-18', '2026-01-25', '2026-02-01', '2026-02-08', '2026-02-15', '2026-02-22', '2026-03-01', 'First', 'Plan', 'Second'] },
  journey: { everywhere: ['Cat', 'Me'], also: { pele: ['1', '2', '3', '4', '5'] } },
  quadrant: { everywhere: ['Bad', 'Good', 'High', 'Low', 'Q four', 'Q one', 'Q three', 'Q two', 'Reach'] },
  timeline: { also: { pele: ['Early', 'Later'] } },
  radar: { everywhere: ['Grades'] },
  packet: { everywhere: ['Head'], also: { pele: ['0', '15', '16', '31', '32', '47', '48', '63'] } },
  xychart: { everywhere: ['0', '10', '2', '4', '6', '8', 'Months', 'Rev', 'feb', 'jan'], also: mermaid(['1', '3', '5', '7', '9']) },
  git: { everywhere: ['automatic commit name', 'cherry-pick:three'], also: mermaid(['v1', 'v2']) },
  gitAuto: { everywhere: ['automatic commit name', 'automatic commit name', 'main'], also: { pele: ['t'] } },
  c4: { everywhere: ['Sys'] },
  block: { everywhere: ['Beta', 'goes'] },
}

export function knownClosed(kind: string, setup: string) {
  const { everywhere = [], also = {} } = notEditable[kind] ?? {}
  return [...everywhere, ...Object.entries(also).filter(([name]) => name === setup).flatMap(([, texts]) => texts)].sort()
}
