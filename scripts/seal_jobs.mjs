import { readFileSync } from "node:fs";

const publicJwk = JSON.parse(readFileSync(process.argv[2] || new URL("./public-key.json", import.meta.url), "utf8"));
const plain = readFileSync(0);
const publicKey = await crypto.subtle.importKey("jwk", publicJwk, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
const rawKey = crypto.getRandomValues(new Uint8Array(32));
const iv = crypto.getRandomValues(new Uint8Array(12));
const aes = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, plain);
const wrapped = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, publicKey, rawKey);
const encode = bytes => Buffer.from(bytes).toString("base64url");
process.stdout.write(JSON.stringify({ version: 1, key: encode(wrapped), iv: encode(iv), ciphertext: encode(encrypted) }) + "\n");
