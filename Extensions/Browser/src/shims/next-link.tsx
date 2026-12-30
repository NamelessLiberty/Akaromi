import * as React from "react"
import { navigate } from "./next-navigation"

export interface LinkProps extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string | { pathname?: string; query?: Record<string, string | number | undefined> }
  replace?: boolean
  prefetch?: boolean
  scroll?: boolean
  ref?: React.Ref<HTMLAnchorElement>
}

function resolveHref(href: LinkProps["href"]): string {
  if (typeof href === "string") return href
  const pathname = href.pathname ?? "/"
  if (!href.query) return pathname
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(href.query)) {
    if (v !== undefined) params.set(k, String(v))
  }
  const qs = params.toString()
  return qs ? `${pathname}?${qs}` : pathname
}

export default function Link({
  href,
  replace,
  prefetch: _prefetch,
  scroll: _scroll,
  onClick,
  ref,
  ...rest
}: LinkProps) {
  const url = resolveHref(href)
  const isExternal = /^https?:\/\//i.test(url) || /^mailto:/i.test(url)

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || isExternal || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return
    }
    e.preventDefault()
    navigate(url, { replace })
  }

  return <a ref={ref} href={url} onClick={handleClick} {...rest} />
}
