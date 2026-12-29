import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:3100";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 45000,
  use: { baseURL, channel: process.env.PW_CHANNEL || "chrome" },
  webServer: [
    {
      command: "npm run start -w api",
      url: "http://127.0.0.1:4000/ready",
      reuseExistingServer: true,
    },
    {
      command: "npm run start -w web",
      url: baseURL,
      reuseExistingServer: true,
    },
  ],
});
