---
'@visimer/dom': patch
---

Keep a click, a toolbar choice or a drag that is under way when someone else's change arrives. In 2.0.0 any `editor.setCode(code, 'external')` cancelled them without a notice, so a connection dragged while a collaborator typed was not written. A drag released right after a redraw now lands on what was under the pointer, even if the change moved the diagram, and its line follows the redraw. An open toolbar menu stays open and focused too. A drag whose item the change removes is cancelled with a notice. A drag released before the redraw is refused with a notice on Pele and, for a sequence message, when the change removed another message.
