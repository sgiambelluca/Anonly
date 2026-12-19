/**
 * Descifrado de un Office (OOXML) con contraseña (ADR-242, MS-OFFCRYPTO /
 * ECMA-376 parte 2). Código propio y sin dependencias: los hash y el AES son de
 * `crypto.subtle`, no se escribe un AES ni un SHA propios (ADR-242 §1).
 *
 * - **Agile** (Office 2010 en adelante, `4.4`): AES-CBC por segmentos de 4096 B,
 *   con SHA-1, SHA-256, SHA-384 o SHA-512, y el HMAC del paquete.
 * - **Standard** (Office 2007, `x.2`): AES-ECB, emulado sobre el AES-CBC de
 *   WebCrypto (que solo hace CBC con relleno PKCS#7).
 *
 * Lo demás (Extensible, RC4 de CryptoAPI) se reconoce y se rechaza como
 * `unsupported`: no se intenta descifrar.
 *
 * La contraseña vive solo en la pila de estas llamadas: no se guarda, no se
 * loguea y ningún mensaje de error la incluye.
 */

const SEGMENT_SIZE = 4096;
const BLOCK_SIZE = 16;
const CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_SPIN_COUNT = 10_000_000;

const STANDARD_ITERATIONS = 50_000;
const FLAG_AES = 0x20;
const ALG_AES_128 = 0x660e;
const ALG_AES_192 = 0x660f;
const ALG_AES_256 = 0x6610;
const ALG_HASH_SHA1 = 0x8004;

const HASH_NAMES: Readonly<Record<string, string>> = {
  SHA1: "SHA-1",
  SHA256: "SHA-256",
  SHA384: "SHA-384",
  SHA512: "SHA-512",
};

const BLOCK_VERIFIER_INPUT = fromHex("fea7d2763b4b9e79");
const BLOCK_VERIFIER_VALUE = fromHex("d7aa0f6d3061344e");
const BLOCK_KEY_VALUE = fromHex("146e0be7abacd0d6");
const BLOCK_HMAC_KEY = fromHex("5fb2ad010cb9e1f6");
const BLOCK_HMAC_VALUE = fromHex("a0677f02b22c8433");

/**
 * `corrupt`: la estructura o el HMAC no coinciden (`phase: "decrypt"`).
 * `wrong-password`: el verificador rechazó la contraseña, antes de descifrar.
 */
export class OfficeCryptoError extends Error {
  readonly kind: "corrupt" | "wrong-password";

  constructor(kind: "corrupt" | "wrong-password", message: string) {
    super(message);
    this.kind = kind;
  }
}

interface AgileKeyData {
  readonly blockSize: number;
  readonly hash: string;
  readonly salt: Uint8Array;
}

interface AgileEncryptedKey {
  readonly saltSize: number;
  readonly blockSize: number;
  readonly keyBits: number;
  readonly hashSize: number;
  readonly hash: string;
  readonly salt: Uint8Array;
  readonly spinCount: number;
  readonly encVerifierInput: Uint8Array;
  readonly encVerifierValue: Uint8Array;
  readonly encKeyValue: Uint8Array;
}

export interface AgileInfo {
  readonly keyData: AgileKeyData;
  readonly key: AgileEncryptedKey;
  readonly integrity?: {
    readonly encHmacKey: Uint8Array;
    readonly encHmacValue: Uint8Array;
  };
}

export interface StandardInfo {
  readonly keyBits: number;
  readonly salt: Uint8Array;
  readonly encVerifier: Uint8Array;
  readonly encVerifierHash: Uint8Array;
}

export type EncryptionKind =
  | { readonly kind: "agile"; readonly info: AgileInfo }
  | { readonly kind: "standard"; readonly info: StandardInfo }
  /** Extensible, RC4 de CryptoAPI, un algoritmo que WebCrypto no tiene o una versión desconocida. */
  | { readonly kind: "unsupported" };

function subtle(): SubtleCrypto {
  return globalThis.crypto.subtle;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function concat(...parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

function utf16le(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    out[i * 2] = unit & 0xff;
    out[i * 2 + 1] = unit >> 8;
  }
  return out;
}

/** Comparación en tiempo constante sobre `length` bytes. */
function equalBytes(a: Uint8Array, b: Uint8Array, length: number): boolean {
  if (length <= 0 || a.length < length || b.length < length) return false;
  let diff = 0;
  for (let i = 0; i < length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Recorta o rellena `bytes` a `length` con `pad` (MS-OFFCRYPTO 2.3.4.11). */
function fit(bytes: Uint8Array, length: number, pad = 0x36): Uint8Array {
  if (bytes.length >= length) return bytes.slice(0, length);
  const out = new Uint8Array(length).fill(pad);
  out.set(bytes);
  return out;
}

async function digest(hash: string, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest(hash, data as BufferSource));
}

function attribute(tag: string, name: string): string | undefined {
  // `\b` antes del nombre: `saltSize` no debe confundirse con `encryptedSaltSize`.
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match?.[1];
}

function intAttribute(tag: string, name: string): number {
  const raw = attribute(tag, name);
  const value = raw === undefined ? Number.NaN : Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new OfficeCryptoError("corrupt", `EncryptionInfo: atributo ${name} inválido`);
  }
  return value;
}

function base64Attribute(tag: string, name: string): Uint8Array {
  const raw = attribute(tag, name);
  if (raw === undefined || raw.length === 0) {
    throw new OfficeCryptoError("corrupt", `EncryptionInfo: falta ${name}`);
  }
  try {
    const binary = atob(raw);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    throw new OfficeCryptoError("corrupt", `EncryptionInfo: ${name} no es base64`);
  }
}

function parseAgile(info: Uint8Array): EncryptionKind {
  const xml = new TextDecoder("utf-8").decode(info.subarray(8));
  const keyDataTag = /<(?:\w+:)?keyData\b[^>]*>/.exec(xml)?.[0];
  const encryptedKeyTag = /<(?:\w+:)?encryptedKey\b[^>]*>/.exec(xml)?.[0];
  const integrityTag = /<(?:\w+:)?dataIntegrity\b[^>]*>/.exec(xml)?.[0];
  if (keyDataTag === undefined || encryptedKeyTag === undefined) {
    throw new OfficeCryptoError("corrupt", "EncryptionInfo Agile sin keyData o encryptedKey");
  }
  const cipher = attribute(encryptedKeyTag, "cipherAlgorithm");
  const chaining = attribute(encryptedKeyTag, "cipherChaining");
  const keyHash = HASH_NAMES[attribute(encryptedKeyTag, "hashAlgorithm") ?? ""];
  const dataHash = HASH_NAMES[attribute(keyDataTag, "hashAlgorithm") ?? ""];
  const keyBits = intAttribute(encryptedKeyTag, "keyBits");
  const supported =
    cipher === "AES" &&
    chaining === "ChainingModeCBC" &&
    keyHash !== undefined &&
    dataHash !== undefined &&
    (keyBits === 128 || keyBits === 192 || keyBits === 256) &&
    attribute(keyDataTag, "cipherAlgorithm") === "AES" &&
    attribute(keyDataTag, "cipherChaining") === "ChainingModeCBC";
  if (!supported) return { kind: "unsupported" };

  const blockSize = intAttribute(encryptedKeyTag, "blockSize");
  const dataBlockSize = intAttribute(keyDataTag, "blockSize");
  const spinCount = intAttribute(encryptedKeyTag, "spinCount");
  if (blockSize !== BLOCK_SIZE || dataBlockSize !== BLOCK_SIZE || spinCount > MAX_SPIN_COUNT) {
    throw new OfficeCryptoError("corrupt", "EncryptionInfo Agile con parámetros fuera de rango");
  }
  const key: AgileEncryptedKey = {
    saltSize: intAttribute(encryptedKeyTag, "saltSize"),
    blockSize,
    keyBits,
    hashSize: intAttribute(encryptedKeyTag, "hashSize"),
    hash: keyHash,
    salt: base64Attribute(encryptedKeyTag, "saltValue"),
    spinCount,
    encVerifierInput: base64Attribute(encryptedKeyTag, "encryptedVerifierHashInput"),
    encVerifierValue: base64Attribute(encryptedKeyTag, "encryptedVerifierHashValue"),
    encKeyValue: base64Attribute(encryptedKeyTag, "encryptedKeyValue"),
  };
  const keyData: AgileKeyData = {
    blockSize: dataBlockSize,
    hash: dataHash,
    salt: base64Attribute(keyDataTag, "saltValue"),
  };
  if (
    key.encVerifierInput.length % BLOCK_SIZE !== 0 ||
    key.encVerifierValue.length % BLOCK_SIZE !== 0 ||
    key.encKeyValue.length % BLOCK_SIZE !== 0 ||
    key.encVerifierInput.length === 0 ||
    key.encVerifierValue.length === 0 ||
    key.encKeyValue.length === 0
  ) {
    throw new OfficeCryptoError("corrupt", "EncryptionInfo Agile con bloques inválidos");
  }
  if (integrityTag === undefined) return { kind: "agile", info: { keyData, key } };
  return {
    kind: "agile",
    info: {
      keyData,
      key,
      integrity: {
        encHmacKey: base64Attribute(integrityTag, "encryptedHmacKey"),
        encHmacValue: base64Attribute(integrityTag, "encryptedHmacValue"),
      },
    },
  };
}

function parseStandard(info: Uint8Array, view: DataView): EncryptionKind {
  if (info.length < 32) throw new OfficeCryptoError("corrupt", "EncryptionInfo Standard truncado");
  const headerSize = view.getUint32(8, true);
  const headerFlags = view.getUint32(12, true);
  const algId = view.getUint32(20, true);
  const algHash = view.getUint32(24, true);
  const keyBits = view.getUint32(28, true);
  const aes =
    (headerFlags & FLAG_AES) !== 0 &&
    (algId === ALG_AES_128 || algId === ALG_AES_192 || algId === ALG_AES_256) &&
    (algHash === ALG_HASH_SHA1 || algHash === 0);
  // RC4 de CryptoAPI (sin fAES) y cualquier combinación que no sea AES + SHA-1.
  if (!aes) return { kind: "unsupported" };
  if (headerSize < 32 || headerSize > info.length - 12) {
    throw new OfficeCryptoError("corrupt", "EncryptionInfo Standard con encabezado inválido");
  }
  if (keyBits !== 128 && keyBits !== 192 && keyBits !== 256) {
    throw new OfficeCryptoError("corrupt", "EncryptionInfo Standard con largo de clave inválido");
  }
  let offset = 12 + headerSize;
  if (offset + 4 > info.length)
    throw new OfficeCryptoError("corrupt", "EncryptionInfo Standard truncado");
  const saltSize = view.getUint32(offset, true);
  offset += 4;
  if (saltSize === 0 || saltSize > 64 || offset + saltSize + 16 + 4 + 32 > info.length) {
    throw new OfficeCryptoError("corrupt", "EncryptionInfo Standard con verificador inválido");
  }
  const salt = info.slice(offset, offset + saltSize);
  offset += saltSize;
  const encVerifier = info.slice(offset, offset + 16);
  offset += 16 + 4; // el tamaño del hash del verificador (20) no se usa: son siempre SHA-1
  const encVerifierHash = info.slice(offset, offset + 32);
  return { kind: "standard", info: { keyBits, salt, encVerifier, encVerifierHash } };
}

/**
 * Lee el `EncryptionInfo` y dice de qué tipo es el cifrado, sin pedir la
 * contraseña (ADR-242 §3, paso 2). Un tipo que no entra es `unsupported`; una
 * estructura rota lanza `OfficeCryptoError("corrupt")`.
 */
export function parseEncryptionInfo(info: Uint8Array): EncryptionKind {
  if (info.length < 8) throw new OfficeCryptoError("corrupt", "EncryptionInfo demasiado corto");
  const view = new DataView(info.buffer, info.byteOffset, info.byteLength);
  const major = view.getUint16(0, true);
  const minor = view.getUint16(2, true);
  if (major === 4 && minor === 4) return parseAgile(info);
  if (minor === 2 && (major === 2 || major === 3 || major === 4)) return parseStandard(info, view);
  return { kind: "unsupported" };
}

// ─── Primitivas sobre WebCrypto ───

async function importAesKey(raw: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey("raw", raw as BufferSource, "AES-CBC", false, ["encrypt", "decrypt"]);
}

/**
 * AES-CBC sin relleno sobre WebCrypto, que solo hace PKCS#7: se le agrega un
 * bloque, cifrado con el último bloque de `ciphertext` como IV, que descifra
 * exactamente a un relleno válido.
 */
async function cbcDecryptNoPadding(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  if (ciphertext.length === 0 || ciphertext.length % BLOCK_SIZE !== 0) {
    throw new OfficeCryptoError("corrupt", "bloque cifrado con largo inválido");
  }
  const pad = new Uint8Array(
    await subtle().encrypt(
      { name: "AES-CBC", iv: ciphertext.subarray(ciphertext.length - BLOCK_SIZE) as BufferSource },
      key,
      new Uint8Array(0),
    ),
  );
  const full = concat(ciphertext, pad);
  const plain = new Uint8Array(
    await subtle().decrypt({ name: "AES-CBC", iv: iv as BufferSource }, key, full as BufferSource),
  );
  if (plain.length !== ciphertext.length) {
    throw new OfficeCryptoError("corrupt", "el descifrado no dio el largo esperado");
  }
  return plain;
}

// ─── Agile ───

async function agileHashedPassword(key: AgileEncryptedKey, password: string): Promise<Uint8Array> {
  let hash = await digest(key.hash, concat(key.salt, utf16le(password)));
  for (let i = 0; i < key.spinCount; i += 1) hash = await digest(key.hash, concat(u32le(i), hash));
  return hash;
}

/**
 * Devuelve la clave del paquete si la contraseña es correcta, y lanza
 * `OfficeCryptoError("wrong-password")` si el verificador la rechaza, sin
 * haber descifrado nada del paquete (ADR-242: se detecta siempre antes).
 */
async function agileSecretKey(info: AgileInfo, password: string): Promise<Uint8Array> {
  const key = info.key;
  const keyBytes = key.keyBits / 8;
  const hashed = await agileHashedPassword(key, password);
  const derive = async (blockKey: Uint8Array): Promise<CryptoKey> =>
    importAesKey(fit(await digest(key.hash, concat(hashed, blockKey)), keyBytes));
  const iv = fit(key.salt, key.blockSize);
  const verifierInput = await cbcDecryptNoPadding(
    await derive(BLOCK_VERIFIER_INPUT),
    iv,
    key.encVerifierInput,
  );
  const verifierValue = await cbcDecryptNoPadding(
    await derive(BLOCK_VERIFIER_VALUE),
    iv,
    key.encVerifierValue,
  );
  const expected = await digest(key.hash, verifierInput.subarray(0, key.saltSize));
  if (!equalBytes(expected, verifierValue, key.hashSize)) {
    throw new OfficeCryptoError("wrong-password", "el verificador no coincide");
  }
  const secret = await cbcDecryptNoPadding(await derive(BLOCK_KEY_VALUE), iv, key.encKeyValue);
  if (secret.length < keyBytes) throw new OfficeCryptoError("corrupt", "clave del paquete corta");
  return secret.slice(0, keyBytes);
}

/** El HMAC del `EncryptedPackage` completo (con su prefijo de tamaño), solo en Agile. */
async function verifyAgileIntegrity(
  info: AgileInfo,
  secret: Uint8Array,
  packageStream: Uint8Array,
): Promise<void> {
  const integrity = info.integrity;
  if (integrity === undefined) return;
  const { keyData, key } = info;
  const secretKey = await importAesKey(secret);
  const ivFor = async (blockKey: Uint8Array): Promise<Uint8Array> =>
    fit(await digest(keyData.hash, concat(keyData.salt, blockKey)), keyData.blockSize);
  const hmacKey = (
    await cbcDecryptNoPadding(secretKey, await ivFor(BLOCK_HMAC_KEY), integrity.encHmacKey)
  ).subarray(0, key.hashSize);
  const hmacValue = (
    await cbcDecryptNoPadding(secretKey, await ivFor(BLOCK_HMAC_VALUE), integrity.encHmacValue)
  ).subarray(0, key.hashSize);
  const hmacImport = await subtle().importKey(
    "raw",
    hmacKey as BufferSource,
    { name: "HMAC", hash: keyData.hash },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await subtle().sign("HMAC", hmacImport, packageStream as BufferSource),
  );
  if (!equalBytes(mac, hmacValue, key.hashSize)) {
    throw new OfficeCryptoError("corrupt", "el HMAC del paquete no coincide");
  }
}

/**
 * Descifra `data` en el lugar: AES-CBC por segmentos de 4096 B, cada uno con su
 * IV `H(keyData.salt || le32(i))`. Una sola llamada de CBC por trozo (con IV
 * cero) y se corrige el primer bloque de cada segmento, que es el único que
 * depende del IV propio del segmento.
 */
async function agileDecryptInPlace(
  info: AgileInfo,
  secret: Uint8Array,
  data: Uint8Array,
): Promise<void> {
  const { keyData } = info;
  const key = await importAesKey(secret);
  const zeroIv = new Uint8Array(BLOCK_SIZE);
  const segmentsPerChunk = Math.max(1, Math.floor(CHUNK_BYTES / SEGMENT_SIZE));
  const segmentCount = Math.ceil(data.length / SEGMENT_SIZE);
  for (let first = 0; first < segmentCount; first += segmentsPerChunk) {
    const start = first * SEGMENT_SIZE;
    const end = Math.min(data.length, (first + segmentsPerChunk) * SEGMENT_SIZE);
    const cipher = data.subarray(start, end);
    const usable = cipher.length - (cipher.length % BLOCK_SIZE);
    if (usable === 0) continue;
    const plain = await cbcDecryptNoPadding(key, zeroIv, cipher.subarray(0, usable));
    const last = Math.min(segmentCount, first + segmentsPerChunk);
    for (let segment = first; segment < last; segment += 1) {
      const relative = (segment - first) * SEGMENT_SIZE;
      if (relative >= usable) break;
      const iv = fit(
        await digest(keyData.hash, concat(keyData.salt, u32le(segment))),
        keyData.blockSize,
      );
      for (let j = 0; j < BLOCK_SIZE; j += 1) {
        const previous = relative === 0 ? 0 : (cipher[relative - BLOCK_SIZE + j] ?? 0);
        plain[relative + j] = (plain[relative + j] ?? 0) ^ (iv[j] ?? 0) ^ previous;
      }
    }
    data.set(plain, start);
  }
}

// ─── Standard ───

async function standardKey(info: StandardInfo, password: string): Promise<Uint8Array> {
  let hash = await digest("SHA-1", concat(info.salt, utf16le(password)));
  for (let i = 0; i < STANDARD_ITERATIONS; i += 1)
    hash = await digest("SHA-1", concat(u32le(i), hash));
  const final = await digest("SHA-1", concat(hash, u32le(0)));
  const inner = new Uint8Array(64).fill(0x36);
  const outer = new Uint8Array(64).fill(0x5c);
  for (let i = 0; i < final.length; i += 1) {
    inner[i] = (inner[i] ?? 0) ^ (final[i] ?? 0);
    outer[i] = (outer[i] ?? 0) ^ (final[i] ?? 0);
  }
  const derived = concat(await digest("SHA-1", inner), await digest("SHA-1", outer));
  return derived.slice(0, info.keyBits / 8);
}

/**
 * AES-ECB sobre el CBC de WebCrypto: con IV cero, el bloque `i` sale como
 * `D(c_i) xor c_{i-1}`, así que alcanza con volver a hacer el xor con el bloque
 * cifrado anterior. Escribe en el lugar y no toca los bytes que `ciphertext`
 * todavía no consumió.
 */
async function ecbDecryptInPlace(key: CryptoKey, data: Uint8Array): Promise<void> {
  const zeroIv = new Uint8Array(BLOCK_SIZE);
  const usable = data.length - (data.length % BLOCK_SIZE);
  for (let start = 0; start < usable; start += CHUNK_BYTES) {
    const end = Math.min(usable, start + CHUNK_BYTES);
    const cipher = data.subarray(start, end);
    const plain = await cbcDecryptNoPadding(key, zeroIv, cipher);
    for (let j = BLOCK_SIZE; j < plain.length; j += 1) {
      plain[j] = (plain[j] ?? 0) ^ (cipher[j - BLOCK_SIZE] ?? 0);
    }
    data.set(plain, start);
  }
}

async function standardVerify(info: StandardInfo, key: Uint8Array): Promise<void> {
  const aesKey = await importAesKey(key);
  const verifier = info.encVerifier.slice();
  const verifierHash = info.encVerifierHash.slice();
  await ecbDecryptInPlace(aesKey, verifier);
  await ecbDecryptInPlace(aesKey, verifierHash);
  const expected = await digest("SHA-1", verifier);
  if (!equalBytes(expected, verifierHash, 20)) {
    throw new OfficeCryptoError("wrong-password", "el verificador no coincide");
  }
}

/**
 * Descifra el `EncryptedPackage` con la contraseña y devuelve el paquete OOXML
 * en claro. Con una contraseña que el verificador rechaza lanza
 * `OfficeCryptoError("wrong-password")` sin descifrar el paquete; con un HMAC
 * (Agile) o una estructura que no coinciden, `OfficeCryptoError("corrupt")`.
 *
 * Descifra en el lugar sobre `packageStream`, que el caller no vuelve a usar.
 */
export async function decryptPackage(
  encryption: Exclude<EncryptionKind, { readonly kind: "unsupported" }>,
  password: string,
  packageStream: Uint8Array,
): Promise<ArrayBuffer> {
  if (packageStream.length < 8) throw new OfficeCryptoError("corrupt", "EncryptedPackage truncado");
  const view = new DataView(
    packageStream.buffer,
    packageStream.byteOffset,
    packageStream.byteLength,
  );
  const declared = Number(view.getBigUint64(0, true));
  if (!Number.isSafeInteger(declared) || declared < 0 || declared > packageStream.length - 8) {
    throw new OfficeCryptoError("corrupt", "el tamaño declarado no cabe en el stream");
  }
  const data = packageStream.subarray(8);
  if (encryption.kind === "agile") {
    const secret = await agileSecretKey(encryption.info, password);
    await verifyAgileIntegrity(encryption.info, secret, packageStream);
    await agileDecryptInPlace(encryption.info, secret, data);
  } else {
    const key = await standardKey(encryption.info, password);
    await standardVerify(encryption.info, key);
    await ecbDecryptInPlace(await importAesKey(key), data);
  }
  return data.slice(0, declared).buffer;
}
