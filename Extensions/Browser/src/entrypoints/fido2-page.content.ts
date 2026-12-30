// Main-World WebAuthn / FIDO2 Page Script
// Overrides navigator.credentials.create & .get and constructs prototype-patched PublicKeyCredential instances.

const CHANNEL_PAGE = "AKAROMI_FIDO2_PAGE"
const CHANNEL_CONTENT = "AKAROMI_FIDO2_CONTENT"

function bufferSourceToBase64Url(input: BufferSource | null | undefined): string {
  if (!input) return ""
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function base64UrlToArrayBuffer(b64u: string): ArrayBuffer {
  if (!b64u) return new ArrayBuffer(0)
  const norm = b64u.replace(/-/g, "+").replace(/_/g, "/")
  const padded = norm + "==".slice(0, (4 - (norm.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

function mapDescriptors(
  list?: ReadonlyArray<PublicKeyCredentialDescriptor>,
): Array<{ id: string; type: "public-key"; transports?: string[] }> | undefined {
  if (!list) return undefined
  return list.map((d) => ({
    id: bufferSourceToBase64Url(d.id),
    type: "public-key" as const,
    ...(d.transports ? { transports: Array.from(d.transports) } : {}),
  }))
}

async function waitForFocus(signal?: AbortSignal): Promise<void> {
  if (document.hasFocus()) return
  await new Promise<void>((resolve, reject) => {
    let done = false
    const finish = (err?: Error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(hardTimer)
      window.removeEventListener("focus", onFocus)
      signal?.removeEventListener("abort", onAbort)
      if (err) reject(err)
      else resolve()
    }
    const onFocus = () => finish()
    const onAbort = () => finish(new DOMException("The operation was aborted.", "AbortError"))
    const timer = setTimeout(() => finish(), 500)
    const hardTimer = setTimeout(() => finish(new DOMException("Timed out waiting for focus.", "AbortError")), 5 * 60 * 1000)
    window.addEventListener("focus", onFocus, { once: true })
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

function requestViaMessageChannel(
  kind: "create" | "get",
  params: unknown,
  fallbackSupported: boolean,
  signal?: AbortSignal,
): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; fallback?: true; errorName?: string; errorMessage?: string }> {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    let settled = false

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort)
      channel.port1.close()
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      try {
        channel.port1.postMessage({ type: "abort", requestId })
      } catch {
        // ignore
      }
      cleanup()
      resolve({ ok: false, errorName: "AbortError", errorMessage: "The operation was aborted." })
    }

    channel.port1.onmessage = (event) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(event.data)
    }

    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener("abort", onAbort, { once: true })

    window.postMessage(
      { source: CHANNEL_PAGE, kind, requestId, params, fallbackSupported },
      window.location.origin,
      [channel.port2],
    )
  })
}

function buildAttestationCredential(result: Record<string, unknown>): PublicKeyCredential {
  const credentialId = String(result.credentialId ?? "")
  const clientDataJSON = String(result.clientDataJSON ?? "")
  const attestationObject = String(result.attestationObject ?? "")
  const authData = String(result.authData ?? "")
  const publicKey = String(result.publicKey ?? "")
  const publicKeyAlgorithm = Number(result.publicKeyAlgorithm ?? -7)
  const transports = Array.isArray(result.transports) ? (result.transports as string[]) : ["internal", "hybrid"]
  const extensions = (result.extensions ?? {}) as Record<string, unknown>

  const response = {
    clientDataJSON: base64UrlToArrayBuffer(clientDataJSON),
    attestationObject: base64UrlToArrayBuffer(attestationObject),
    getAuthenticatorData: () => base64UrlToArrayBuffer(authData),
    getPublicKey: () => base64UrlToArrayBuffer(publicKey),
    getPublicKeyAlgorithm: () => publicKeyAlgorithm,
    getTransports: () => [...transports],
  }
  if (typeof AuthenticatorAttestationResponse !== "undefined") {
    Object.setPrototypeOf(response, AuthenticatorAttestationResponse.prototype)
  }

  const credential = {
    id: credentialId,
    rawId: base64UrlToArrayBuffer(credentialId),
    type: "public-key",
    authenticatorAttachment: "platform",
    response,
    getClientExtensionResults: () => (extensions.credProps ? { credProps: extensions.credProps } : {}),
    toJSON: () => ({
      id: credentialId,
      rawId: credentialId,
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: extensions.credProps ? { credProps: extensions.credProps } : {},
      response: {
        clientDataJSON,
        authenticatorData: authData,
        transports: [...transports],
        publicKey,
        publicKeyAlgorithm,
        attestationObject,
      },
    }),
  }
  if (typeof PublicKeyCredential !== "undefined") {
    Object.setPrototypeOf(credential, PublicKeyCredential.prototype)
  }
  return credential as unknown as PublicKeyCredential
}

function buildAssertionCredential(result: Record<string, unknown>): PublicKeyCredential {
  const credentialId = String(result.credentialId ?? "")
  const clientDataJSON = String(result.clientDataJSON ?? "")
  const authenticatorData = String(result.authenticatorData ?? "")
  const signature = String(result.signature ?? "")
  const userHandle = typeof result.userHandle === "string" && result.userHandle ? result.userHandle : null

  const response = {
    clientDataJSON: base64UrlToArrayBuffer(clientDataJSON),
    authenticatorData: base64UrlToArrayBuffer(authenticatorData),
    signature: base64UrlToArrayBuffer(signature),
    userHandle: userHandle ? base64UrlToArrayBuffer(userHandle) : null,
  }
  if (typeof AuthenticatorAssertionResponse !== "undefined") {
    Object.setPrototypeOf(response, AuthenticatorAssertionResponse.prototype)
  }

  const credential = {
    id: credentialId,
    rawId: base64UrlToArrayBuffer(credentialId),
    type: "public-key",
    authenticatorAttachment: "platform",
    response,
    getClientExtensionResults: () => ({}),
    toJSON: () => ({
      id: credentialId,
      rawId: credentialId,
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON,
        authenticatorData,
        signature,
        ...(userHandle ? { userHandle } : {}),
      },
    }),
  }
  if (typeof PublicKeyCredential !== "undefined") {
    Object.setPrototypeOf(credential, PublicKeyCredential.prototype)
  }
  return credential as unknown as PublicKeyCredential
}

export default defineContentScript({
  matches: ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"],
  excludeMatches: ["https://*/*.xml*"],
  allFrames: true,
  runAt: "document_start",
  world: "MAIN",
  main() {
    if (document.contentType && document.contentType !== "text/html" && document.contentType !== "application/xhtml+xml") {
      return
    }
    const win = window as unknown as Record<string, unknown>
    if (win.__akaromiFido2MainInstalled) return
    win.__akaromiFido2MainInstalled = true

    if (!navigator.credentials || typeof navigator.credentials.create !== "function") {
      return
    }

    const nativeCreate = navigator.credentials.create.bind(navigator.credentials)
    const nativeGet = navigator.credentials.get.bind(navigator.credentials)
    const nativePlatformAvail =
      typeof PublicKeyCredential !== "undefined" &&
      typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function"
        ? PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable.bind(PublicKeyCredential)
        : null

    let browserNativePlatformSupport = false
    if (nativePlatformAvail) {
      void nativePlatformAvail()
        .then((ok) => {
          browserNativePlatformSupport = ok
        })
        .catch(() => {})
      PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true
    }

    const browserNativeWebauthnSupport = typeof PublicKeyCredential !== "undefined"

    navigator.credentials.create = async function (options?: CredentialCreationOptions): Promise<Credential | null> {
      if (!options || !("publicKey" in options) || !options.publicKey) {
        return nativeCreate(options)
      }

      const pk = options.publicKey
      const normalizedParams = {
        rp: { id: pk.rp.id, name: pk.rp.name },
        user: {
          id: bufferSourceToBase64Url(pk.user.id),
          name: pk.user.name,
          displayName: pk.user.displayName,
        },
        challenge: bufferSourceToBase64Url(pk.challenge),
        pubKeyCredParams: pk.pubKeyCredParams
          ?.map((p) => ({ type: p.type, alg: Number(p.alg) }))
          .filter((p) => !Number.isNaN(p.alg)),
        timeout: pk.timeout,
        excludeCredentials: mapDescriptors(pk.excludeCredentials),
        authenticatorSelection: pk.authenticatorSelection
          ? {
              authenticatorAttachment: pk.authenticatorSelection.authenticatorAttachment,
              residentKey: pk.authenticatorSelection.residentKey,
              requireResidentKey: pk.authenticatorSelection.requireResidentKey,
              userVerification: pk.authenticatorSelection.userVerification,
            }
          : undefined,
        extensions: pk.extensions?.credProps ? { credProps: true } : undefined,
      }

      const fallbackSupported =
        pk.authenticatorSelection?.authenticatorAttachment === "platform"
          ? browserNativePlatformSupport
          : browserNativeWebauthnSupport

      const res = await requestViaMessageChannel("create", normalizedParams, fallbackSupported, options.signal)
      if (res.ok) {
        return buildAttestationCredential(res.result)
      }
      if (res.fallback) {
        await waitForFocus(options.signal)
        return nativeCreate(options)
      }
      throw new DOMException(res.errorMessage ?? "Passkey registration failed.", res.errorName ?? "NotAllowedError")
    }

    navigator.credentials.get = async function (options?: CredentialRequestOptions): Promise<Credential | null> {
      if (!options || !("publicKey" in options) || !options.publicKey) {
        return nativeGet(options)
      }

      const pk = options.publicKey
      // Keep Conditional UI native passkey race intact
      if (options.mediation === "conditional") {
        return nativeGet(options)
      }

      const normalizedParams = {
        rpId: pk.rpId,
        challenge: bufferSourceToBase64Url(pk.challenge),
        timeout: pk.timeout,
        allowCredentials: mapDescriptors(pk.allowCredentials),
        userVerification: pk.userVerification,
        mediation: options.mediation,
      }

      const res = await requestViaMessageChannel("get", normalizedParams, browserNativeWebauthnSupport, options.signal)
      if (res.ok) {
        return buildAssertionCredential(res.result)
      }
      if (res.fallback) {
        await waitForFocus(options.signal)
        return nativeGet(options)
      }
      throw new DOMException(res.errorMessage ?? "Passkey authentication failed.", res.errorName ?? "NotAllowedError")
    }

    // Export reference so isolated content script can verify presence without touching DOM
    win.__akaromiFido2Channel = CHANNEL_CONTENT
  },
})
