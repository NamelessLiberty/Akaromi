import type { CollectedField, CollectedForm, CollectedPageDetails } from "./collector"
import {
  ABBREVIATED_TOTP_FIELD_NAMES,
  ACCOUNT_CREATION_KEYWORDS,
  AMBIGUOUS_TOTP_FIELD_NAMES,
  AMBIGUOUS_USERNAME_FIELD_NAMES,
  CARD_BRAND_NAMES,
  CARD_CVV_NAMES,
  CARD_EXP_MONTH_NAMES,
  CARD_EXP_NAMES,
  CARD_EXP_SUBSTRING_VALUES,
  CARD_EXP_YEAR_NAMES,
  CARD_HOLDER_NAMES,
  CARD_HOLDER_SUBSTRING_VALUES,
  CARD_NUMBER_NAMES,
  CARD_NUMBER_SUBSTRING_VALUES,
  COMPREHENSIVE_NON_LOGIN_KEYWORDS,
  CREDIT_CARD_AUTOCOMPLETE_TOKENS,
  EXCLUDED_AUTOFILL_TYPES,
  EXCLUDED_LOGIN_TYPES,
  FIELD_IGNORE_LIST,
  IDENTITY_AUTOCOMPLETE_TOKENS,
  NEW_EMAIL_FIELD_KEYWORDS,
  PASSWORD_FIELD_EXCLUDE_LIST,
  PASSWORD_FIELD_NAME_TOKENS,
  RECOVERY_CODE_FIELD_NAMES,
  SEARCH_FIELD_NAMES,
  STRONG_LOGIN_HEADING_KEYWORDS,
  STRONG_NON_LOGIN_KEYWORDS,
  TOTP_FIELD_NAMES,
  TOTP_FIELD_TYPES,
  UNAMBIGUOUS_USERNAME_FIELD_NAMES,
  UPDATE_PASSWORD_KEYWORDS,
  USERNAME_FIELD_NAMES,
  USERNAME_FIELD_TYPES,
} from "./constants"

export type QualifiedFieldKind = "login" | "new-password" | "totp" | "card" | "identity"

interface FieldKeywords {
  tokens: Set<string>
  joined: string
}

const keywordCache = new WeakMap<CollectedField, FieldKeywords>()

function tokenizeValue(value: string, target: Set<string>): void {
  if (!value) return
  const lower = value.toLowerCase()
  target.add(lower)
  const noHyphen = lower.replace(/-/g, "")
  for (const part of noHyphen.split(/[^\p{L}\d]+/gu)) {
    if (part) target.add(part)
  }
  const noSpace = lower.replace(/\s+/g, "")
  for (const part of noSpace.split(/[^\p{L}\d]+/gu)) {
    if (part) target.add(part)
  }
}

function getFieldKeywords(field: CollectedField): FieldKeywords {
  const cached = keywordCache.get(field)
  if (cached) return cached

  const tokens = new Set<string>()
  const sources = [
    field.htmlId,
    field.htmlName,
    field.htmlClass,
    field.type,
    field.title,
    field.placeholder,
    field.autoCompleteType,
    field.dataSetValues,
    field.labelData,
    field.labelAria,
    field.labelLeft,
    field.labelRight,
    field.labelTag,
    field.labelTop,
    field.ariaDescribedBy,
  ]
  for (const src of sources) {
    if (src) tokenizeValue(src, tokens)
  }
  const result: FieldKeywords = { tokens, joined: Array.from(tokens).join(",") }
  keywordCache.set(field, result)
  return result
}

export function fieldContainsKeyword(
  field: CollectedField,
  keywords: readonly string[],
  mode: "within" | "token" = "within",
): boolean {
  const kw = getFieldKeywords(field)
  for (const raw of keywords) {
    const clean = raw.toLowerCase().replace(/-/g, "")
    if (mode === "token") {
      if (kw.tokens.has(clean)) return true
    } else if (kw.joined.includes(clean)) {
      return true
    }
  }
  return false
}

export function autoCompleteIncludes(autoCompleteType: string, token: string): boolean {
  if (!autoCompleteType) return false
  const parts = autoCompleteType.trim().toLowerCase().split(/\s+/)
  return parts.includes(token.toLowerCase())
}

function isIgnoredField(field: CollectedField): boolean {
  const attrs = [field.htmlId, field.htmlName, field.placeholder]
  for (const attr of attrs) {
    const clean = attr.toLowerCase().replace(/[\s_-]/g, "")
    if (!clean) continue
    if (FIELD_IGNORE_LIST.some((ignored) => clean.includes(ignored))) return true
  }
  return false
}

export function isSearchField(field: CollectedField): boolean {
  if (field.type === "search") return true
  const sources = [field.htmlName, field.htmlId, field.placeholder]
  for (const src of sources) {
    if (!src) continue
    const tokens = src
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z]+/)
    if (tokens.some((tok) => (SEARCH_FIELD_NAMES as readonly string[]).includes(tok))) {
      return true
    }
  }
  return false
}

export function isLikePasswordField(field: CollectedField): boolean {
  if (field.type !== "text") return false
  if (
    autoCompleteIncludes(field.autoCompleteType, "current-password") ||
    autoCompleteIncludes(field.autoCompleteType, "new-password")
  ) {
    return true
  }
  const attrs = [field.htmlId, field.htmlName, field.placeholder, field.labelAria, field.labelTag, field.labelTop]
  for (const attr of attrs) {
    const clean = attr.toLowerCase().replace(/[\s_-]/g, "")
    if (!clean) continue
    if (PASSWORD_FIELD_EXCLUDE_LIST.some((ex) => clean.includes(ex.replace(/[\s_-]/g, "")))) {
      continue
    }
    if (PASSWORD_FIELD_NAME_TOKENS.some((tok) => clean.includes(tok))) return true
  }
  return false
}

export function isPasswordField(field: CollectedField): boolean {
  return field.type === "password" || isLikePasswordField(field)
}

export function isNewPasswordField(field: CollectedField): boolean {
  if (!isPasswordField(field)) return false
  if (autoCompleteIncludes(field.autoCompleteType, "current-password")) return false
  if (autoCompleteIncludes(field.autoCompleteType, "new-password")) return true
  return fieldContainsKeyword(field, ACCOUNT_CREATION_KEYWORDS, "within")
}

export function isUpdateCurrentPasswordField(field: CollectedField): boolean {
  if (!isPasswordField(field)) return false
  if (autoCompleteIncludes(field.autoCompleteType, "new-password")) return false
  return fieldContainsKeyword(field, UPDATE_PASSWORD_KEYWORDS, "within")
}

export function isTotpField(field: CollectedField): boolean {
  if (field.type === "password" || !TOTP_FIELD_TYPES.has(field.type)) return false
  if (fieldContainsKeyword(field, RECOVERY_CODE_FIELD_NAMES, "within")) return false
  if (autoCompleteIncludes(field.autoCompleteType, "one-time-code")) return true
  if (fieldContainsKeyword(field, TOTP_FIELD_NAMES, "within")) return true
  if (fieldContainsKeyword(field, ABBREVIATED_TOTP_FIELD_NAMES, "token")) return true
  return false
}

export function isMaybeTotpField(field: CollectedField): boolean {
  if (field.type === "password" || !TOTP_FIELD_TYPES.has(field.type)) return false
  if (fieldContainsKeyword(field, RECOVERY_CODE_FIELD_NAMES, "within")) return false
  return fieldContainsKeyword(field, AMBIGUOUS_TOTP_FIELD_NAMES, "token")
}

export function isUsernameField(field: CollectedField, allowAmbiguous = true): boolean {
  if (!USERNAME_FIELD_TYPES.has(field.type)) return false
  if (isSearchField(field) || isIgnoredField(field) || isTotpField(field)) return false
  if (fieldContainsKeyword(field, NEW_EMAIL_FIELD_KEYWORDS, "within")) return false
  if (
    autoCompleteIncludes(field.autoCompleteType, "username") ||
    autoCompleteIncludes(field.autoCompleteType, "email") ||
    autoCompleteIncludes(field.autoCompleteType, "webauthn")
  ) {
    return true
  }
  if (field.type === "email") return true
  if (fieldContainsKeyword(field, UNAMBIGUOUS_USERNAME_FIELD_NAMES, "within")) return true
  if (allowAmbiguous && fieldContainsKeyword(field, AMBIGUOUS_USERNAME_FIELD_NAMES, "within")) return true
  return false
}

function normalizeAttr(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "")
}

export function matchCardOrIdentityAttr(
  field: CollectedField,
  exactOptions: readonly string[],
  substringOptions: readonly string[] = [],
  attrOrder?: readonly (keyof CollectedField)[],
): boolean {
  const attrs: readonly (keyof CollectedField)[] = attrOrder ?? [
    "autoCompleteType",
    "dataStripe",
    "htmlName",
    "htmlId",
    "title",
    "labelTag",
    "placeholder",
    "labelLeft",
    "labelTop",
    "dataRecurly",
  ]
  const exactNorm = exactOptions.map(normalizeAttr)
  const subNorm = substringOptions.map(normalizeAttr)

  for (const key of attrs) {
    const raw = field[key]
    if (typeof raw !== "string" || !raw) continue
    if (key === "autoCompleteType") {
      for (const token of raw.toLowerCase().split(/\s+/)) {
        const nt = normalizeAttr(token)
        if (exactNorm.includes(nt) || subNorm.some((s) => s && nt.includes(s))) return true
      }
      continue
    }
    const norm = normalizeAttr(raw)
    if (!norm) continue
    if (exactNorm.includes(norm)) return true
    if (subNorm.some((s) => s && norm.includes(s))) return true
  }
  return false
}

export function isCardNumberField(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type) || isPasswordField(field)) return false
  return matchCardOrIdentityAttr(field, CARD_NUMBER_NAMES, CARD_NUMBER_SUBSTRING_VALUES)
}

export function isCardCvvField(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type)) return false
  return matchCardOrIdentityAttr(field, CARD_CVV_NAMES, CARD_CVV_NAMES)
}

export function isCardExpField(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type)) return false
  return matchCardOrIdentityAttr(field, CARD_EXP_NAMES, CARD_EXP_SUBSTRING_VALUES)
}

export function isCardExpMonthField(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type)) return false
  return matchCardOrIdentityAttr(field, CARD_EXP_MONTH_NAMES, [])
}

export function isCardExpYearField(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type)) return false
  return matchCardOrIdentityAttr(field, CARD_EXP_YEAR_NAMES, [])
}

export function isCardHolderField(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type) || isPasswordField(field)) return false
  if (matchCardOrIdentityAttr(field, CARD_HOLDER_NAMES, CARD_HOLDER_SUBSTRING_VALUES)) return true
  const combined = `${field.htmlName} ${field.htmlId}`.toLowerCase()
  return combined.includes("card") && combined.includes("name")
}

export function isCardBrandField(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type)) return false
  return matchCardOrIdentityAttr(field, CARD_BRAND_NAMES, [])
}

export function isFieldForCreditCardForm(field: CollectedField, details: CollectedPageDetails): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type) || isPasswordField(field)) return false
  if (CREDIT_CARD_AUTOCOMPLETE_TOKENS.some((tok) => autoCompleteIncludes(field.autoCompleteType, tok))) {
    return true
  }

  const scope = details.fields.filter((f) => f.formOpid === field.formOpid)
  const cardNumCount = scope.filter((f) => isCardNumberField(f) && !matchCardOrIdentityAttr(f, CARD_HOLDER_SUBSTRING_VALUES, CARD_HOLDER_SUBSTRING_VALUES)).length
  const cvvCount = scope.filter((f) => isCardCvvField(f) && !isCardNumberField(f)).length

  if (cardNumCount === 1 && cvvCount === 1) {
    return (
      isCardNumberField(field) ||
      isCardCvvField(field) ||
      isCardExpField(field) ||
      isCardExpMonthField(field) ||
      isCardExpYearField(field) ||
      isCardHolderField(field) ||
      isCardBrandField(field)
    )
  }
  return false
}

export function isFieldForIdentityForm(field: CollectedField): boolean {
  if (EXCLUDED_AUTOFILL_TYPES.has(field.type) || isPasswordField(field) || !field.viewable) return false
  if (
    autoCompleteIncludes(field.autoCompleteType, "current-password") ||
    autoCompleteIncludes(field.autoCompleteType, "new-password")
  ) {
    return false
  }
  if (IDENTITY_AUTOCOMPLETE_TOKENS.some((tok) => autoCompleteIncludes(field.autoCompleteType, tok))) {
    return true
  }
  return fieldContainsKeyword(field, NEW_EMAIL_FIELD_KEYWORDS, "within")
}

function classifyAmbiguousNonLogin(field: CollectedField, form?: CollectedForm): boolean {
  if (fieldContainsKeyword(field, STRONG_NON_LOGIN_KEYWORDS, "within")) return true
  if (form) {
    for (const heading of form.ancestorHeadings) {
      const h = heading.toLowerCase()
      if (STRONG_LOGIN_HEADING_KEYWORDS.some((kw) => h.includes(kw))) return false
      if (COMPREHENSIVE_NON_LOGIN_KEYWORDS.some((kw) => h.includes(kw))) return true
    }
    const formText = `${form.htmlId} ${form.htmlName} ${form.htmlClass} ${form.htmlAction}`.toLowerCase()
    if (COMPREHENSIVE_NON_LOGIN_KEYWORDS.some((kw) => formText.includes(kw))) return true
  }
  return false
}

/**
 * Classifies a focused/candidate field for the single Shadow DOM inline autofill icon.
 * Returns `null` for non-fillable inputs (search, hidden, captcha, newsletter, disabled, etc.).
 */
export function qualifyFieldForInlineIcon(
  field: CollectedField,
  details: CollectedPageDetails,
): QualifiedFieldKind | null {
  if (field.disabled || field.readOnly || field.ariaDisabled || field.ariaHidden) return null
  if (field.tagName === "select" || field.tagName === "textarea") return null
  if (EXCLUDED_LOGIN_TYPES.has(field.type)) return null
  if (isSearchField(field) || isIgnoredField(field)) return null

  if (isTotpField(field)) return "totp"

  if (isNewPasswordField(field)) return "new-password"
  if (isPasswordField(field)) return "login"

  if (isFieldForCreditCardForm(field, details)) return "card"

  const form = field.formOpid ? details.forms.get(field.formOpid) : undefined
  const scope = details.fields.filter((f) => f.formOpid === field.formOpid && f.viewable)
  const hasPasswordInPage = details.fields.some((f) => isPasswordField(f) && f.viewable)
  const hasPasswordInScope = scope.some((f) => isPasswordField(f))

  if (hasPasswordInScope && USERNAME_FIELD_TYPES.has(field.type)) {
    if (isUsernameField(field, true)) return "login"
    const pwIndex = scope.findIndex((f) => isPasswordField(f))
    const myIndex = scope.indexOf(field)
    if (myIndex >= 0 && pwIndex > myIndex) return "login"
  }

  // Multi-step login (Step 1: username/email only, no password visible yet)
  if (!hasPasswordInPage && isUsernameField(field, true)) {
    if (!classifyAmbiguousNonLogin(field, form)) return "login"
  }

  // Ambiguous OTP / PIN input only when no password field is present
  if (!hasPasswordInPage && isMaybeTotpField(field) && field.maxLength <= 8) {
    return "totp"
  }

  if (isFieldForIdentityForm(field)) return "identity"

  return null
}

/**
 * Finds the best username field paired with a given password field (same `<form>`,
 * or DOM-preceding field in formless SPAs).
 */
export function findPairedUsernameField(
  passwordField: CollectedField,
  details: CollectedPageDetails,
): CollectedField | null {
  const hasAnyForms = details.forms.size > 0
  const candidates = details.fields.filter((f) => {
    if (f.opid === passwordField.opid || f.disabled || f.readOnly) return false
    if (!USERNAME_FIELD_TYPES.has(f.type)) return false
    if (isSearchField(f) || isIgnoredField(f) || isTotpField(f)) return false
    if (f.elementNumber >= passwordField.elementNumber) return false
    if (passwordField.formOpid) return f.formOpid === passwordField.formOpid
    return !hasAnyForms || isUsernameField(f, true)
  })

  if (candidates.length === 0) return null
  // Prefer explicit username/email match closest before the password input
  const explicit = candidates.filter((c) => isUsernameField(c, true))
  if (explicit.length > 0) return explicit[explicit.length - 1]!
  return candidates[candidates.length - 1]!
}
