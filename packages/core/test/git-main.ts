export const history = 'gitGraph\n commit id: "Root"\n branch develop\n commit id: "Work"\n checkout main\n commit id: "Patch"\n merge develop id: "Join"\n commit id: "Final"\n switch develop\n merge main id: "Bridge"\n checkout "main"\n commit id: "Last"'

export const gitNames = [
  'Release', 'two words', "it's Bob's 3rd test, ok?", '42 items (approx.) - 5%', '🚀 日本語のラベル',
  'e.g. A/B, see note: done.', 'North "east"', 'issue #2', 'Reports & charts', 'x"y]z{w}', 'a'.repeat(120),
]

export const gitConfig = [
  '',
  '---\nconfig:\n  gitGraph:\n    mainBranchName: main\n---\n',
  '%%{init: {"gitGraph": {"mainBranchName": "main"}}}%%\n',
]
