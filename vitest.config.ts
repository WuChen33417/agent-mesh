import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts"],
    testTimeout: 20000,
    hookTimeout: 20000,
  },
  resolve: {
    alias: {
      "@agent-mesh/protocol": path.resolve(rootDir, "packages/protocol/src/index.ts"),
      "@agent-mesh/relay": path.resolve(rootDir, "packages/relay/src/index.ts"),
      "@agent-mesh/daemon": path.resolve(rootDir, "packages/daemon/src/index.ts"),
      "@agent-mesh/mcp-server": path.resolve(rootDir, "packages/mcp-server/src/index.ts"),
    },
  },
});
