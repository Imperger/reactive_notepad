export function stripCommentsAndStrings(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/`(?:\\[\s\S]|[^`])*`/g, ' ')
    .replace(/"(?:\\[\s\S]|[^"])*"/g, ' ')
    .replace(/'(?:\\[\s\S]|[^'])*'/g, ' ')
}

export function extractDependencies(
  formula: string,
  nameToId: Map<string, string>,
  selfId: string
): Set<string> {
  const deps = new Set<string>()
  if (!formula) return deps
  const cleaned = stripCommentsAndStrings(formula)
  const wordRe = /(?<!\.)\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g
  let m: RegExpExecArray | null
  while ((m = wordRe.exec(cleaned)) !== null) {
    const ident = m[1]
    const depId = nameToId.get(ident)
    if (depId !== undefined) {
      deps.add(depId !== selfId ? depId : selfId)
    }
  }
  return deps
}
