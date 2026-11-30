// Vite+ configuration: tests (vp test), lint (vp lint) and formatting (vp fmt).
import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
  },
  lint: {
    ignorePatterns: ['dist/**', 'coverage/**'],
  },
  fmt: {
    singleQuote: true,
    printWidth: 100,
    ignorePatterns: ['dist/**', 'coverage/**', 'bun.lock', 'docs/research/**'],
  },
});
