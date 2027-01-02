import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";
export default [
  ...next,
  ...ts,
  // The Mac daemons and the standalone Node function run as CommonJS.
  {
    files: ["live/**/*.cjs", "showcase/api/live.js"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  { settings: { next: { rootDir: "apps/web" } } },
  { ignores: ["**/.next/**", "**/dist/**", "**/next-env.d.ts"] },
];
