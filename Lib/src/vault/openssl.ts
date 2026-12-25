export type OpenSslPresetId =
  | "gen_rsa"
  | "gen_ed25519"
  | "gen_csr"
  | "self_signed"
  | "inspect_cert"
  | "pem_to_pfx"
  | "pfx_to_pem"
  | "aes_encrypt"
  | "aes_decrypt"

export interface OpenSslPreset {
  id: OpenSslPresetId
  label: string
  category: "Keys" | "Certificates" | "Conversion" | "Encryption"
  description: string
  fields: Array<{
    key: string
    label: string
    defaultValue: string
    placeholder?: string
  }>
  build: (values: Record<string, string>) => string
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const HOSTNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._][a-zA-Z0-9._/-]{0,254}$/
const DIGITS_RE = /^\d+$/

function invalidCommand(reason: string): string {
  return `# Invalid input: ${reason}`
}

function validateHostname(value: string | undefined, fallback: string): string | null {
  if (value !== undefined && CONTROL_CHAR_RE.test(value)) return null
  const candidate = (value ?? fallback).trim() || fallback
  if (!HOSTNAME_RE.test(candidate) || candidate.includes("..")) return null
  if (candidate.split(".").some((label) => !label || label.startsWith("-") || label.endsWith("-"))) return null
  return candidate
}

function validateFilename(value: string | undefined, fallback: string): string | null {
  if (value !== undefined && CONTROL_CHAR_RE.test(value)) return null
  const candidate = (value ?? fallback).trim() || fallback
  if (candidate.startsWith("-") || !SAFE_FILENAME_RE.test(candidate)) return null
  return candidate
}

function validateNumber(value: string | undefined, fallback: string, min: number, max: number): string | null {
  if (value !== undefined && CONTROL_CHAR_RE.test(value)) return null
  const candidate = (value ?? fallback).trim() || fallback
  if (!DIGITS_RE.test(candidate)) return null
  const num = Number(candidate)
  if (!Number.isSafeInteger(num) || num < min || num > max) return null
  return String(num)
}

/**
 * Built-in OpenSSL command presets.
 * Commands target POSIX shells (sh/bash/zsh) and strictly validate all inputs to prevent
 * flag injection, X.509 `-subj`/`-addext` delimiter injection, and shell/cmd metacharacters.
 */
export const OPENSSL_PRESETS: readonly OpenSslPreset[] = [
  {
    id: "gen_rsa",
    label: "Generate RSA Keypair",
    category: "Keys",
    description: "Generate an RSA private key (with optional AES-256 encryption) and extract the public key.",
    fields: [
      { key: "bits", label: "Key size (bits)", defaultValue: "4096" },
      { key: "privFile", label: "Private key file", defaultValue: "private.pem" },
      { key: "pubFile", label: "Public key file", defaultValue: "public.pem" },
    ],
    build: (v) => {
      const bits = validateNumber(v.bits, "4096", 2048, 16384)
      if (!bits) return invalidCommand("key size (bits) must be digits between 2048 and 16384.")
      const privFile = validateFilename(v.privFile, "private.pem")
      const pubFile = validateFilename(v.pubFile, "public.pem")
      if (!privFile || !pubFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:${bits} -aes-256-cbc -out ${privFile}\nopenssl pkey -in ${privFile} -pubout -out ${pubFile}`
    },
  },
  {
    id: "gen_ed25519",
    label: "Generate Ed25519 Keypair",
    category: "Keys",
    description: "Create a modern Ed25519 private/public keypair.",
    fields: [
      { key: "privFile", label: "Private key file", defaultValue: "ed25519.pem" },
      { key: "pubFile", label: "Public key file", defaultValue: "ed25519.pub.pem" },
    ],
    build: (v) => {
      const privFile = validateFilename(v.privFile, "ed25519.pem")
      const pubFile = validateFilename(v.pubFile, "ed25519.pub.pem")
      if (!privFile || !pubFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl genpkey -algorithm ED25519 -out ${privFile}\nopenssl pkey -in ${privFile} -pubout -out ${pubFile}`
    },
  },
  {
    id: "gen_csr",
    label: "Create CSR",
    category: "Certificates",
    description: "Generate a Certificate Signing Request with SAN.",
    fields: [
      { key: "keyFile", label: "Private key", defaultValue: "server.key" },
      { key: "csrFile", label: "Output CSR", defaultValue: "server.csr" },
      { key: "cn", label: "Common Name (CN)", defaultValue: "example.com" },
    ],
    build: (v) => {
      const keyFile = validateFilename(v.keyFile, "server.key")
      const csrFile = validateFilename(v.csrFile, "server.csr")
      if (!keyFile || !csrFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      const cn = validateHostname(v.cn, "example.com")
      if (!cn) return invalidCommand("Common Name (CN) must be a valid DNS hostname.")
      return `openssl req -new -key ${keyFile} -out ${csrFile} -subj /CN=${cn} -addext subjectAltName=DNS:${cn}`
    },
  },
  {
    id: "self_signed",
    label: "Self-Signed Certificate",
    category: "Certificates",
    description: "Issue a self-signed X.509 certificate for local dev or internal TLS.",
    fields: [
      { key: "days", label: "Validity (days)", defaultValue: "365" },
      { key: "cn", label: "Hostname", defaultValue: "localhost" },
      { key: "keyFile", label: "Private key", defaultValue: "dev.key" },
      { key: "certFile", label: "Certificate file", defaultValue: "dev.crt" },
    ],
    build: (v) => {
      const days = validateNumber(v.days, "365", 1, 36500)
      if (!days) return invalidCommand("validity (days) must be digits between 1 and 36500.")
      const cn = validateHostname(v.cn, "localhost")
      if (!cn) return invalidCommand("hostname must be a valid DNS hostname.")
      const keyFile = validateFilename(v.keyFile, "dev.key")
      const certFile = validateFilename(v.certFile, "dev.crt")
      if (!keyFile || !certFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl req -x509 -newkey rsa:4096 -sha256 -days ${days} -nodes -keyout ${keyFile} -out ${certFile} -subj /CN=${cn} -addext subjectAltName=DNS:${cn}`
    },
  },
  {
    id: "inspect_cert",
    label: "Inspect Certificate",
    category: "Certificates",
    description: "Print full subject, issuer, SANs, validity dates, and fingerprint.",
    fields: [{ key: "certFile", label: "Certificate file", defaultValue: "server.crt" }],
    build: (v) => {
      const certFile = validateFilename(v.certFile, "server.crt")
      if (!certFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl x509 -in ${certFile} -text -noout\nopenssl x509 -in ${certFile} -fingerprint -sha256 -noout`
    },
  },
  {
    id: "pem_to_pfx",
    label: "Convert PEM → PFX/PKCS#12",
    category: "Conversion",
    description: "Bundle certificate, private key, and optional chain into a .pfx archive.",
    fields: [
      { key: "keyFile", label: "Private key", defaultValue: "server.key" },
      { key: "certFile", label: "Certificate", defaultValue: "server.crt" },
      { key: "outFile", label: "Output PFX", defaultValue: "bundle.pfx" },
    ],
    build: (v) => {
      const keyFile = validateFilename(v.keyFile, "server.key")
      const certFile = validateFilename(v.certFile, "server.crt")
      const outFile = validateFilename(v.outFile, "bundle.pfx")
      if (!keyFile || !certFile || !outFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl pkcs12 -export -out ${outFile} -inkey ${keyFile} -in ${certFile}`
    },
  },
  {
    id: "pfx_to_pem",
    label: "Convert PFX → PEM",
    category: "Conversion",
    description: "Extract certificate and private key from a PKCS#12 file.",
    fields: [
      { key: "inFile", label: "Input PFX", defaultValue: "bundle.pfx" },
      { key: "certFile", label: "Certificate output", defaultValue: "cert.pem" },
      { key: "keyFile", label: "Key output", defaultValue: "key.pem" },
    ],
    build: (v) => {
      const inFile = validateFilename(v.inFile, "bundle.pfx")
      const certFile = validateFilename(v.certFile, "cert.pem")
      const keyFile = validateFilename(v.keyFile, "key.pem")
      if (!inFile || !certFile || !keyFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl pkcs12 -in ${inFile} -clcerts -nokeys -out ${certFile}\nopenssl pkcs12 -in ${inFile} -nocerts -nodes -out ${keyFile}`
    },
  },
  {
    id: "aes_encrypt",
    label: "AES-256 Encrypt File",
    category: "Encryption",
    description: "Encrypt a file with AES-256-CBC + PBKDF2 (100,000 iterations).",
    fields: [
      { key: "inFile", label: "Input file", defaultValue: "secret.tar" },
      { key: "outFile", label: "Encrypted file", defaultValue: "secret.tar.enc" },
    ],
    build: (v) => {
      const inFile = validateFilename(v.inFile, "secret.tar")
      const outFile = validateFilename(v.outFile, "secret.tar.enc")
      if (!inFile || !outFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -in ${inFile} -out ${outFile}`
    },
  },
  {
    id: "aes_decrypt",
    label: "AES-256 Decrypt File",
    category: "Encryption",
    description: "Decrypt an AES-256-CBC + PBKDF2 encrypted file.",
    fields: [
      { key: "inFile", label: "Encrypted file", defaultValue: "secret.tar.enc" },
      { key: "outFile", label: "Output file", defaultValue: "secret.tar" },
    ],
    build: (v) => {
      const inFile = validateFilename(v.inFile, "secret.tar.enc")
      const outFile = validateFilename(v.outFile, "secret.tar")
      if (!inFile || !outFile) return invalidCommand("filenames may only contain letters, digits, '.', '_', '-', and '/'.")
      return `openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in ${inFile} -out ${outFile}`
    },
  },
]
