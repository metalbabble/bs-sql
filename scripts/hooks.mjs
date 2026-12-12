// Points git at the versioned hooks in .githooks/. Used by install-hooks.mjs (npm "prepare").
// Skipped outside a git checkout (e.g. an installed tarball) and in CI, where the pipeline runs the same checks.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

export function installHooks(root = process.cwd(), env = process.env, exec = execFileSync) {
  if (env.CI) return 'skipped (CI)'
  if (!existsSync(path.join(root, '.git'))) return 'skipped (not a git checkout)'
  exec('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'ignore' })
  return 'installed: core.hooksPath -> .githooks'
}
