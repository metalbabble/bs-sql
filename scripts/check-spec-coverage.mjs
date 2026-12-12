#!/usr/bin/env node
// CLI entry for the spec ↔ test traceability check. See spec-coverage.mjs.
import { run } from './spec-coverage.mjs'

process.exitCode = run(process.cwd())
