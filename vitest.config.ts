import { defineConfig } from 'vitest/config'

/**
 * Configuration for unit tests (vitest).
 *
 * Only cases under tests/ run, in a node environment — what is tested here is pure logic, needs no DOM, so jsdom is not pulled in.
 * Tests import describe / it / expect explicitly (globals: false), so tsconfig does not need a separate set of global types.
 * Assertions state only "what goes in, what comes out": time and randomness stay out of cases; such cases either pass today and fail tomorrow, or verify nothing at all.
 *
 * Cases do not live in src/**: tsconfig.app.json's include is ["src"] and the Vite build scans that side,
 * so cases mixed next to business code would be bundled into the product (see the "Tests" section of docs/development.md).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    /*
     * 默认界面语言是英文（英文是源码原文），但绝大多数用例断言的是中文界面文案；
     * setupLocale 在用例前把语言钉在 zh，让断言语义保持不变。
     */
    setupFiles: ['tests/setupLocale.ts'],
    globals: false,
    /*
     * CSS handling: by default (css: false) every CSS import is replaced with an empty string, even ?raw ones.
     * Exports (export.css?raw) and documentation Tailwind (doc-theme.css / theme.css?raw) rely on ?raw to fetch the text,
     * an empty string makes every "does the export carry these styles" assertion a no-op (green-looking, but testing nothing).
     */
    css: true,
    /*
     * Coverage is reporting only, not a gate (npm run test:coverage): read the numbers to find gaps.
     * No thresholds — once thresholds block people, they encourage padding with filler cases; what we want is a map of "what is not covered".
     * include is narrowed to code files under src/ (tests and scripts are not the system under test); since vitest 5,
     * files never loaded by any case also appear in the report — the 0% lines are where the real gaps are.
     */
    coverage: {
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
    },
  },
})
