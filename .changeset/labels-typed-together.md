---
'@visimer/dom': patch
---

Keep the order of words when text comes into a label without a key press, from an emoji picker or dictation, after a space: typing now goes on behind that text. A word that an input method is still composing is no longer written while someone else changes the diagram, and other text waits for its usual pause in typing there, as labels drawn with HTML already did. A connection that is drawn but refused says so in its own words.
