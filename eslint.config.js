import ts from "typescript-eslint";
export default [
  {
    files: ["**/*.{js,ts,tsx,cjs}"],
    languageOptions: {
      parser: ts.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      "no-debugger": "error",
      "no-unreachable": "error",
      "no-dupe-keys": "error",
      "no-constant-condition": "error",
      "no-empty": "error",
      curly: ["error", "all"],
    },
  },
];
