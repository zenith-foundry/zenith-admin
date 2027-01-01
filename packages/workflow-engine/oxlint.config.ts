import { defineConfig } from 'oxlint';

export default defineConfig({
  plugins: ['eslint', 'typescript', 'import', 'promise', 'vitest'],
  jsPlugins: [{ name: 'eslint-js', specifier: 'oxlint-plugin-eslint' }],
  ignorePatterns: ['dist/**', 'node_modules/**'],
  env: { node: true },
  rules: {
    'typescript/no-explicit-any': 'warn',
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    'eslint-js/no-restricted-syntax': [
      'error',
      {
        selector: "CallExpression[callee.property.name='partial']",
        message:
          '禁止直接调用 .partial()：请改用 partialForUpdate()（core/validation），否则字段省略时会注入 .default() 并覆盖未提交的字段。',
      },
    ],
    // promise 默认规则对 DOM/React 常用变量名 next / done 误报较多，其余规则保留；这里只关闭该条。
    'promise/no-callback-in-promise': 'off',
    'promise/no-multiple-resolved': 'error',
    'promise/no-return-wrap': 'error',
    'import/no-self-import': 'error',
    'import/no-absolute-path': 'error',
    'import/no-empty-named-blocks': 'error',
    'vitest/no-focused-tests': 'error',
    'vitest/no-disabled-tests': 'warn',
    'vitest/require-mock-type-parameters': 'off',
    'vitest/no-conditional-expect': 'off',
    'vitest/require-to-throw-message': 'off',
    'vitest/expect-expect': 'off',
    'vitest/valid-expect': 'off',
    'vitest/no-standalone-expect': 'off',
    'vitest/valid-describe-callback': 'off',
  },
});
