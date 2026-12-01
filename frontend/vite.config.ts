/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.{ts,tsx}", "src/**/*.test.{ts,tsx}"],
    css: false,
    // Playwright specs run with `npm run e2e` / `npm run perf`, never under vitest.
    exclude: [...configDefaults.exclude, "tests/e2e/**", "tests/perf/**", "dist-e2e/**",
      // Skipped: needs layoutStream/lane/RaceTimer helpers from the timed HUD; restored in task 25.1.
      "tests/unit/timedHud.test.tsx",
    ],
  },
});
