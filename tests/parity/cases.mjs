import { writeFileSync } from 'node:fs'

const cases = {
  'flowchart/quoted-label-over-lines': 'flowchart TB\n  mermaid{"What is\nyour version?"} --> v10["<11"] --"`<**1**1`"--> fine["No bug"]\n',
  'flowchart/chain-after-comment-and-blank': 'flowchart LR\n  A[Start]\n  %% note\n\n  --> B -->\n  C',
  'flowchart/unspaced-labels': 'flowchart LR\n  A --lb1-->B\n  B --3i --> C\n  C ==yes==> D\n  D -.maybe.-> E\n  E .-> F',
  'flowchart/pipe-label-over-lines': 'flowchart LR\n  A -->|Some\n  Split\n  Lines| B',
  'flowchart/unclosed-directive': 'flowchart LR\n  A --> B\n  %%{init: dark\n  B --> C',
  'sequence/names-next-to-arrows': 'sequenceDiagram\n  a-)b: x\n  Big Box->>B: hi\n  a-b-->>c-d: x\n  ax-xb: x\n  A(1)->>B/c: hi\n  participant DB AS External DB\n  API->>DB: q',
  'sequence/fragments': 'sequenceDiagram\n  rect rgb(1,2,3)\n    A->>B: y\n  end\n  loop Every minute\n    B-->>A: z\n  end\n  par a\n    A->>C: z\n  and b\n    C->>A: q\n  end',
  'class/declarations': 'classDiagram\n  class Shape <<interface>>\n  class Animal:::someclass {\n    -int sizeInFeet\n    -canEat()\n  }\n  class Cache~K, V~\n  Repository~T~ <|.. Cache~K, V~\n  class `Car Class`\n  Animal --> `Car Class`',
  'class/scripts-and-accessibility': 'classDiagram\n  accTitle: A title\n  accDescr {\n    more\n  }\n  class 注文 {\n    +数量 int\n  }\n  class Café["Café ☕"] {\n    +crème\n  }\n  注文 --> Café : 配達',
  'er/names-and-words': 'erDiagram\n  "Customer Account" ||--o{ ORD : places\n  ORD ||--|| 発送 : "ships as"\n  CAR 1 to zero or more NAMED-DRIVER : allows\n  PERSON many(0) optionally to 0+ NAMED-DRIVER : is\n  CHILD u--o{ PARENT : has\n  PERSON:::foo o{--|| HOUSE : owns\n  E 1.-1 F : x\n  u ||--|| 2.5 : processes',
  'er/attributes-and-subgraphs': 'erDiagram\n  subgraph title1\n    HOTEL {\n      string `check-in date` PK "ISO 8601"\n      DECIMAL(10,2) price\n      int *id\n      string? middleName\n      List~Item~ items\n    }\n  end',
  'state/lines': 'stateDiagram-v2\n  accTitle: A title\n  Moving --> Still %% a comment\n  Crash:::bad --> [*]\n  Idle:::calm\n  state "Some long name" as S1: The description\n  state Outer\n  {\n  inner\n  }\n  Outer --> Next',
  'state/embedded-diagram': 'stateDiagram-v2\n  [*] --> Checkout\n  state Checkout {\n    [*] --> Cart\n    Cart --> order\n    mermaid order {\n      classDiagram\n        class Order\n    }\n    order --> [*]\n  }\n  Checkout --> [*]',
  'gantt/click-and-accessibility': 'gantt\n  accTitle: Plan\n  dateFormat YYYY-MM-DD\n  section Build\n  Build :a1, 2024-01-01, 3d\n  click a1 href "https://example.com/a?b=c"',
  'sankey/quoted-names': 'sankey\n\n"Salary, after tax",Housing,1200\n"Salary, after tax","Savings\nand pension",550\nHousing,Rent,1000\n',
  'timeline/titles-and-sections': 'timeline\n  title History\n  section Early\n    2000 : first\n  section Later\n    2010 : second',
  'mindmap/shapes': 'mindmap\n  root))Bang root((\n    a)Cloud(\n    b[Square]',
  'kanban/columns-and-comments': 'kanban\n  accTitle: Board\n  To Do\n    a[Card] %% a note\n  done[Done]',
  'quadrant/classes': 'quadrantChart\n  Campaign A: [0.3, 0.6]\n  Campaign B:::class1: [0.8, 0.1] radius: 10\n  classDef class1 color: #109060',
  'requirement/classes': 'requirementDiagram\n  requirement spec:::important { # the spec\n    id: 1\n    text: spec\n  }\n  element design {\n    type: file\n  }\n  design - satisfies -> spec\n  classDef important fill:red',
  'c4/bare-labels': 'C4Context\n  Person(customer, Customer)\n  System(shop, Shop, "Sells things")\n  Rel(customer, shop, Buys)',
  'journey/title': 'journey\n  title My day\n  section Work\n    Tea: 5: Me, Cat',
}

writeFileSync(new URL('./cases.json', import.meta.url), JSON.stringify(Object.entries(cases).map(([id, code]) => ({ id, code })), null, 2) + '\n')
