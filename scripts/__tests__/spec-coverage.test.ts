import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { collectTags, evaluate, listTests, readSpec, run } from '../spec-coverage.mjs'

let root = ''
const write = (rel: string, text: string): void => {
  const p = path.join(root, rel)
  mkdirSync(path.dirname(p), { recursive: true })
  writeFileSync(p, text)
}
const spec = (status: string | null, reqs: string[]): string =>
  ['# Feature', '', status === null ? '' : `**Status**: ${status}`, '', '## Requirements', ...reqs.map((r) => `- **${r}**: System MUST do ${r}`)].join('\n')

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'bs-sql-spec-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('readSpec', () => {
  it('reads id, status and requirements, separating [manual] ones', () => {
    write('specs/002-export/spec.md', spec('Implemented', ['FR-001', 'FR-002']) + '\n- **FR-003**: Runs on Windows [manual]\n  * **FR-004**: nested bullet')
    expect(readSpec(path.join(root, 'specs/002-export'))).toMatchObject({
      id: '002',
      status: 'Implemented',
      draft: false,
      requirements: ['FR-001', 'FR-002', 'FR-004'],
      manual: ['FR-003'],
      tasksDone: false
    })
  })

  it('treats a missing status as Draft and supports timestamp ids', () => {
    write('specs/20260101-120000-thing/spec.md', spec(null, ['FR-001']))
    expect(readSpec(path.join(root, 'specs/20260101-120000-thing'))).toMatchObject({ id: '20260101-120000', status: 'Draft', draft: true })
  })

  it('detects a fully checked-off tasks.md', () => {
    write('specs/003-a/spec.md', spec('Draft', []))
    write('specs/003-a/tasks.md', '- [x] T001 done\n- [X] T002 done')
    expect(readSpec(path.join(root, 'specs/003-a'))!.tasksDone).toBe(true)
    write('specs/003-a/tasks.md', '- [x] T001 done\n- [ ] T002 open')
    expect(readSpec(path.join(root, 'specs/003-a'))!.tasksDone).toBe(false)
    write('specs/003-a/tasks.md', 'no tasks yet')
    expect(readSpec(path.join(root, 'specs/003-a'))!.tasksDone).toBe(false)
  })

  it('ignores folders that are not specs', () => {
    write('specs/notes/spec.md', spec('Draft', []))
    mkdirSync(path.join(root, 'specs/004-empty'), { recursive: true })
    expect(readSpec(path.join(root, 'specs/notes'))).toBeNull()
    expect(readSpec(path.join(root, 'specs/004-empty'))).toBeNull()
  })
})

describe('listTests and collectTags', () => {
  it('finds test files recursively and collects [id/FR-xxx] tags once per file', () => {
    write('tests/a.test.ts', "it('x [001/FR-001] [001/FR-002]')\nit('again [001/FR-001]')")
    write('tests/deep/b.test.tsx', "it('y [20260101-120000/FR-009]')")
    write('tests/c.mjs', "it('not a test file [001/FR-003]')")
    const files = listTests(path.join(root, 'tests'))
    expect(files.map((f) => path.relative(root, f)).sort()).toEqual([path.join('tests', 'a.test.ts'), path.join('tests', 'deep', 'b.test.tsx')].sort())
    const tags = collectTags(files)
    expect([...tags.keys()].sort()).toEqual(['001/FR-001', '001/FR-002', '20260101-120000/FR-009'])
    expect(tags.get('001/FR-001')).toHaveLength(1)
    expect(listTests(path.join(root, 'missing'))).toEqual([])
  })
})

describe('evaluate', () => {
  const s = (over: Partial<NonNullable<ReturnType<typeof readSpec>>>) => ({
    id: '001',
    dir: '/x/specs/001-base',
    status: 'Implemented',
    draft: false,
    requirements: ['FR-001', 'FR-002'],
    manual: ['FR-003'],
    tasksDone: false,
    ...over
  })

  it('fails enforced specs with untested requirements', () => {
    const r = evaluate([s({})], new Map([['001/FR-001', ['t']]]))
    expect(r.errors).toEqual(['001-base: FR-002 has no test tagged [001/FR-002]'])
    expect(r.rows).toEqual([{ name: '001-base', status: 'Implemented', total: 2, covered: 1, manual: 1 }])
  })

  it('warns for Draft specs, and fails a Draft spec whose tasks are all done', () => {
    expect(evaluate([s({ draft: true, status: 'Draft' })], new Map()).warnings).toEqual(['001-base (Draft): 2 requirement(s) not yet tested: FR-001, FR-002'])
    expect(evaluate([s({ draft: true, status: 'Draft', requirements: [] })], new Map()).warnings).toEqual([])
    expect(evaluate([s({ draft: true, status: 'Draft', tasksDone: true })], new Map()).errors).toEqual([
      '001-base: every task in tasks.md is done but the spec is still "Draft"; set **Status** to Implemented'
    ])
  })

  it('flags tags for unknown specs or requirements, but accepts manual ones', () => {
    const tags = new Map([
      ['001/FR-001', ['a']],
      ['001/FR-002', ['a']],
      ['001/FR-003', ['a']],
      ['009/FR-001', [path.join(process.cwd(), 'tests', 'x.test.ts')]]
    ])
    expect(evaluate([s({})], tags).errors).toEqual([`unknown requirement tag [009/FR-001] in ${path.join('tests', 'x.test.ts')}`])
  })
})

describe('run', () => {
  it('passes when every enforced requirement is tested', () => {
    write('specs/001-base/spec.md', spec('Implemented (baseline): notes', ['FR-001']) + '\n- **FR-002**: by hand [manual]')
    write('specs/002-new/spec.md', spec('Draft', ['FR-001']))
    write('specs/README.md', 'not a spec')
    write('tests/a.test.ts', "it('ok [001/FR-001]')")
    const lines: string[] = []
    expect(run(root, (l) => lines.push(l))).toBe(0)
    expect(lines).toContain('  001-base                           1/1   tested  1 manual  (Implemented (baseline))')
    expect(lines).toContain('  002-new                            0/1   tested  (Draft)')
    expect(lines).toContain('  warning: 002-new (Draft): 1 requirement(s) not yet tested: FR-001')
    expect(lines.at(-1)).toBe('✓ every enforced requirement has a test')
  })

  it('fails and lists problems', () => {
    write('specs/001-base/spec.md', spec('Implemented', ['FR-001']))
    const lines: string[] = []
    expect(run(root, (l) => lines.push(l))).toBe(1)
    expect(lines).toContain('  error: 001-base: FR-001 has no test tagged [001/FR-001]')
    expect(lines.at(-1)).toBe('✗ 1 problem(s)')
  })

  it('handles a repository without specs or tests', () => {
    const log = vi.fn()
    expect(run(root, log)).toBe(0)
    expect(run(path.join(root, 'nope'))).toBe(0)
  })
})

describe('check-spec-coverage CLI', () => {
  it('sets the exit code from the check of the working directory', async () => {
    write('specs/001-base/spec.md', spec('Implemented', ['FR-001']))
    vi.spyOn(process, 'cwd').mockReturnValue(root)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const before = process.exitCode
    vi.resetModules()
    await import('../check-spec-coverage.mjs')
    expect(process.exitCode).toBe(1)
    process.exitCode = before
  })
})
