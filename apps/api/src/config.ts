import { config } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";
config({ path: resolve(__dirname, "../../../.env"), quiet: true });
export const production = process.env.NODE_ENV === "production";
export const origin = z
  .url()
  .refine(
    (s) =>
      new URL(s).origin === s &&
      (production ? s.startsWith("https://") : /^https?:/.test(s)),
  )
  .parse(process.env.APP_ORIGIN);
z.string()
  .regex(/^postgres(ql)?:\/\//)
  .parse(process.env.DATABASE_URL);
