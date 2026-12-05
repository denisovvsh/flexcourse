import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";

function keyBytes(secret: string): Buffer {
  const raw = Buffer.from(secret, "base64");
  if (raw.length === 32 && raw.toString("base64").replace(/=+$/, "") === secret.replace(/=+$/, "")) return raw;
  return createHash("sha256").update(secret).digest();
}

const key = keyBytes(config.APP_ENCRYPTION_KEY);

export function encrypt(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decrypt(payload: string, aad: string): string {
  const [version, iv, tag, data] = payload.split(":");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("неизвестный формат шифра");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

export function decryptOrNull(payload: string | null | undefined, aad: string): string | null {
  if (!payload) return null;
  return decrypt(payload, aad);
}

export function hmac(value: string): string {
  return createHmac("sha256", config.SESSION_SECRET).update(value).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

export function mask(value: string | null | undefined): string {
  if (!value) return "";
  return `••••${value.slice(-4)}`;
}
