import js from "@eslint/js"
import hooks from "eslint-plugin-react-hooks"
import { defineConfig, globalIgnores } from "eslint/config"
import ts from "typescript-eslint"

export default defineConfig(
  globalIgnores([
    "**/dist/",
    "**/dist-app/",
    "**/gen/",
    "**/.turbo/",
    ".data/",
    "test-results/",
    "playwright-report/",
  ]),
  js.configs.recommended,
  ts.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      // Form fields are read with String(), and none of ours are files.
      "@typescript-eslint/no-base-to-string": ["error", { ignoredTypeNames: ["File", "Error"] }],
      // Fastify handlers and async event props are allowed to return promises.
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }],
      "@typescript-eslint/require-await": "off",
    },
  },
  {
    files: ["apps/web/src/**"],
    plugins: { "react-hooks": hooks },
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "warn" },
  },
  { files: ["**/*.js"], extends: [ts.configs.disableTypeChecked] },
)
