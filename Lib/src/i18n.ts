"use client"

import { createNamespaceI18n } from "@NamelessLiberty/hephaestus"
import enLocale from "../locales/en.json"
import { appMeta } from "./config"

const defaultMessages =
  (enLocale as Record<string, Record<string, unknown>>)[appMeta.id] ??
  Object.values(enLocale as Record<string, Record<string, unknown>>)[0] ??
  {}

export const appI18n = createNamespaceI18n({
  namespace: appMeta.id,
  defaultMessages: defaultMessages as (typeof enLocale)["akaromi"],
  loaders: {
    apc: () => import("../locales/apc.json"),
    ar: () => import("../locales/ar.json"),
    "ar-EG": () => import("../locales/ar-EG.json"),
    be: () => import("../locales/be.json"),
    bg: () => import("../locales/bg.json"),
    bho: () => import("../locales/bho.json"),
    bn: () => import("../locales/bn.json"),
    bs: () => import("../locales/bs.json"),
    ca: () => import("../locales/ca.json"),
    cs: () => import("../locales/cs.json"),
    da: () => import("../locales/da.json"),
    de: () => import("../locales/de.json"),
    el: () => import("../locales/el.json"),
    en: () => import("../locales/en.json"),
    "en-AU": () => import("../locales/en-AU.json"),
    "en-GB": () => import("../locales/en-GB.json"),
    "en-US": () => import("../locales/en-US.json"),
    eo: () => import("../locales/eo.json"),
    es: () => import("../locales/es.json"),
    fa: () => import("../locales/fa.json"),
    fi: () => import("../locales/fi.json"),
    fr: () => import("../locales/fr.json"),
    gu: () => import("../locales/gu.json"),
    ha: () => import("../locales/ha.json"),
    he: () => import("../locales/he.json"),
    hi: () => import("../locales/hi.json"),
    hr: () => import("../locales/hr.json"),
    id: () => import("../locales/id.json"),
    it: () => import("../locales/it.json"),
    ja: () => import("../locales/ja.json"),
    jv: () => import("../locales/jv.json"),
    ko: () => import("../locales/ko.json"),
    mr: () => import("../locales/mr.json"),
    ms: () => import("../locales/ms.json"),
    nb: () => import("../locales/nb.json"),
    nl: () => import("../locales/nl.json"),
    pa: () => import("../locales/pa.json"),
    pl: () => import("../locales/pl.json"),
    pt: () => import("../locales/pt.json"),
    ru: () => import("../locales/ru.json"),
    sk: () => import("../locales/sk.json"),
    sr: () => import("../locales/sr.json"),
    ta: () => import("../locales/ta.json"),
    te: () => import("../locales/te.json"),
    tr: () => import("../locales/tr.json"),
    ur: () => import("../locales/ur.json"),
    vi: () => import("../locales/vi.json"),
    wuu: () => import("../locales/wuu.json"),
    yue: () => import("../locales/yue.json"),
    "zh-CN": () => import("../locales/zh-CN.json"),
    "zh-HK": () => import("../locales/zh-HK.json"),
    "zh-TW": () => import("../locales/zh-TW.json"),
  },
})

export const useAppI18n = appI18n.useI18n
