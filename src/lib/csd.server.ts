import crypto from "node:crypto";
import path from "node:path";

export interface CsdMetadata {
  configured: boolean;
  rfc: string | null;
  legalName: string | null;
  serialNumber: string;
  issuerDn: string | null;
  validFrom: string;
  validTo: string;
  isActive: boolean;
  daysLeft: number;
  fingerprintSha256: string;
  cerFileName: string;
  keyFileName: string;
  updatedAt: string;
  updatedBy: string;
}

interface EncryptedEnvelope {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  data: string;
}

export interface ValidatedCsdResult {
  rfc: string | null;
  legalName: string | null;
  serialNumber: string;
  issuerDn: string | null;
  validFrom: string;
  validTo: string;
  isActive: boolean;
  daysLeft: number;
  fingerprintSha256: string;
}

const MAX_CSD_FILE_BYTES = 64 * 1024; // Los archivos CSD del SAT pesan ~1–3 KB.

export function sanitizeFileName(raw: string, expectedExt: ".cer" | ".key"): string {
  const base = path.basename(raw.trim()).replace(/[^A-Za-z0-9._-]/g, "_");
  const clipped = base.slice(0, 120) || `csd${expectedExt}`;
  if (!clipped.toLowerCase().endsWith(expectedExt)) {
    throw new Error(`El archivo debe tener extensión ${expectedExt}.`);
  }
  return clipped;
}

export function isCsdEncryptionConfigured(): boolean {
  const key = (process.env["CSD_ENCRYPTION_KEY"] || "").trim();
  return key.length >= 16;
}

function deriveMasterKey(): Buffer {
  const raw = (process.env["CSD_ENCRYPTION_KEY"] || "").trim();
  if (raw.length < 16) {
    throw new Error(
      "Falta configurar CSD_ENCRYPTION_KEY en el servidor (Settings → Secrets, mín. 16 caracteres aleatorios) para guardar el CSD cifrado.",
    );
  }
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function encryptCsdPayload(plain: {
  cerBase64: string;
  keyBase64: string;
  password: string;
}): EncryptedEnvelope {
  const key = deriveMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const serialized = JSON.stringify(plain);
  const encrypted = Buffer.concat([cipher.update(serialized, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  };
}

/**
 * Decodifica el número de serie SAT (20 dígitos ASCII almacenados en hex).
 */
function formatSatSerialNumber(hexSerial: string): string {
  const clean = hexSerial.replace(/[^0-9A-Fa-f]/g, "");
  if (clean.length === 40) {
    try {
      const ascii = Buffer.from(clean, "hex").toString("ascii");
      if (/^\d{20}$/.test(ascii)) {
        return ascii;
      }
    } catch {
      // Continuar con hex
    }
  }
  return clean.toUpperCase();
}

function parseDnFields(dn: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of dn.split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim().toUpperCase();
    const v = line.slice(eq + 1).trim();
    if (k && v && !out[k]) out[k] = v;
  }
  return out;
}

function extractRfcFromSubject(fields: Record<string, string>): string | null {
  const candidates = [
    fields["X500UNIQUEIDENTIFIER"] ?? "",
    fields["SERIALNUMBER"] ?? "",
    fields["UID"] ?? "",
  ];
  const rfcRegex = /\b([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\b/i;
  for (const c of candidates) {
    const match = c.match(rfcRegex);
    if (match?.[1]) return match[1].toUpperCase();
  }
  return null;
}

function decodeBase64Strict(b64: string, label: string): Buffer {
  const clean = b64.replace(/\s+/g, "");
  if (!clean) {
    throw new Error(`El archivo ${label} está vacío.`);
  }
  const buf = Buffer.from(clean, "base64");
  if (buf.byteLength === 0 || buf.byteLength > MAX_CSD_FILE_BYTES) {
    throw new Error(`El archivo ${label} debe pesar entre 1 byte y 64 KB.`);
  }
  return buf;
}

/**
 * Valida criptográficamente que:
 * 1) .cer sea un certificado X.509 válido (DER o PEM)
 * 2) .key sea una llave privada válida (PKCS#8 DER cifrada o PEM) y la contraseña sea correcta
 * 3) La llave pública derivada de .key coincida exactamente con la del certificado .cer
 */
export function validateSatCsdBundle(input: {
  cerBase64: string;
  keyBase64: string;
  password: string;
}): ValidatedCsdResult {
  const cerBuf = decodeBase64Strict(input.cerBase64, ".cer");
  const keyBuf = decodeBase64Strict(input.keyBase64, ".key");

  if (!input.password || input.password.length < 1) {
    throw new Error("Escribe la contraseña de la llave privada (.key).");
  }

  let cert: crypto.X509Certificate;
  try {
    cert = new crypto.X509Certificate(cerBuf);
  } catch {
    throw new Error(
      "El archivo .cer no es un certificado X.509 válido del SAT (formato DER o PEM).",
    );
  }

  const keyAsText = keyBuf.subarray(0, 32).toString("utf8");
  const isPem = keyAsText.includes("-----BEGIN");
  let privateKey: crypto.KeyObject;
  try {
    privateKey = isPem
      ? crypto.createPrivateKey({
          key: keyBuf,
          format: "pem",
          passphrase: input.password,
        })
      : crypto.createPrivateKey({
          key: keyBuf,
          format: "der",
          type: "pkcs8",
          passphrase: input.password,
        });
  } catch {
    throw new Error(
      "No se pudo abrir el archivo .key: verifica que la contraseña sea correcta y que el archivo sea la llave privada PKCS#8 del SAT.",
    );
  }

  // Verificar coincidencia exacta del par de llaves usando comparación en tiempo constante
  const derivedPubDer = crypto
    .createPublicKey(privateKey)
    .export({ type: "spki", format: "der" });
  const certPubDer = cert.publicKey.export({ type: "spki", format: "der" });

  if (
    derivedPubDer.byteLength !== certPubDer.byteLength ||
    !crypto.timingSafeEqual(derivedPubDer, certPubDer)
  ) {
    throw new Error(
      "El archivo .cer y el archivo .key NO pertenecen al mismo par de llaves del CSD.",
    );
  }

  const validFromDate = new Date(cert.validFrom);
  const validToDate = new Date(cert.validTo);
  const now = Date.now();
  const isActive = now >= validFromDate.getTime() && now <= validToDate.getTime();
  const daysLeft = Math.floor((validToDate.getTime() - now) / 86_400_000);

  const subjectFields = parseDnFields(cert.subject);
  const rfc = extractRfcFromSubject(subjectFields);
  const legalName = subjectFields["O"] || subjectFields["CN"] || null;
  const serialNumber = formatSatSerialNumber(cert.serialNumber);
  const issuerFields = parseDnFields(cert.issuer);
  const issuerDn = issuerFields["CN"] || issuerFields["O"] || cert.issuer.split(/\r?\n/)[0] || null;
  const fingerprintSha256 = cert.fingerprint256 || "";

  return {
    rfc,
    legalName,
    serialNumber,
    issuerDn,
    validFrom: validFromDate.toISOString(),
    validTo: validToDate.toISOString(),
    isActive,
    daysLeft,
    fingerprintSha256,
  };
}
