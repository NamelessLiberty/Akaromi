import type { FillPayload } from "../lib/storage-types"
import type { CollectedField, CollectedPageDetails, FormFieldElement } from "./collector"
import {
  IDENTITY_FIELD_MATCHERS,
  ISO_COUNTRIES,
  ISO_STATES,
} from "./constants"
import {
  findPairedUsernameField,
  isCardBrandField,
  isCardCvvField,
  isCardExpField,
  isCardExpMonthField,
  isCardExpYearField,
  isCardHolderField,
  isCardNumberField,
  isMaybeTotpField,
  isNewPasswordField,
  isPasswordField,
  isTotpField,
  isUsernameField,
  matchCardOrIdentityAttr,
} from "./qualifier"

/**
 * React / Vue / Angular / Svelte-safe native prototype value setter + synthetic event chain.
 * Bypasses React's `_valueTracker` instance wrapper so controlled state always updates.
 */
export function setNativeValueAndDispatch(element: FormFieldElement, rawValue: string): void {
  if (element.disabled || ("readOnly" in element && element.readOnly)) return
  const maxLen = element.tagName === "SELECT" ? 999 : (element as HTMLInputElement | HTMLTextAreaElement).maxLength
  const value = maxLen > 0 && rawValue.length > maxLen ? rawValue.slice(0, maxLen) : rawValue

  try {
    element.focus()
  } catch {
    // Ignore non-interactive element errors
  }

  assignNativeValue(element, value)

  try {
    element.dispatchEvent(new Event("focus", { bubbles: true }))
  } catch {
    // ignore
  }
  try {
    element.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        inputType: "insertReplacementText",
        data: value,
      }),
    )
  } catch {
    try {
      element.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }))
    } catch {
      // ignore
    }
  }
  try {
    element.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }))
  } catch {
    // ignore
  }
}

function assignNativeValue(element: FormFieldElement, value: string): void {
  try {
    const valueSetter = Object.getOwnPropertyDescriptor(element, "value")?.set
    const prototype = Object.getPrototypeOf(element)
    const prototypeValueSetter = prototype ? Object.getOwnPropertyDescriptor(prototype, "value")?.set : undefined
    if (prototypeValueSetter && valueSetter !== prototypeValueSetter) {
      prototypeValueSetter.call(element, value)
      return
    }
    if (valueSetter) {
      valueSetter.call(element, value)
      return
    }
  } catch {
    // Fallback to direct assignment below
  }
  try {
    const fallbackProto =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : element instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(fallbackProto, "value")?.set
    if (setter) {
      setter.call(element, value)
      return
    }
  } catch {
    // Fallback below
  }
  element.value = value
}

export function formatCombinedExpiry(cardExp: string, field: CollectedField): string {
  const match = cardExp.trim().match(/^(\d{1,2})\D+(\d{2}|\d{4})$/)
  if (!match) return cardExp
  const monthNum = parseInt(match[1]!, 10)
  const rawYear = match[2]!
  const year2 = rawYear.length === 4 ? rawYear.slice(-2) : rawYear.padStart(2, "0")
  const year4 = rawYear.length === 2 ? `20${rawYear}` : rawYear
  const month2 = String(monthNum).padStart(2, "0")

  const hint = `${field.placeholder} ${field.labelTag} ${field.labelLeft} ${field.labelRight}`.toLowerCase()
  const delimiter = hint.includes("-") ? "-" : hint.includes(".") ? "." : hint.includes(" ") && !hint.includes("/") ? " " : "/"
  const wantsYear4 = /yyyy|åååå|jjjj|гггг|rrrr/.test(hint) || field.maxLength >= 7
  const yearFirst = /^(yy|yyyy|åå|jj|гг|rr)\s*[/\-.\s]\s*mm/.test(hint)
  const monthVal = month2

  return yearFirst
    ? `${wantsYear4 ? year4 : year2}${delimiter}${monthVal}`
    : `${monthVal}${delimiter}${wantsYear4 ? year4 : year2}`
}

function parseExpParts(cardExp: string): { month: number; year2: string; year4: string } | null {
  const match = cardExp.trim().match(/^(\d{1,2})\D+(\d{2}|\d{4})$/)
  if (!match) return null
  const month = parseInt(match[1]!, 10)
  if (month < 1 || month > 12) return null
  const y = match[2]!
  const year2 = y.length === 4 ? y.slice(-2) : y.padStart(2, "0")
  const year4 = y.length === 2 ? `20${y}` : y
  return { month, year2, year4 }
}

function fillSelectOption(el: HTMLSelectElement, candidates: readonly string[]): boolean {
  const lowered = candidates.map((c) => c.toLowerCase().trim()).filter(Boolean)
  for (const opt of Array.from(el.options)) {
    // Handle Angular "number:2026" style values
    const valRaw = opt.value.includes(":") ? opt.value.split(":").pop()! : opt.value
    const val = valRaw.toLowerCase().trim()
    const text = (opt.textContent ?? "").toLowerCase().trim()
    if (lowered.includes(val) || lowered.includes(text)) {
      setNativeValueAndDispatch(el, opt.value)
      return true
    }
  }
  return false
}

export function fillPageWithPayload(
  payload: FillPayload,
  details: CollectedPageDetails,
  focusedElement?: FormFieldElement | null,
): number {
  let filled = 0
  const focusedField = focusedElement ? details.fieldByElement.get(focusedElement) ?? null : null

  if (payload.type === "LOGIN") {
    const userVal = payload.username || payload.email || ""
    const passVal = payload.password || ""
    const totpVal = payload.totpCode || ""

    // Handle TOTP fields (including segmented 1-char multi-box OTP inputs)
    const totpFields = details.fields.filter(
      (f) => f.viewable && (isTotpField(f) || (focusedField?.opid === f.opid && isMaybeTotpField(f))),
    )
    if (totpVal && totpFields.length > 0) {
      if (totpFields.length === totpVal.length && totpFields.every((f) => f.maxLength === 1)) {
        totpFields.forEach((f, idx) => {
          setNativeValueAndDispatch(f.element, totpVal.charAt(idx))
          filled++
        })
      } else {
        setNativeValueAndDispatch(totpFields[0]!.element, totpVal)
        filled++
      }
      // If user explicitly targeted a TOTP input, fill TOTP only
      if (focusedField && (isTotpField(focusedField) || isMaybeTotpField(focusedField))) {
        return filled
      }
    }

    const allPasswordFields = details.fields.filter((f) => f.viewable && isPasswordField(f))
    const loginPasswordFields = allPasswordFields.filter((f) => !isNewPasswordField(f))
    const passwordFields = loginPasswordFields.length > 0 ? loginPasswordFields : allPasswordFields

    if (passwordFields.length > 0) {
      const targetPw =
        (focusedField && isPasswordField(focusedField) ? focusedField : null) ??
        (focusedField ? passwordFields.find((p) => p.formOpid === focusedField.formOpid) : null) ??
        passwordFields[0]!

      const pairedUser =
        findPairedUsernameField(targetPw, details) ??
        (focusedField && !isPasswordField(focusedField) && !isTotpField(focusedField) ? focusedField : null)

      if (pairedUser && userVal) {
        setNativeValueAndDispatch(pairedUser.element, userVal)
        filled++
      }
      if (passVal) {
        setNativeValueAndDispatch(targetPw.element, passVal)
        filled++
      }
    } else if (userVal) {
      // Multi-step Step 1: username/email only
      const userCandidates = details.fields.filter((f) => f.viewable && isUsernameField(f, true))
      const targetUser = (focusedField && isUsernameField(focusedField, true) ? focusedField : null) ?? userCandidates[0] ?? focusedField
      if (targetUser) {
        setNativeValueAndDispatch(targetUser.element, userVal)
        filled++
      }
    }
  } else if (payload.type === "CARD") {
    const exp = payload.cardExp ? parseExpParts(payload.cardExp) : null
    for (const f of details.fields) {
      if (!f.viewable || f.disabled || f.readOnly) continue
      if (isCardNumberField(f) && payload.cardNumber) {
        setNativeValueAndDispatch(f.element, payload.cardNumber)
        filled++
      } else if (isCardCvvField(f) && payload.cardCvv) {
        setNativeValueAndDispatch(f.element, payload.cardCvv)
        filled++
      } else if (isCardExpMonthField(f) && exp) {
        const mStr = String(exp.month)
        const mPad = mStr.padStart(2, "0")
        if (f.element instanceof HTMLSelectElement) {
          if (fillSelectOption(f.element, [mPad, mStr])) filled++
        } else {
          const hint = `${f.htmlName} ${f.htmlId} ${f.placeholder}`.toLowerCase()
          setNativeValueAndDispatch(f.element, f.maxLength === 2 || hint.includes("mm") ? mPad : mStr)
          filled++
        }
      } else if (isCardExpYearField(f) && exp) {
        if (f.element instanceof HTMLSelectElement) {
          if (fillSelectOption(f.element, [exp.year4, exp.year2])) filled++
        } else {
          const hint = `${f.htmlName} ${f.htmlId} ${f.placeholder}`.toLowerCase()
          setNativeValueAndDispatch(f.element, f.maxLength === 4 || hint.includes("yyyy") ? exp.year4 : exp.year2)
          filled++
        }
      } else if (isCardExpField(f) && payload.cardExp) {
        setNativeValueAndDispatch(f.element, formatCombinedExpiry(payload.cardExp, f))
        filled++
      } else if (isCardHolderField(f) && payload.cardHolder) {
        setNativeValueAndDispatch(f.element, payload.cardHolder)
        filled++
      } else if (isCardBrandField(f) && payload.brand) {
        if (f.element instanceof HTMLSelectElement) {
          if (fillSelectOption(f.element, [payload.brand])) filled++
        } else {
          setNativeValueAndDispatch(f.element, payload.brand)
          filled++
        }
      }
    }
  } else if (payload.type === "IDENTITY") {
    const parts = (payload.fullName ?? "").trim().split(/\s+/)
    const firstName = parts[0] ?? ""
    const lastName = parts.length > 1 ? parts.slice(1).join(" ") : ""

    for (const f of details.fields) {
      if (!f.viewable || f.disabled || f.readOnly) continue
      if (payload.email && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.email, [])) {
        setNativeValueAndDispatch(f.element, payload.email)
        filled++
      } else if (firstName && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.firstName, IDENTITY_FIELD_MATCHERS.firstName)) {
        setNativeValueAndDispatch(f.element, firstName)
        filled++
      } else if (lastName && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.lastName, IDENTITY_FIELD_MATCHERS.lastName)) {
        setNativeValueAndDispatch(f.element, lastName)
        filled++
      } else if (payload.fullName && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.fullName, IDENTITY_FIELD_MATCHERS.fullNameSubstring)) {
        setNativeValueAndDispatch(f.element, payload.fullName)
        filled++
      } else if (payload.phone && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.phone, [])) {
        setNativeValueAndDispatch(f.element, payload.phone)
        filled++
      } else if (payload.company && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.company, [])) {
        setNativeValueAndDispatch(f.element, payload.company)
        filled++
      } else if (payload.address && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.address, IDENTITY_FIELD_MATCHERS.addressSubstring)) {
        setNativeValueAndDispatch(f.element, payload.address)
        filled++
      } else if (payload.address && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.postalCode, [])) {
        const zip = payload.address.match(/\b\d{4,10}(?:-\d{4})?\b/)?.[0]
        if (zip) {
          setNativeValueAndDispatch(f.element, zip)
          filled++
        }
      } else if (payload.address && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.state, [])) {
        const lowerAddr = payload.address.toLowerCase()
        const hit = Object.entries(ISO_STATES).find(([name, code]) => lowerAddr.includes(name) || new RegExp(`\\b${code.toLowerCase()}\\b`).test(lowerAddr))
        if (hit) {
          if (f.element instanceof HTMLSelectElement) {
            if (fillSelectOption(f.element, [hit[1], hit[0]])) filled++
          } else {
            setNativeValueAndDispatch(f.element, f.maxLength === 2 ? hit[1] : hit[0])
            filled++
          }
        }
      } else if (payload.address && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.country, [])) {
        const lowerAddr = payload.address.toLowerCase()
        const hit = Object.entries(ISO_COUNTRIES).find(([name]) => lowerAddr.includes(name))
        if (hit) {
          if (f.element instanceof HTMLSelectElement) {
            if (fillSelectOption(f.element, [hit[1], hit[0]])) filled++
          } else {
            setNativeValueAndDispatch(f.element, f.maxLength === 2 ? hit[1] : hit[0])
            filled++
          }
        }
      } else if (payload.idNumber && matchCardOrIdentityAttr(f, IDENTITY_FIELD_MATCHERS.idNumber, [])) {
        setNativeValueAndDispatch(f.element, payload.idNumber)
        filled++
      }
    }
  }

  // Custom field matching by exact name / label / id
  if (payload.customFields?.length) {
    for (const cf of payload.customFields) {
      if (!cf.name || !cf.value) continue
      const target = cf.name.toLowerCase().trim()
      const field = details.fields.find(
        (f) =>
          f.viewable &&
          (f.htmlName.toLowerCase() === target ||
            f.htmlId.toLowerCase() === target ||
            f.labelTag.toLowerCase() === target ||
            f.ariaLabel.toLowerCase() === target),
      )
      if (field) {
        setNativeValueAndDispatch(field.element, cf.value)
        filled++
      }
    }
  }

  return filled
}

/**
 * Fills a newly generated password into the focused `new-password` field AND any
 * matching confirm-password field inside the same form / container.
 */
export function fillGeneratedPassword(
  password: string,
  targetField: CollectedField,
  details: CollectedPageDetails,
): number {
  let count = 0
  setNativeValueAndDispatch(targetField.element, password)
  count++

  const confirm = details.fields.find(
    (f) =>
      f.opid !== targetField.opid &&
      f.formOpid === targetField.formOpid &&
      f.viewable &&
      isPasswordField(f) &&
      f.elementNumber > targetField.elementNumber,
  )
  if (confirm && !confirm.value) {
    setNativeValueAndDispatch(confirm.element, password)
    count++
  }
  return count
}
