import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getSecurityEnv } from "@happymorse/config";

function encryptionKey() {
  return createHash("sha256").update(getSecurityEnv().PROVIDER_CREDENTIALS_ENCRYPTION_KEY).digest();
}

export function encryptProviderSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    encryptedApiKey: encrypted.toString("base64"),
    encryptionIv: iv.toString("base64"),
    encryptionTag: cipher.getAuthTag().toString("base64"),
    keyLastFour: value.slice(-4),
  };
}

export function decryptProviderSecret(input: { encryptedApiKey: string; encryptionIv: string; encryptionTag: string }) {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(input.encryptionIv, "base64"));
  decipher.setAuthTag(Buffer.from(input.encryptionTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(input.encryptedApiKey, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
