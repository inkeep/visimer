type MemberCase = {
  source: string
  display: string
  kind: 'method' | 'attribute'
  classifier: '*' | '$' | null
  input: string
}

export const memberCases: MemberCase[] = []
for (const visibility of ['+', '-', '#', '~', '']) {
  for (const classifier of [null, '*', '$'] as const) {
    const marker = classifier ?? ''
    for (const [call, returns, drawnCall, drawnReturn] of [
      ['dive(int depth)', 'bool', 'dive(int depth)', 'bool'],
      ['take(List~int~ xs)', 'List~int~', 'take(List<int> xs)', 'List<int>'],
      ['read()', '', 'read()', ''],
    ]) {
      const source = visibility + call + (returns ? ' ' + returns : '') + marker
      const display = visibility + drawnCall + (returns ? ' : ' + drawnReturn : '')
      for (const input of new Set([source, display + marker])) {
        memberCases.push({ source, display, input, classifier, kind: 'method' })
      }
    }
    const source = visibility + 'List~int~ items' + marker
    const display = visibility + 'List<int> items'
    memberCases.push({ source, display, input: source, classifier, kind: 'attribute' })
  }
}

memberCases.push(
  { input: '+take(List~int~ xs)$ bool', source: '+take(List~int~ xs)$ bool', display: '+take(List<int> xs) : bool', classifier: '$', kind: 'method' },
  { input: '#scan()* List~int~', source: '#scan()* List~int~', display: '#scan() : List<int>', classifier: '*', kind: 'method' },
  { input: '-read(List~int~ a, int n) : List~int~', source: '-read(List~int~ a, int n) List~int~', display: '-read(List<int> a, int n) : List<int>', classifier: null, kind: 'method' },
  { input: '+get() List~List~int~~', source: '+get() List~List~int~~', display: '+get() : List<List<int>>', classifier: null, kind: 'method' },
  { input: '+get~T~(T key) T', source: '+get~T~(T key) T', display: '+get<T>(T key) : T', classifier: null, kind: 'method' },
  { input: '+map(Map~K,V~ pairs) int', source: '+map(Map~K,V~ pairs) int', display: '+map(Map<K,V> pairs) : int', classifier: null, kind: 'method' },
  { input: '+get(int[] xs) : int[]', source: '+get(int[] xs) int[]', display: '+get(int[] xs) : int[]', classifier: null, kind: 'method' },
  { input: '+say(<b>hi</b>) bool', source: '+say(#lt;b#gt;hi#lt;/b#gt;) bool', display: '+say(<b>hi</b>) : bool', classifier: null, kind: 'method' },
  { input: '+say(#quot;) bool', source: '+say(#35;quot#59;) bool', display: '+say(#quot;) : bool', classifier: null, kind: 'method' },
)
