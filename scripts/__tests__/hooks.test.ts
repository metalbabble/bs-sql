import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { installHooks } from '../hooks.mjs'

const dirs: string[] = []
const repo = (withGit: boolean): string => {
  const d = mkdtempSync(path.join(tmpdir(), 'bs-sql-hooks-'))
  dirs.push(d)
  if (withGit) mkdirSync(path.join(d, '.git'))
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('installHooks', () => {
  it('points git at .githooks in a checkout', () => {
    const exec = vi.fn()
    const root = repo(true)
    expect(installHooks(root, {}, exec)).toBe('installed: core.hooksPath -> .githooks')
    expect(exec).toHaveBeenCalledWith('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'ignore' })
  })

  it('skips CI and non-git directories', () => {
    const exec = vi.fn()
    expect(installHooks(repo(true), { CI: 'true' }, exec)).toBe('skipped (CI)')
    expect(installHooks(repo(false), {}, exec)).toBe('skipped (not a git checkout)')
    expect(exec).not.toHaveBeenCalled()
  })

  it('uses the working directory and real environment by default', () => {
    vi.spyOn(process, 'cwd').mockReturnValue(repo(false))
    vi.stubEnv('CI', '')
    expect(installHooks()).toBe('skipped (not a git checkout)')
    vi.unstubAllEnvs()
  })
})

describe('install-hooks CLI', () => {
  const runCli = async (impl: () => string): Promise<void> => {
    vi.resetModules()
    vi.doMock('../hooks.mjs', () => ({ installHooks: impl }))
    await import('../install-hooks.mjs')
    vi.doUnmock('../hooks.mjs')
  }

  it('reports the result', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runCli(() => 'installed: x')
    expect(log).toHaveBeenCalledWith('git hooks: installed: x')
  })

  it('never fails npm install', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await runCli(() => {
      throw new Error('git not found')
    })
    expect(warn).toHaveBeenCalledWith('git hooks not installed: git not found')
    await runCli(() => {
      throw 'odd'
    })
    expect(warn).toHaveBeenLastCalledWith('git hooks not installed: odd')
  })
})
