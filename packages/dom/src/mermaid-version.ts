export function renderedMermaidMajor(svg: Element): number | null {
  const version = svg.getAttribute('data-mermaid-version')
  if (!version) return null
  const major = Number.parseInt(version, 10)
  return Number.isNaN(major) ? null : major
}
