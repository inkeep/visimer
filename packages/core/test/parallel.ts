export const parallel: [string, string, string[]][] = [
  ['flowchart LR', 'edge', ['A -->|first| B', 'A -.->|second| B', 'A ==>|third| B']],
  ['classDiagram', 'rel', ['A --> B : first', 'A --> B : second', 'A --> B : third']],
  ['stateDiagram-v2', 'trans', ['A --> B : first', 'A --> B : second', 'A --> B : third']],
  ['erDiagram', 'erel', ['A ||--o{ B : first', 'A ||--o{ B : second', 'A ||--o{ B : third']],
]

export const deletions = parallel.flatMap(([header, prefix, lines]) => [2, 3].flatMap(count =>
  lines.slice(0, count).map((_, deleted) => {
    const body = lines.slice(0, count)
    const id = (index: number) => prefix + ':A->B#' + index
    const expected = body.map((_, index) => index === deleted ? null : id(index < deleted ? index : index - 1))
    return {
      header, count, deleted, target: id(deleted), expected, ids: body.map((_, index) => id(index)),
      code: [header, ...body].join('\n'),
      after: [header, ...body.filter((_, index) => index !== deleted)].join('\n'),
    }
  }),
))
