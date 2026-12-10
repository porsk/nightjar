const sidewaysScroll = /(?:^|[;\s])overflow-x\s*:\s*(?:auto|scroll)\b/
const verticalSet = /(?:^|[;\s])overflow-y\s*:/
const shorthandSet = /(?:^|[;\s])overflow\s*:/

function lineOf(text: string, index: number) {
  return text.slice(0, index).split('\n').length
}

function blankComments(text: string) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
}

/** Layout traps that break on iOS: `100vh` anywhere, and sideways scrollers that leave `overflow-y` open. */
export function findCssProblems(file: string, source: string) {
  const problems: string[] = []
  const text = file.endsWith('.css') ? blankComments(source) : source

  for (const match of text.matchAll(/\b100vh\b/g)) {
    problems.push(
      `${file}:${String(lineOf(text, match.index))}: 100vh is taller than the visible page on iOS, use dvh or svh, or avoid a height`,
    )
  }

  if (file.endsWith('.css')) {
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const body = rule[2] ?? ''
      if (!sidewaysScroll.test(body)) continue
      if (verticalSet.test(body) || shorthandSet.test(body)) continue
      const selector = (rule[1] ?? '').trim().split('\n').pop()?.trim() ?? ''
      problems.push(
        `${file}:${String(lineOf(text, rule.index + (rule[1] ?? '').indexOf(selector)))}: "${selector}" scrolls sideways but does not set overflow-y: hidden or clip`,
      )
    }
  }
  return problems
}
