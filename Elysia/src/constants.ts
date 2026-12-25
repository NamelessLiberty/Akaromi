export const HTTP_OK = 200
export const HTTP_CREATED = 201
export const HTTP_BAD_REQUEST = 400
export const HTTP_UNAUTHORIZED = 401
export const HTTP_FORBIDDEN = 403
export const HTTP_NOT_FOUND = 404
export const HTTP_CONFLICT = 409
export const HTTP_TOO_MANY_REQUESTS = 429
export const HTTP_PAYLOAD_TOO_LARGE = 413
export const HTTP_INTERNAL_ERROR = 500
export const HTTP_BAD_GATEWAY = 502

export const MAX_PIN_FAILED_ATTEMPTS = 5
export const MAX_CIPHERS_PER_USER = 10_000
export const DEFAULT_LIST_LIMIT = 500
export const MAX_LIST_LIMIT = 1_000
export const MAX_CIPHER_TITLE_BYTES = 16_384
export const MAX_CIPHER_DATA_BYTES = 262_144
export const MAX_IMPORT_BATCH_SIZE = 500
export const MAX_IMPORT_TOTAL_BYTES = 25 * 1024 * 1024
export const MAX_REQUEST_BODY_BYTES = 32 * 1024 * 1024

export const ML_KEM_768_PUBLIC_KEY_BYTES = 1184
export const PQE_WRAP_SALT_BYTES = 16
export const PQE_WRAP_IV_BYTES = 12
export const PQE_MIN_ITERATIONS = 100_000
export const PQE_MAX_ITERATIONS = 2_000_000

export const DEFAULT_AUTO_LOCK_MINUTES = 15
export const DEFAULT_CLIPBOARD_TIMEOUT_SECONDS = 30
export const DEFAULT_MASK_STYLE = "pixel"
export const DEFAULT_FIXED_MASK_LENGTH = 12

export const DEFAULT_PQE_ALGORITHM = "ML-KEM-768+AES-256-GCM"
export const DEFAULT_ENVELOPE_VERSION = 1

export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000
export const MAX_PASSKEY_CHALLENGES_PER_USER = 10

export const CIPHER_TYPES = ["LOGIN", "NOTE", "CARD", "SSH_KEY", "IDENTITY", "OTHER"] as const
export type CipherType = (typeof CIPHER_TYPES)[number]

export const REPROMPT_TYPES = ["NONE", "REQUIRE_MASTER_PASSWORD"] as const
export type RepromptType = (typeof REPROMPT_TYPES)[number]

export const MASK_STYLES = ["pixel", "diamonds", "blocks", "bars", "dots"] as const
export type MaskStyle = (typeof MASK_STYLES)[number]
