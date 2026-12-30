# Akaromi Browser Extension

Zero-knowledge end-to-end encrypted WebExtension for **Akaromi**, built with **WXT**, **React 19**, **Hephaestus** (all 10 themes and 52 locales including RTL), and **Eleuthia** authentication.

## Features

- **1:1 Akaromi Web Parity**: Personal & shared vaults, nested folders, roles/invites/key rotation, all 5 item types (`LOGIN`, `NOTE`, `CARD`, `KEY`, `IDENTITY`), custom fields, TOTP codes, all 5 generators (`Password`, `Passphrase`, `Base64`, `RSA Key`, `SSH Key`), all 6 security reports (including breach check), import/export, and unified Eleuthia + Akaromi `SettingsSheet`.
- **Extension Settings Tab**: Integrated directly into Akaromi's section of `SettingsSheet` for autofill toggles, passkey interception, TOTP auto-copy, clipboard auto-clear, badge counter, excluded domains, Server URL switcher, and offline encrypted cache management.
- **Bitwarden-Grade Autofill & Strict Zero-DOM-Pollution Overlay**:
  - 16-attribute tokenization, 6 label sources, Login/Card/Identity/TOTP detection, multi-step & formless SPAs, segmented OTP inputs, open/closed Shadow DOM piercing, and React/Vue/Angular native value setters.
  - **Only a single closed Shadow DOM host** (`popover="manual"` Top Layer) is mounted while a qualified input is focused — zero page save banners, zero `data-*` attributes, zero injected classes.
- **FIDO2 / WebAuthn Passkeys**: Full ES256 CTAP2 canonical CBOR `COSE_Key` + ASN.1 DER signing, Related Origin Requests (`/.well-known/webauthn`), hardware security key transport pre-filtering, separate confirmation/unlock window, and focus-restored native browser/OS fallback.
- **Dedicated Separate Windows**: Webpage-triggered Unlock, Passkey ceremonies, and Form-Submit Save/Update prompts each open in their own centered popup window.
- **Offline Zero-Knowledge Cache**: Encrypted vault blobs are cached in `browser.storage.local` so unlocking, reading, and autofilling still work offline when the self-hosted server is unreachable.
- **Responsive Across All Surfaces**: Toolbar Popup, Browser Side Panel (Chrome `side_panel` / Firefox `sidebar_action`), and Full-Tab Pop-out (`AppSidebar` + `DualPaneLayout`).

## Development & Build

```bash
# Regenerate rescaled icons from Akaromi/Next/public/logo.png
bun run icons:generate

# Dev mode
bun run dev           # Chrome
bun run dev:firefox   # Firefox (akaromi@namelessliberty)
bun run dev:safari    # Safari

# Production builds
bun run build:all     # Builds Chrome, Firefox, and Safari bundles
bun run zip:all       # Packages store-ready zips

# Typecheck & tests
bun run check-types
bun test
```

## Safari Conversion (macOS)

After building with `bun run build:safari`, convert `.output/safari-mv3` into an Xcode Safari Web Extension wrapper on macOS:

```bash
bun run safari:convert
```
