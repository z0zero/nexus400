import js from '@eslint/js'
import hooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import ts from 'typescript-eslint'

export default ts.config(
  { ignores: ['dist', 'coverage', 'playwright-report', 'test-results', 'src/data/api.d.ts'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['**/*.{ts,tsx}'], plugins: { 'react-hooks': hooks }, languageOptions: { globals: { ...globals.browser, ...globals.node } }, rules: { ...hooks.configs.recommended.rules, '@typescript-eslint/no-explicit-any': 'error', eqeqeq: 'error' } },
)
