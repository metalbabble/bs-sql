import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const r = (p: string): string => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  test: {
    // Every source file is measured, whether or not a test imports it, so new files without tests fail the gate.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'scripts/*.mjs'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
      // Constitution Principle VI: 100% coverage, enforced per file. Exceptions need an inline
      // `/* v8 ignore next -- <reason> */` comment that is justified in review.
      thresholds: {
        perFile: true,
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100
      }
    },
    projects: [
      {
        test: {
          name: 'main',
          environment: 'node',
          include: ['tests/main/**/*.test.ts', 'tests/preload/**/*.test.ts', 'scripts/__tests__/*.test.ts'],
          restoreMocks: true
        }
      },
      {
        plugins: [react()],
        resolve: {
          alias: [
            // Monaco needs a real browser (workers, layout); tests use lightweight fakes instead.
            { find: /^monaco-editor\/editor\/editor\.worker\?worker$/, replacement: r('./tests/renderer/fakes/worker.ts') },
            { find: /^monaco-editor$/, replacement: r('./tests/renderer/fakes/monaco-editor.ts') },
            { find: /^@monaco-editor\/react$/, replacement: r('./tests/renderer/fakes/monaco-react.tsx') }
          ]
        },
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['tests/renderer/**/*.test.{ts,tsx}'],
          setupFiles: ['tests/renderer/setup.ts'],
          restoreMocks: true
        }
      }
    ]
  }
})
