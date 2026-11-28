import { defineConfig } from "tsup";

// Bundles the workspace packages (TypeScript sources) into a single ESM file;
// third-party dependencies stay external and are installed in production.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node20",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  noExternal: [/^@chor-police\//],
  external: [
    "@prisma/client",
    "@prisma/adapter-pg",
    "pg",
    "socket.io",
    "@socket.io/redis-adapter",
    "ioredis",
    "zod",
  ],
});
