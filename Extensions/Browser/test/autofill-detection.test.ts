import { beforeEach, describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { collectPageDetails } from "../src/autofill/collector"
import { fillPageWithPayload, formatCombinedExpiry } from "../src/autofill/filler"
import { computeInlineIconRect } from "../src/autofill/overlay-host"
import { qualifyFieldForInlineIcon } from "../src/autofill/qualifier"

function mountHtml(html: string) {
  const win = new Window({ url: "https://example.com/login" })
  win.document.body.innerHTML = html
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    Node: win.Node,
    NodeFilter: win.NodeFilter,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    HTMLSelectElement: win.HTMLSelectElement,
    HTMLFormElement: win.HTMLFormElement,
    ShadowRoot: win.ShadowRoot,
    Event: win.Event,
    InputEvent: win.InputEvent,
    KeyboardEvent: win.KeyboardEvent,
    CSS: { escape: (s: string) => s },
  })
  return win
}

describe("autofill detection & filler (Bitwarden port)", () => {
  beforeEach(() => {
    mountHtml("")
  })

  test("classifies login form, fills username & password, and writes ZERO DOM attributes", () => {
    mountHtml(`
      <form id="login-form">
        <label for="u">Email</label>
        <input id="u" name="email" type="email" />
        <label for="p">Password</label>
        <input id="p" name="password" type="password" />
      </form>
    `)
    const userEl = document.getElementById("u") as HTMLInputElement
    const passEl = document.getElementById("p") as HTMLInputElement
    const details = collectPageDetails()

    expect(qualifyFieldForInlineIcon(details.fieldByElement.get(userEl)!, details)).toBe("login")
    expect(qualifyFieldForInlineIcon(details.fieldByElement.get(passEl)!, details)).toBe("login")

    // Zero injected attributes on host inputs
    expect(userEl.attributes.length).toBe(3)
    expect(passEl.attributes.length).toBe(3)

    const filled = fillPageWithPayload(
      { type: "LOGIN", title: "Example", username: "alice@example.com", password: "SuperSecretPassword!" },
      details,
    )
    expect(filled).toBe(2)
    expect(userEl.value).toBe("alice@example.com")
    expect(passEl.value).toBe("SuperSecretPassword!")
  })

  test("disqualifies search & newsletter inputs while detecting multi-step sign-in", () => {
    mountHtml(`
      <input id="search" type="text" placeholder="Search site..." />
      <section>
        <h2>Subscribe to our newsletter</h2>
        <form id="news">
          <input id="news-email" type="email" name="email" />
        </form>
      </section>
      <section>
        <h2>Sign in</h2>
        <form id="signin">
          <input id="step1" type="email" name="email" />
        </form>
      </section>
    `)
    const details = collectPageDetails()
    expect(qualifyFieldForInlineIcon(details.fieldByElement.get(document.getElementById("search") as HTMLInputElement)!, details)).toBeNull()
    expect(qualifyFieldForInlineIcon(details.fieldByElement.get(document.getElementById("news-email") as HTMLInputElement)!, details)).toBeNull()
    expect(qualifyFieldForInlineIcon(details.fieldByElement.get(document.getElementById("step1") as HTMLInputElement)!, details)).toBe("login")
  })

  test("classifies new-password registration fields for inline password generator", () => {
    mountHtml(`
      <form>
        <input id="reg-pw" type="password" autocomplete="new-password" />
      </form>
    `)
    const details = collectPageDetails()
    expect(qualifyFieldForInlineIcon(details.fieldByElement.get(document.getElementById("reg-pw") as HTMLInputElement)!, details)).toBe("new-password")
  })

  test("distributes TOTP code across 6 segmented single-character OTP boxes", () => {
    mountHtml(`
      <form>
        <input id="d0" autocomplete="one-time-code" maxlength="1" />
        <input id="d1" name="otp-1" maxlength="1" />
        <input id="d2" name="otp-2" maxlength="1" />
        <input id="d3" name="otp-3" maxlength="1" />
        <input id="d4" name="otp-4" maxlength="1" />
        <input id="d5" name="otp-5" maxlength="1" />
      </form>
    `)
    const details = collectPageDetails()
    const filled = fillPageWithPayload(
      { type: "LOGIN", title: "2FA", totpCode: "482910" },
      details,
    )
    expect(filled).toBe(6)
    expect(["d0", "d1", "d2", "d3", "d4", "d5"].map((id) => (document.getElementById(id) as HTMLInputElement).value).join("")).toBe("482910")
  })

  test("detects & fills credit card forms including localized combined expiry", () => {
    mountHtml(`
      <form>
        <input id="cc-name" autocomplete="cc-name" />
        <input id="cc-num" name="cardnumber" />
        <input id="cc-exp" name="expiration" placeholder="MM / YYYY" />
        <input id="cc-cvv" name="cvc" />
      </form>
    `)
    const details = collectPageDetails()
    expect(qualifyFieldForInlineIcon(details.fieldByElement.get(document.getElementById("cc-num") as HTMLInputElement)!, details)).toBe("card")
    expect(formatCombinedExpiry("07/29", details.fieldByElement.get(document.getElementById("cc-exp") as HTMLInputElement)!)).toBe("07/2029")

    const filled = fillPageWithPayload(
      {
        type: "CARD",
        title: "Visa",
        cardHolder: "Alice Smith",
        cardNumber: "4111111111111111",
        cardExp: "07/29",
        cardCvv: "123",
      },
      details,
    )
    expect(filled).toBe(4)
    expect((document.getElementById("cc-exp") as HTMLInputElement).value).toBe("07/2029")
  })

  test("computes inline icon rect avoiding native password reveal padding and trailing buttons", () => {
    const plain = computeInlineIconRect({ top: 100, left: 50, width: 300, height: 36 }, 8, 8)
    const withEyePad = computeInlineIconRect({ top: 100, left: 50, width: 300, height: 36 }, 38, 8)
    const withTrailingBtn = computeInlineIconRect({ top: 100, left: 50, width: 300, height: 36 }, 8, 8, 34, false)
    const rtlWithLeadingBtn = computeInlineIconRect({ top: 100, left: 50, width: 300, height: 36 }, 8, 8, 34, true)
    expect(withEyePad.left).toBeLessThan(plain.left)
    expect(withTrailingBtn.left).toBeLessThan(plain.left)
    expect(rtlWithLeadingBtn.left).toBeGreaterThan(50 + 34)
    expect(plain.size).toBeGreaterThanOrEqual(16)
  })
})
