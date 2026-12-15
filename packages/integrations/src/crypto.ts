import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getSecurityEnv } from "@happymorse/config";

function key() {
  return createHash("sha256").update(getSecurityEnv().PROVIDER_CREDENTIALS_ENCRYPTION_KEY).digest();
}

export function encryptIntegrationSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { encrypted: encrypted.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

export function decryptIntegrationSecret(value: { encrypted: string; iv: string; tag: string }) {
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(value.iv, "base64"));
  decipher.setAuthTag(Buffer.from(value.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(value.encrypted, "base64")), decipher.final()]).toString("utf8");
}
