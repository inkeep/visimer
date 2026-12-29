---
'@visimer/core': patch
'@visimer/dom': patch
---

Read flowcharts that have several statements on one line, such as `C --> D; E --> F`, before changing them. A new or duplicated shape could take a name used on such a line and relabel that shape. Coloring a connection could color another one, and adding, connecting or deleting could move a numbered `linkStyle` to another connection. Below such a line, coloring a connection is now refused with a notice, and so are adding, connecting and deleting in a chart with numbered styles, where **Add connected shape** is missing. An edit that would drop another statement on the same line is refused too. All of them work again once each statement has its own line. Titles and descriptions for screen readers (`accTitle: Research --> Draft`) are no longer read as connections.
