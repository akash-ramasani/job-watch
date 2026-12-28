import js from '@eslint/js'
import globals from 'globals'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'
import { defineConfig, globalIgnores } from 'eslint/config'

// eslint-config-next (Next.js, React, React Hooks and typescript-eslint rules)
// applies to the web app only; the other packages keep their own blocks below.
const WEB_FILES = ['src/**/*.{js,jsx,ts,tsx}', 'next.config.ts']

export default defineConfig([
  // Build output, dependencies, and packages that carry their own ESLint
  // config (functions/ has functions/eslint.config.js and runs its own lint).
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'dist',
    '**/node_modules',
    'functions',
    // AWS: infra/ is CDK (TypeScript, its own tsconfig); server/ is checked by its own tests.
    'infra',
    'server',
  ]),

  // ── Next.js web app (src/) ─────────────────────────────────────────────────
  {
    files: WEB_FILES,
    extends: [nextVitals, nextTs],
    rules: {
      // ignoreRestSiblings lets `({ node, ...props })` strip a prop via rest
      // spread without `node` reading as unused (common react-markdown idiom).
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]', ignoreRestSiblings: true, caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },

  // ── Chrome extension (browser + WebExtensions APIs) ─────────────────────────
  {
    files: ['extension/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: {
        ...globals.browser,
        ...globals.webextensions,
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },

  // ── Firebase messaging service worker (importScripts + firebase global) ─────
  {
    files: ['public/firebase-messaging-sw.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: {
        ...globals.serviceworker,
        importScripts: 'readonly',
        firebase: 'readonly',
      },
    },
  },

  // ── MCP server + one-off Node scripts (CommonJS) ────────────────────────────
  {
    files: ['mcp-server/**/*.js', 'scripts/**/*.cjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
])
