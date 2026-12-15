import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getDieOwnerEnv } from "@happymorse/config";
import { getDatabase, schema } from "@happymorse/database";
import { and, eq, gt } from "drizzle-orm";

export const dieSessionCookie = "hm_die_owner_session";

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createOwnerPasswordHash(password: string) {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64);
  return `scrypt:${salt.toString("base64")}:${derived.toString("base64")}`;
}

function decodeBase32(value: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const character of value.replace(/\s|-/g, "").toUpperCase()) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error("Invalid TOTP secret");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret: string, counter: number) {
  const value = Buffer.alloc(8);
  value.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(secret)).update(value).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24)
    | ((digest[offset + 1]! & 0xff) << 16)
    | ((digest[offset + 2]! & 0xff) << 8)
    | (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function createOwnerTotpSecret() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  return Array.from(randomBytes(32), (byte) => alphabet[byte % alphabet.length]).join("");
}

export function verifyOwnerTotp(code: string, secret: string, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return false;
  const supplied = Buffer.from(code);
  const counter = Math.floor(now / 30_000);
  return [-1, 0, 1].some((drift) => {
    const expected = Buffer.from(totp(secret, counter + drift));
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  });
}

export function verifyOwnerCredentials(username: string, password: string, totpCode: string) {
  const env = getDieOwnerEnv();
  if (username !== env.DIE_OWNER_USERNAME) return false;
  const [algorithm, encodedSalt, encodedHash] = env.DIE_OWNER_PASSWORD_HASH.split(":");
  if (algorithm !== "scrypt" || !encodedSalt || !encodedHash) return false;
  const expected = Buffer.from(encodedHash, "base64");
  const actual = scryptSync(password, Buffer.from(encodedSalt, "base64"), expected.length);
  return actual.length === expected.length
    && timingSafeEqual(actual, expected)
    && verifyOwnerTotp(totpCode.trim(), env.DIE_OWNER_TOTP_SECRET);
}

export async function createOwnerSession() {
  const env = getDieOwnerEnv();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + env.DIE_OWNER_SESSION_DAYS * 24 * 60 * 60 * 1000);
  await getDatabase().insert(schema.dieOwnerSessions).values({ tokenHash: tokenHash(token), expiresAt });
  return { token, expiresAt };
}

export async function validateOwnerSession(token?: string) {
  if (!token) return false;
  const [session] = await getDatabase().select({ id: schema.dieOwnerSessions.id })
    .from(schema.dieOwnerSessions)
    .where(and(eq(schema.dieOwnerSessions.tokenHash, tokenHash(token)), gt(schema.dieOwnerSessions.expiresAt, new Date())))
    .limit(1);
  return Boolean(session);
}

export async function destroyOwnerSession(token?: string) {
  if (!token) return;
  await getDatabase().delete(schema.dieOwnerSessions).where(eq(schema.dieOwnerSessions.tokenHash, tokenHash(token)));
}
