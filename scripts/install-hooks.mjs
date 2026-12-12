#!/usr/bin/env node
// npm "prepare" entry: enable the repo's git hooks. Never fails `npm install`.
import { installHooks } from './hooks.mjs'

try {
  console.log(`git hooks: ${installHooks()}`)
} catch (e) {
  console.warn(`git hooks not installed: ${e instanceof Error ? e.message : e}`)
}
