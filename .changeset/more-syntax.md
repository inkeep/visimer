---
"@visimer/core": minor
"@visimer/dom": patch
---

Read more of Mermaid's syntax, so the parts of a diagram that use it can be selected and edited:

- **Flowcharts:** links with their own ID (`A e1@--> B`), `@{ … }` labels, ellipses and multi-line directives.
- **Sequence diagrams:** two-way arrows (`<<->>`), half arrows and central connections (`->>()`). These used to show up as participants named `A<<` or `()B`.
- **Class diagrams:** two-way relations (`<-->`) and names in backticks.
- **ER diagrams:** quoted and non-English entity names, relationships written in words, classes on an entity and bodies on one line.
- **Others:** one-line state notes and labels on architecture links.

Renaming an ER entity that a style or class line also names adds an alias, so the other lines keep working.
