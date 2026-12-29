import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (e, key) => (e ? reject(e) : resolve(key)),
    ),
  );
}
export async function hash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + (await derive(password, salt)).toString("hex");
}
export async function matches(password: string, stored?: string) {
  const [salt, key] = stored?.split(":") ?? ["0".repeat(32), "0".repeat(128)];
  return (
    timingSafeEqual(await derive(password, salt), Buffer.from(key, "hex")) &&
    !!stored
  );
}
export const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
