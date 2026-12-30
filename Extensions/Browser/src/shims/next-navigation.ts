import * as React from "react"

interface RouteState {
  pathname: string
  search: string
}

let currentRoute: RouteState = {
  pathname: "/vault",
  search: "",
}

const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function parseRoute(rawHref: string): RouteState {
  const hashStripped = rawHref.split("#")[0] ?? rawHref
  const qIdx = hashStripped.indexOf("?")
  if (qIdx === -1) {
    return {
      pathname: hashStripped.startsWith("/") ? hashStripped : `/${hashStripped}`,
      search: "",
    }
  }
  const path = hashStripped.slice(0, qIdx) || "/"
  return {
    pathname: path.startsWith("/") ? path : `/${path}`,
    search: hashStripped.slice(qIdx + 1),
  }
}

export function navigate(href: string, _options?: { replace?: boolean; scroll?: boolean }) {
  if (/^https?:\/\//i.test(href)) {
    if (typeof window !== "undefined") {
      try {
        const parsed = new URL(href)
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          window.open(parsed.toString(), "_blank", "noopener,noreferrer")
        }
      } catch {
        // Ignore invalid external URLs
      }
    }
    return
  }
  const next = parseRoute(href)
  if (next.pathname === currentRoute.pathname && next.search === currentRoute.search) return
  currentRoute = next
  emit()
}

export function getRoute(): RouteState {
  return currentRoute
}

export function usePathname(): string {
  return React.useSyncExternalStore(subscribe, () => currentRoute.pathname, () => "/vault")
}

export function useSearchParams(): URLSearchParams {
  const search = React.useSyncExternalStore(subscribe, () => currentRoute.search, () => "")
  return React.useMemo(() => new URLSearchParams(search), [search])
}

export function useParams<T extends Record<string, string | string[]> = Record<string, string>>(): T {
  const pathname = usePathname()
  return React.useMemo(() => {
    const genMatch = pathname.match(/^\/tools\/generators\/([^/]+)/)
    if (genMatch) return { tool: decodeURIComponent(genMatch[1]!) } as unknown as T
    const repMatch = pathname.match(/^\/tools\/reports\/([^/]+)/)
    if (repMatch) return { report: decodeURIComponent(repMatch[1]!) } as unknown as T
    return {} as T
  }, [pathname])
}

export function useRouter() {
  return React.useMemo(
    () => ({
      push: (href: string, options?: { scroll?: boolean }) => navigate(href, options),
      replace: (href: string, options?: { scroll?: boolean }) => navigate(href, { ...options, replace: true }),
      back: () => navigate("/vault"),
      forward: () => undefined,
      refresh: () => emit(),
      prefetch: () => undefined,
    }),
    [],
  )
}

export function redirect(url: string): never {
  navigate(url, { replace: true })
  throw new Error(`NEXT_REDIRECT:${url}`)
}

export function notFound(): never {
  throw new Error("NEXT_NOT_FOUND")
}
