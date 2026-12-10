import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { findCssProblems } from './css-rules.ts'

const root = path.join(import.meta.dirname, '..')
const files = globSync('apps/web/src/**/*.{css,tsx}', {
  cwd: root,
  exclude: (name) => name === 'node_modules',
}).filter((file) => !/\.test\.tsx?$/.test(file))

const problems = files.flatMap((file) =>
  findCssProblems(file.replaceAll('\\', '/'), readFileSync(path.join(root, file), 'utf8')),
)

if (problems.length > 0) {
  console.error(`CSS check failed:\n${problems.map((line) => `  ${line}`).join('\n')}`)
  process.exit(1)
}
console.log(`CSS check passed (${String(files.length)} files)`)
