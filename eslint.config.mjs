import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * Flat ESLint config for this Vite + React + TypeScript app.
 * (The previous config was a leftover Next.js starter that imported a
 * package this project never had — `npm run lint` could not even start.)
 */
export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "src-tauri/**", "target/**", ".next/**", "out/**"] },

  // Plain JS / MJS files (configs, scripts)
  {
    files: ["**/*.{js,mjs}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.node } },
  },

  // Application TypeScript
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Existing code and quick scripts legitimately reach for `any` at
      // the IPC boundary; keep it visible without failing the build.
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
);
