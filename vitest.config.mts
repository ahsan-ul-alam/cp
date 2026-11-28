import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const webRoot = fileURLToPath(new URL("./apps/web", import.meta.url));

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          // Security primitives and date ranges run everywhere; *.db.test.ts need TEST_DATABASE_URL.
          name: "database",
          root: "./packages/database",
          include: ["test/**/*.test.ts"],
          environment: "node",
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
      {
        test: {
          name: "game-engine",
          root: "./packages/game-engine",
          include: ["test/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "shared",
          root: "./packages/shared",
          include: ["test/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "realtime-server",
          root: "./apps/realtime-server",
          include: ["test/**/*.test.ts"],
          environment: "node",
          testTimeout: 20000,
          hookTimeout: 20000,
        },
      },
      {
        resolve: { alias: { "@": webRoot } },
        test: {
          name: "web",
          root: "./apps/web",
          include: ["lib/**/*.test.ts"],
          environment: "node",
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
    ],
  },
});
