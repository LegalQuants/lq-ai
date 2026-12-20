/* eslint-env node */
module.exports = {
  root: true,
  parser: "@typescript-eslint/parser",
  parserOptions: {
    ecmaVersion: 2020,
    sourceType: "module",
    ecmaFeatures: { jsx: true },
  },
  plugins: ["@typescript-eslint", "react", "react-hooks", "office-addins"],
  extends: [
    "eslint:recommended",
    "plugin:@typescript-eslint/recommended",
    "plugin:react/recommended",
    "plugin:react-hooks/recommended",
    "plugin:office-addins/recommended",
    "prettier",
  ],
  settings: {
    react: { version: "detect" },
  },
  env: {
    browser: true,
    es2020: true,
  },
  // Office.js loads from Microsoft's CDN at runtime; the office-js types declare these.
  globals: {
    RequestInit: "readonly",
    __ADDIN_VERSION__: "readonly",
    Office: "readonly",
    OfficeExtension: "readonly",
    Word: "readonly",
  },
  rules: {
    // TypeScript overload signatures share a name with the implementation.
    "no-redeclare": "off",
    "@typescript-eslint/no-redeclare": "error",
    "react/react-in-jsx-scope": "off",
    // TypeScript checks props; runtime prop-types add nothing.
    "react/prop-types": "off",
    "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    "@typescript-eslint/no-explicit-any": "warn",
  },
  ignorePatterns: ["dist/", "node_modules/", "webpack.config.js", "src/generated/"],
};
