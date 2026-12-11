import {fileURLToPath, URL} from "node:url";
import {defineConfig} from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: {
    alias: { "@": fileURLToPath(new URL("..", import.meta.url)) },
    dedupe: ["react", "react-dom", "use-intl"],
  },
  esbuild: { jsx: "automatic" },
  build: {
    rolldownOptions: {
      onwarn(warning, warn) {
        // These React modules also run in the old Next application.
        if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
      },
    },
  },
});
