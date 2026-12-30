import * as React from "react"
import { resolveActiveAssetUrl } from "../lib/server-url"

export interface ImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src" | "width" | "height"> {
  src: string | { src: string; width?: number; height?: number }
  alt: string
  width?: number | `${number}`
  height?: number | `${number}`
  fill?: boolean
  unoptimized?: boolean
  priority?: boolean
  quality?: number | `${number}`
  placeholder?: string
  blurDataURL?: string
  sizes?: string
  ref?: React.Ref<HTMLImageElement>
}

export default function Image({
  src,
  alt,
  width,
  height,
  fill,
  unoptimized: _unoptimized,
  priority,
  quality: _quality,
  placeholder: _placeholder,
  blurDataURL: _blurDataURL,
  style,
  loading,
  ref,
  ...rest
}: ImageProps) {
  const rawSrc = typeof src === "string" ? src : src?.src ?? ""
  const resolvedSrc = resolveActiveAssetUrl(rawSrc) ?? rawSrc

  const mergedStyle: React.CSSProperties = fill
    ? {
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        objectFit: style?.objectFit ?? "cover",
        ...style,
      }
    : { ...style }

  return (
    <img
      ref={ref}
      src={resolvedSrc}
      alt={alt}
      width={fill ? undefined : width}
      height={fill ? undefined : height}
      loading={priority ? "eager" : loading}
      style={mergedStyle}
      {...rest}
    />
  )
}
