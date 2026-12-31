import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      { test: { name: "current browsers" } },
      {
        test: {
          name: "old browsers",
          setupFiles: ["test/old-browser.setup.ts"],
          exclude: ["test/interop.test.ts"],
        },
      },
    ],
  },
})
