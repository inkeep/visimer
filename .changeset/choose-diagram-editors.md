---
'@visimer/core': minor
'@visimer/dom': minor
'@visimer/react': minor
'@visimer/tiptap': minor
---

The default `@visimer/dom` canvas now loads editing code on demand, even with an existing `new MermaidWysiwygEditor()`. Tiptap and the new `@visimer/react/canvas` entry do too. If your bundler splits JavaScript, deploy the generated chunks and keep them available to open tabs. A failed import leaves the drawing visible but not editable.

Use `@visimer/dom/all` instead of `@visimer/dom` to keep every editor up front, or `@visimer/dom/slim` to ship only selected editors. The original `@visimer/react` components remain eager and now export the canvas class from `@visimer/dom/all`. Import that class from the component's entry for `instanceof` checks. The headless constructor stays synchronous. To defer the headless engine as well, use `createEditor` from `@visimer/dom` and check `await editor.prepare()` before programmatic edits.
