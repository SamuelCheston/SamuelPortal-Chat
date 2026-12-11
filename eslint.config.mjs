import { defineConfig, globalIgnores } from "eslint/config";
import javascript from "@eslint/js";
import typescript from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";

export default defineConfig([
  globalIgnores(["web/dist/**", "out/**"]),
  javascript.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: { parser: tsParser },
    plugins: { "@typescript-eslint": typescript, "react-hooks": reactHooks },
    rules: {
      ...typescript.configs.recommended.rules,
      ...reactHooks.configs.flat.recommended.rules,
      "no-undef": "off",
    },
  },
]);
