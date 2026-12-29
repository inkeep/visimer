---
'@visimer/core': patch
---

Keep flowchart shapes in their group. Connecting a shape outside a group to one inside it no longer pulls the first into the group, and deleting a connection or a shape no longer drops the shapes it connected out of their group. This also holds for groups without a name, with a title over two lines, or that close with `end;`.
