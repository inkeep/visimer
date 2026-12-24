# Contributing to Visimer

Thanks for helping make Visimer better! The best way to contribute is a [detailed issue](https://github.com/inkeep/visimer/issues/new/choose): tell us what you ran into or what you would like Visimer to do, and we will take it from there.

- **Found a bug or have an idea?** [Open an issue](https://github.com/inkeep/visimer/issues/new/choose), and see [Write an issue we can build from](#write-an-issue-we-can-build-from) for what helps.
- **Wrote some code already?** Thank you for the time you put in. Please describe the problem and your approach in an issue instead of a pull request; see [Pull requests](#pull-requests) for why.

## Why issues come first

Reviewing an outside pull request takes us longer than building the same change from a clear issue. We have to read code written without our context, check it for security problems, and usually rework it to fit the codebase. A good issue skips that: it costs you less time, and we build, test and review the change in our normal process.

## Write an issue we can build from

Use the bug report or feature request form. The issues we can act on fastest:

- **Start with the problem, not the solution.** Say what you were doing, what happened, and why it matters to you.
- **For a bug,** paste the smallest Mermaid source that shows it, as text, even if it never renders; leave it out only when no diagram is involved, such as an install failure. Tell us what you did on the canvas or in the code pane, what you expected and what you saw instead. Add your Visimer package versions (or the install command, if the install failed), your Mermaid version if you use one, your browser, how you use Visimer (React, vanilla JS, Tiptap, CodeMirror or Monaco), and the full error text, pasted as text.
- **Keep private content out.** Issues are public, and console output can include whole diagram sources. Remove customer names, internal diagrams and anything else private before you paste.
- **For a feature,** describe the diagram you are working with and what you are trying to get done, how you handle it today, and what you would see if it worked.
- **One problem per issue.** Separate problems are easier to track and fix.
- **Anything else that helps is welcome,** such as code you suspect or your own ideas. None of it is required.

We read every issue, and a clear one gives your request the best chance. Filing an issue does not commit us to building the change. When a fix ships, we close your issue.

## How credit works

Issue authors are credited on the issue itself, which stays linked to the problem they found. Earlier code contributions keep their existing attribution.

## Development setup

Visimer is a pnpm workspace: the published packages live in `packages/`, and the playgrounds and website in `apps/`. The repository pins Node.js 24.24.0 in `.node-version` and pnpm 12.30.1 in `package.json`. Install and switch to that Node.js release with your version manager (for example `fnm install && fnm use` from the repository root), then run `corepack enable pnpm` so the commands below use the pinned pnpm.

Run these from the repository root:

```bash
pnpm install --frozen-lockfile
pnpm dev          # playground at http://localhost:5173
pnpm test         # package and site test suites
pnpm typecheck    # packages, apps and the browser suite
pnpm build        # build the packages
```

`pnpm dev:js` starts the vanilla JS playground and `pnpm dev:site` the website. The browser smoke suite renders every diagram type with real Mermaid in Chromium:

```bash
pnpm exec playwright install --with-deps chromium
pnpm smoke
```

[TESTING.md](./TESTING.md) maps what each suite covers, what none of them can catch yet, and how to run the smoke suite against another Mermaid version.

## Pull requests

We build every change ourselves, from issues, so this repository does not accept pull requests. If you have spotted something, the most helpful thing you can do is [open an issue](https://github.com/inkeep/visimer/issues/new/choose) describing it.

## License

Visimer is released under the [MIT License](./LICENSE).
