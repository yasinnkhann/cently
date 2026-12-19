import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

let cachedKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey;

  const envHex = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (envHex && /^[0-9a-fA-F]{64}$/.test(envHex)) {
    cachedKey = Buffer.from(envHex, "hex");
    return cachedKey;
  }

  if (envHex && envHex.length >= 16) {
    cachedKey = crypto.createHash("sha256").update(envHex).digest();
    return cachedKey;
  }

  if (process.env.VERCEL) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must be configured in Vercel environment variables before encrypting or decrypting bank tokens."
    );
  }

  // Fallback for local zero-config usage: persist a generated 32-byte key inside data directory
  const dataDir = path.join(process.cwd(), ".cently-data");
  const keyPath = path.join(dataDir, ".key");
  try {
    if (fs.existsSync(keyPath)) {
      const stored = fs.readFileSync(keyPath, "utf8").trim();
      if (/^[0-9a-fA-F]{64}$/.test(stored)) {
        cachedKey = Buffer.from(stored, "hex");
        return cachedKey;
      }
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, generated.toString("hex"), { mode: 0o600 });
    cachedKey = generated;
    return cachedKey;
  } catch (err) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        `Failed to load or persist local encryption key (${err instanceof Error ? err.message : "unknown error"}). Set TOKEN_ENCRYPTION_KEY.`
      );
    }
    // Ephemeral fallback for read-only local test environments only
    console.warn("Using ephemeral local dev fallback encryption key; set TOKEN_ENCRYPTION_KEY for persistent encryption.");
    cachedKey = crypto.createHash("sha256").update("cently-local-dev-fallback-key").digest();
    return cachedKey;
  }
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64");
}

export function decryptSecret(encoded: string): string {
  const key = getEncryptionKey();
  const raw = Buffer.from(encoded, "base64");
  if (raw.length < IV_LENGTH + 16) {
    throw new Error("Invalid encrypted token payload");
  }
  const iv = raw.subarray(0, IV_LENGTH);
  const tag = raw.subarray(IV_LENGTH, IV_LENGTH + 16);
  const ciphertext = raw.subarray(IV_LENGTH + 16);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
