import type { CollectedPageDetails } from "./collector"
import { SUBMIT_CHANGE_PASSWORD_BUTTON_NAMES, SUBMIT_LOGIN_BUTTON_NAMES } from "./constants"
import { findPairedUsernameField, isNewPasswordField, isPasswordField, isUsernameField } from "./qualifier"

export interface CapturedCredential {
  url: string
  origin: string
  hostname: string
  username: string
  password: string
  isPasswordChange: boolean
}

function isLikelySubmitButton(el: Element): boolean {
  const tag = el.tagName
  if (tag !== "BUTTON" && tag !== "INPUT" && tag !== "A") return false
  if (el instanceof HTMLInputElement && el.type !== "submit" && el.type !== "button") return false
  if (el.getAttribute("type") === "submit") return true
  const raw = `${el.textContent ?? ""} ${el.getAttribute("value") ?? ""} ${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${el.id} ${el.getAttribute("name") ?? ""}`
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
  return (
    SUBMIT_LOGIN_BUTTON_NAMES.some((k) => raw.includes(k)) ||
    SUBMIT_CHANGE_PASSWORD_BUTTON_NAMES.some((k) => raw.includes(k))
  )
}

export function extractCredentialFromDetails(
  details: CollectedPageDetails,
  formEl?: HTMLFormElement | null,
): CapturedCredential | null {
  const passwordFields = details.fields.filter((f) => {
    if (!isPasswordField(f) || !f.value) return false
    if (formEl) return f.element.form === formEl
    return true
  })

  if (passwordFields.length === 0) return null

  const newPwFields = passwordFields.filter((f) => isNewPasswordField(f))
  const chosenPw = newPwFields[0] ?? passwordFields[passwordFields.length - 1]!
  const pairedUser = findPairedUsernameField(chosenPw, details)

  let username = pairedUser?.value?.trim() ?? ""
  if (!username) {
    const anyUser = details.fields.find((f) => isUsernameField(f, true) && f.value.trim())
    if (anyUser) username = anyUser.value.trim()
  }

  let origin = ""
  let hostname = ""
  try {
    const u = new URL(window.location.href)
    origin = u.origin
    hostname = u.hostname.replace(/^www\./i, "")
  } catch {
    return null
  }

  return {
    url: window.location.href,
    origin,
    hostname,
    username,
    password: chosenPw.value,
    isPasswordChange: newPwFields.length > 0 || passwordFields.length >= 2,
  }
}

export function installFormSubmitCapture(
  getDetails: () => CollectedPageDetails,
  onCapture: (draft: CapturedCredential) => void,
): () => void {
  let lastSig = ""
  let lastAt = 0

  const emitOnce = (draft: CapturedCredential | null) => {
    if (!draft || !draft.password) return
    const sig = `${draft.origin}|${draft.username}|${draft.password}`
    if (sig === lastSig && Date.now() - lastAt < 4000) return
    lastSig = sig
    lastAt = Date.now()
    onCapture(draft)
  }

  const onSubmit = (e: Event) => {
    const formEl = e.target instanceof HTMLFormElement ? e.target : null
    emitOnce(extractCredentialFromDetails(getDetails(), formEl))
  }

  const onClick = (e: MouseEvent) => {
    if (!e.isTrusted) return
    const target = e.target as Element | null
    const btn = target?.closest?.("button, input[type='submit'], input[type='button'], a")
    if (btn && isLikelySubmitButton(btn)) {
      const formEl = btn.closest("form")
      emitOnce(extractCredentialFromDetails(getDetails(), formEl))
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.key !== "Enter") return
    const target = e.target
    if (target instanceof HTMLInputElement && target.type === "password" && target.value) {
      emitOnce(extractCredentialFromDetails(getDetails(), target.form))
    }
  }

  document.addEventListener("submit", onSubmit, true)
  document.addEventListener("click", onClick, true)
  document.addEventListener("keydown", onKeyDown, true)

  return () => {
    document.removeEventListener("submit", onSubmit, true)
    document.removeEventListener("click", onClick, true)
    document.removeEventListener("keydown", onKeyDown, true)
  }
}
