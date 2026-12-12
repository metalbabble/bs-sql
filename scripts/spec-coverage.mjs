// Spec ↔ test traceability check (Constitution Principle VI).
//
// Every functional requirement (**FR-xxx**) in specs/<id>-<name>/spec.md must be referenced by at least one
// test title tagged `[<id>/FR-xxx]`, e.g. `it('splits on GO [001/FR-012]', ...)`.
//
// - Specs whose **Status** is Draft are reported but not enforced, unless their tasks.md is fully checked off
//   (implementation finished but the spec was never marked Implemented).
// - A requirement line containing `[manual]` is verified by hand (e.g. platform packaging) and is exempt.
// - Tags that point at a spec or requirement that does not exist fail the check, so stale tests get noticed.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'

const SPEC_DIR_RE = /^(\d{3}|\d{8}-\d{6})-/
const REQ_RE = /^\s*[-*]\s+\*\*(FR-\d+)\*\*/
const STATUS_RE = /^\*\*Status\*\*:\s*(.+)$/m
const TAG_RE = /\[(\d{3}|\d{8}-\d{6})\/(FR-\d+)\]/g

/** @typedef {{ id: string, dir: string, status: string, draft: boolean, requirements: string[], manual: string[], tasksDone: boolean }} Spec */

/**
 * Parse one spec folder.
 * @param {string} dir absolute path of specs/<id>-<name>
 * @returns {Spec | null}
 */
export function readSpec(dir) {
  const m = SPEC_DIR_RE.exec(path.basename(dir))
  const file = path.join(dir, 'spec.md')
  if (!m || !existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
  const status = (STATUS_RE.exec(text)?.[1] ?? 'Draft').trim()
  /** @type {string[]} */
  const requirements = []
  /** @type {string[]} */
  const manual = []
  for (const line of text.split(/\r?\n/)) {
    const r = REQ_RE.exec(line)
    if (r) (line.includes('[manual]') ? manual : requirements).push(r[1])
  }
  const tasksFile = path.join(dir, 'tasks.md')
  let tasksDone = false
  if (existsSync(tasksFile)) {
    const tasks = readFileSync(tasksFile, 'utf8')
    tasksDone = /^\s*- \[[xX]\]/m.test(tasks) && !/^\s*- \[ \]/m.test(tasks)
  }
  return { id: m[1], dir, status, draft: /^draft\b/i.test(status), requirements, manual, tasksDone }
}

/**
 * List test files under a directory, recursively.
 * @param {string} dir
 * @returns {string[]}
 */
export function listTests(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) out.push(...listTests(p))
    else if (/\.test\.(ts|tsx|mjs|js)$/.test(name)) out.push(p)
  }
  return out
}

/**
 * Collect `[id/FR-xxx]` tags from test sources.
 * @param {string[]} files
 * @returns {Map<string, string[]>} "id/FR-xxx" → files that reference it
 */
export function collectTags(files) {
  const tags = new Map()
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(TAG_RE)) {
      const key = `${m[1]}/${m[2]}`
      const list = tags.get(key) ?? []
      if (!list.includes(f)) list.push(f)
      tags.set(key, list)
    }
  }
  return tags
}

/**
 * Compare specs with test tags.
 * @param {Spec[]} specs
 * @param {Map<string, string[]>} tags
 */
export function evaluate(specs, tags) {
  const errors = []
  const warnings = []
  const rows = []
  const known = new Set()
  for (const s of specs) {
    for (const r of [...s.requirements, ...s.manual]) known.add(`${s.id}/${r}`)
    const missing = s.requirements.filter((r) => !tags.has(`${s.id}/${r}`))
    const name = path.basename(s.dir)
    rows.push({ name, status: s.status.split(':')[0].trim(), total: s.requirements.length, covered: s.requirements.length - missing.length, manual: s.manual.length })
    if (!s.draft) {
      for (const r of missing) errors.push(`${name}: ${r} has no test tagged [${s.id}/${r}]`)
    } else if (s.tasksDone) {
      errors.push(`${name}: every task in tasks.md is done but the spec is still "${s.status}"; set **Status** to Implemented`)
    } else if (missing.length) {
      warnings.push(`${name} (Draft): ${missing.length} requirement(s) not yet tested: ${missing.join(', ')}`)
    }
  }
  for (const [tag, files] of tags) {
    if (!known.has(tag)) errors.push(`unknown requirement tag [${tag}] in ${files.map((f) => path.relative(process.cwd(), f)).join(', ')}`)
  }
  return { errors, warnings, rows }
}

/**
 * Run the check for a repository root. Returns the process exit code.
 * @param {string} root
 * @param {(line: string) => void} log
 */
export function run(root, log = console.log) {
  const specsDir = path.join(root, 'specs')
  const specs = existsSync(specsDir)
    ? readdirSync(specsDir)
        .sort()
        .map((d) => readSpec(path.join(specsDir, d)))
        .filter((s) => s !== null)
    : []
  const { errors, warnings, rows } = evaluate(specs, collectTags(listTests(path.join(root, 'tests'))))
  log('Spec requirement coverage')
  for (const r of rows) log(`  ${r.name.padEnd(32)} ${String(r.covered).padStart(3)}/${String(r.total).padEnd(3)} tested  ${r.manual ? `${r.manual} manual  ` : ''}(${r.status})`)
  for (const w of warnings) log(`  warning: ${w}`)
  for (const e of errors) log(`  error: ${e}`)
  log(errors.length ? `✗ ${errors.length} problem(s)` : '✓ every enforced requirement has a test')
  return errors.length ? 1 : 0
}
