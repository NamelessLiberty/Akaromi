import { IGNORED_INPUT_TYPES } from "./constants"

export type FormFieldElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

export interface CollectedForm {
  opid: string
  element: HTMLFormElement
  htmlId: string
  htmlName: string
  htmlClass: string
  htmlAction: string
  htmlMethod: string
  ancestorHeadings: string[]
}

export interface CollectedField {
  opid: string
  elementNumber: number
  element: FormFieldElement
  formOpid: string | null
  tagName: string
  type: string
  htmlId: string
  htmlName: string
  htmlClass: string
  placeholder: string
  title: string
  autoCompleteType: string
  dataSetValues: string
  ariaLabel: string
  ariaDescribedBy: string
  ariaHidden: boolean
  ariaDisabled: boolean
  readOnly: boolean
  disabled: boolean
  maxLength: number
  value: string
  viewable: boolean
  labelTag: string
  labelData: string
  labelAria: string
  labelTop: string
  labelLeft: string
  labelRight: string
  dataStripe: string
  dataRecurly: string
  selectOptions: Array<[string, string]>
}

export interface CollectedPageDetails {
  url: string
  forms: Map<string, CollectedForm>
  fields: CollectedField[]
  fieldByElement: WeakMap<FormFieldElement, CollectedField>
  shadowRoots: Set<ShadowRoot>
}

const SKIP_SUBTREE_TAGS = new Set([
  "SVG", "SCRIPT", "NOSCRIPT", "HEAD", "STYLE", "LINK", "META", "TITLE",
  "BASE", "IMG", "PICTURE", "VIDEO", "AUDIO", "OBJECT", "SOURCE", "TRACK",
  "PARAM", "MAP", "AREA",
])

const TRANSITIONAL_LABEL_TAGS = new Set([
  "HTML", "BODY", "BUTTON", "FORM", "HEAD", "IFRAME", "INPUT",
  "OPTION", "SCRIPT", "SELECT", "TABLE", "TEXTAREA",
])

const SHADOW_CANDIDATE_TAGS = new Set([
  "ARTICLE", "ASIDE", "BLOCKQUOTE", "BODY", "DIV", "FOOTER",
  "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "MAIN", "NAV", "P", "SECTION", "SPAN",
])

const HIDDEN_CLIP_PATHS = new Set([
  "inset(50%)",
  "inset(100%)",
  "circle(0)",
  "circle(0px)",
  "circle(0px at 50% 50%)",
  "polygon(0 0, 0 0, 0 0, 0 0)",
  "polygon(0px 0px, 0px 0px, 0px 0px, 0px 0px)",
])

const MAX_FIELDS_PER_FRAME = 200

function normalizeText(raw: string | null | undefined): string {
  if (!raw) return ""
  return raw.replace(/\p{C}+|\s+/gu, " ").trim().slice(0, 200)
}

function getShadowRootSafe(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot
  if (!SHADOW_CANDIDATE_TAGS.has(el.nodeName) && !el.nodeName.includes("-")) return null

  const chromeDom = (globalThis as unknown as { chrome?: { dom?: { openOrClosedShadowRoot?: (e: Element) => ShadowRoot | null } } }).chrome?.dom
  if (typeof chromeDom?.openOrClosedShadowRoot === "function") {
    try {
      return chromeDom.openOrClosedShadowRoot(el)
    } catch {
      // ignore
    }
  }
  const ffEl = el as unknown as { openOrClosedShadowRoot?: ShadowRoot | null }
  if (ffEl.openOrClosedShadowRoot) return ffEl.openOrClosedShadowRoot
  return null
}

function queryElementsDeep(
  root: Document | ShadowRoot,
  isOwnedHost: (el: Element) => boolean,
  outFields: FormFieldElement[],
  outForms: HTMLFormElement[],
  outShadowRoots: Set<ShadowRoot>,
): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const el = node as Element
      if (isOwnedHost(el)) return NodeFilter.FILTER_REJECT
      if (SKIP_SUBTREE_TAGS.has(el.nodeName)) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })

  let current = walker.nextNode() as Element | null
  while (current) {
    const tag = current.tagName
    if (tag === "FORM") {
      outForms.push(current as HTMLFormElement)
    } else if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      outFields.push(current as FormFieldElement)
    }

    const sr = getShadowRootSafe(current)
    if (sr && !outShadowRoots.has(sr)) {
      outShadowRoots.add(sr)
      queryElementsDeep(sr, isOwnedHost, outFields, outForms, outShadowRoots)
    }

    current = walker.nextNode() as Element | null
  }
}

export function isElementHiddenByCss(element: HTMLElement): boolean {
  try {
    const style = window.getComputedStyle(element)
    if (style.display === "none") return true
    if (style.visibility === "hidden" || style.visibility === "collapse") return true
    if (parseFloat(style.opacity || "1") < 0.1) return true
    if (style.clipPath && HIDDEN_CLIP_PATHS.has(style.clipPath.trim())) return true

    let parent = element.parentElement
    let hops = 0
    while (parent && parent !== document.documentElement && hops < 40) {
      const ps = window.getComputedStyle(parent)
      if (ps.display === "none" || parseFloat(ps.opacity || "1") < 0.1) return true
      parent = parent.parentElement
      hops++
    }
  } catch {
    return false
  }
  return false
}

export function isElementViewable(
  element: HTMLElement,
  ownedHost: Element | null = null,
): boolean {
  // Support unit tests (happy-dom) where layout rects are 0x0 unless mocked
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    return !isElementHiddenByCss(element)
  }
  if (rect.width < 10 || rect.height < 10) return false
  if (isElementHiddenByCss(element)) return false

  const docEl = document.documentElement
  const scrollWidth = docEl.scrollWidth || window.innerWidth
  const scrollHeight = docEl.scrollHeight || window.innerHeight
  if (Math.ceil(rect.top) < 0 && Math.floor(rect.bottom) < 0) return false
  if (Math.ceil(rect.left) < 0 && Math.floor(rect.right) < 0) return false
  if (rect.left > scrollWidth || rect.top > scrollHeight) return false

  // Actively focused element is viewable as long as it isn't hidden by CSS
  if (document.activeElement === element) return true

  // Center-point occlusion check
  const root = element.getRootNode()
  const hitRoot = root instanceof ShadowRoot ? root : document
  if (typeof hitRoot.elementFromPoint === "function") {
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    if (cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight) {
      const hit = hitRoot.elementFromPoint(cx, cy)
      if (hit && hit !== element && hit !== ownedHost) {
        const hitStyle = hit instanceof HTMLElement ? window.getComputedStyle(hit) : null
        if (hitStyle?.pointerEvents === "none") return true
        const labels = "labels" in element ? (element as HTMLInputElement).labels : null
        const insideLabel = labels ? Array.from(labels).some((lbl) => lbl === hit || lbl.contains(hit)) : false
        if (!insideLabel && !element.contains(hit)) {
          return false
        }
      }
    }
  }

  return true
}

function getLabelTagText(el: FormFieldElement): string {
  const parts: string[] = []
  if ("labels" in el && el.labels && el.labels.length > 0) {
    for (const lbl of Array.from(el.labels)) {
      parts.push(normalizeText(lbl.textContent))
    }
  } else {
    const root = el.getRootNode() as Document | ShadowRoot
    const id = el.id
    if (id && typeof root.querySelectorAll === "function") {
      try {
        root.querySelectorAll(`label[for="${CSS.escape(id)}"]`).forEach((l) => parts.push(normalizeText(l.textContent)))
      } catch {
        // ignore invalid escape
      }
    }
    const parentLabel = el.closest("label")
    if (parentLabel) parts.push(normalizeText(parentLabel.textContent))
    const parent = el.parentElement
    if (parent?.tagName === "DD" && parent.previousElementSibling?.tagName === "DT") {
      parts.push(normalizeText(parent.previousElementSibling.textContent))
    }
  }
  return parts.filter(Boolean).join(" ")
}

function getSiblingLabelText(el: FormFieldElement, direction: "prev" | "next"): string {
  const stopOrContainsField = (node: Node): boolean => {
    if (node.nodeType !== Node.ELEMENT_NODE) return false
    const e = node as Element
    if (TRANSITIONAL_LABEL_TAGS.has(e.tagName)) return true
    return Boolean(e.querySelector?.("input, select, textarea"))
  }

  const parts: string[] = []
  let node: Node | null = direction === "prev" ? el.previousSibling : el.nextSibling
  let steps = 0
  while (node && steps < 4) {
    if (stopOrContainsField(node)) break
    const txt = normalizeText(node.textContent)
    if (txt) {
      if (direction === "prev") parts.unshift(txt)
      else parts.push(txt)
      if (parts.join(" ").length > 80) break
    }
    node = direction === "prev" ? node.previousSibling : node.nextSibling
    steps++
  }

  if (parts.length === 0 && direction === "prev" && el.parentElement?.previousElementSibling) {
    const prevParent = el.parentElement.previousElementSibling
    if (!stopOrContainsField(prevParent)) {
      const txt = normalizeText(prevParent.textContent)
      if (txt) parts.push(txt)
    }
  }

  return parts.join(" ")
}

function getLabelTopText(el: FormFieldElement): string {
  const td = el.closest("td")
  if (!td) return ""
  const prevRow = td.closest("tr")?.previousElementSibling as HTMLTableRowElement | null
  if (!prevRow?.cells) return ""
  const cell = prevRow.cells[td.cellIndex]
  return normalizeText(cell?.textContent)
}

function collectAncestorHeadings(form: HTMLFormElement): string[] {
  const headings: string[] = []
  const container = form.closest("section, article, main, aside") ?? form.parentElement
  if (!container) return headings
  container.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((h) => {
    // Exclude headings belonging to sibling forms
    const ownerForm = h.closest("form")
    if (ownerForm && ownerForm !== form) return
    const txt = normalizeText(h.textContent)
    if (txt) headings.push(txt)
  })
  return headings.reverse().slice(0, 8)
}

function collectDescribedByText(el: FormFieldElement): string {
  const raw = el.getAttribute("aria-describedby")
  if (!raw) return ""
  const root = el.getRootNode() as Document | ShadowRoot
  const parts: string[] = []
  for (const id of raw.split(/\s+/)) {
    if (!id) continue
    try {
      const node =
        "getElementById" in root
          ? root.getElementById(id)
          : (root as ShadowRoot).querySelector?.(`#${CSS.escape(id)}`)
      if (node?.textContent) parts.push(normalizeText(node.textContent))
    } catch {
      // ignore
    }
  }
  return parts.join(" ")
}

export function collectPageDetails(
  isOwnedHost: (el: Element) => boolean = () => false,
  ownedHost: Element | null = null,
): CollectedPageDetails {
  const rawFields: FormFieldElement[] = []
  const rawForms: HTMLFormElement[] = []
  const shadowRoots = new Set<ShadowRoot>()

  queryElementsDeep(document, isOwnedHost, rawFields, rawForms, shadowRoots)

  const formOpidMap = new WeakMap<HTMLFormElement, string>()
  const forms = new Map<string, CollectedForm>()
  rawForms.forEach((formEl, idx) => {
    const opid = `__form__${idx}`
    formOpidMap.set(formEl, opid)
    let htmlAction = ""
    try {
      const rawAction = formEl.getAttribute("action")
      if (rawAction) htmlAction = new URL(rawAction, window.location.href).href
    } catch {
      htmlAction = ""
    }
    forms.set(opid, {
      opid,
      element: formEl,
      htmlId: formEl.id ?? "",
      htmlName: formEl.getAttribute("name") ?? "",
      htmlClass: formEl.className && typeof formEl.className === "string" ? formEl.className : "",
      htmlAction,
      htmlMethod: (formEl.getAttribute("method") ?? "").toLowerCase(),
      ancestorHeadings: collectAncestorHeadings(formEl),
    })
  })

  // Prioritize non-checkbox/radio fields up to 200 per frame
  const primary: FormFieldElement[] = []
  const secondary: FormFieldElement[] = []
  for (const el of rawFields) {
    if (el.closest("button[type='submit']")) continue
    const type = (el.tagName === "INPUT" ? (el as HTMLInputElement).type : el.tagName).toLowerCase()
    if (el.tagName === "INPUT" && IGNORED_INPUT_TYPES.has(type)) continue
    if (type === "checkbox" || type === "radio") secondary.push(el)
    else primary.push(el)
  }

  const ordered = [...primary, ...secondary].slice(0, MAX_FIELDS_PER_FRAME)
  const fields: CollectedField[] = []
  const fieldByElement = new WeakMap<FormFieldElement, CollectedField>()

  ordered.forEach((el, idx) => {
    const opid = `__${idx}`
    const type = (el.tagName === "INPUT" ? (el as HTMLInputElement).type : el.tagName).toLowerCase()
    const autoCompleteType = (
      el.getAttribute("autocomplete") ||
      el.getAttribute("x-autocompletetype") ||
      el.getAttribute("autocompletetype") ||
      ""
    ).trim()

    const datasetEntries: string[] = []
    if (el.dataset) {
      for (const [k, v] of Object.entries(el.dataset)) {
        if (v) datasetEntries.push(`${k}: ${v}`)
      }
    }

    const selectOptions: Array<[string, string]> = []
    if (el.tagName === "SELECT") {
      for (const opt of Array.from((el as HTMLSelectElement).options)) {
        selectOptions.push([normalizeText(opt.textContent), opt.value])
      }
    }

    const maxLenRaw = el.tagName === "SELECT" ? 999 : (el as HTMLInputElement | HTMLTextAreaElement).maxLength
    const maxLength = maxLenRaw && maxLenRaw > 0 ? Math.min(maxLenRaw, 999) : 999
    const parentForm = el.form ? formOpidMap.get(el.form) ?? null : null

    const record: CollectedField = {
      opid,
      elementNumber: idx,
      element: el,
      formOpid: parentForm,
      tagName: el.tagName.toLowerCase(),
      type,
      htmlId: el.id ?? "",
      htmlName: el.getAttribute("name") ?? "",
      htmlClass: typeof el.className === "string" ? el.className : "",
      placeholder: el.getAttribute("placeholder") ?? "",
      title: el.getAttribute("title") ?? "",
      autoCompleteType,
      dataSetValues: datasetEntries.join(", "),
      ariaLabel: el.getAttribute("aria-label") ?? "",
      ariaDescribedBy: collectDescribedByText(el),
      ariaHidden: el.getAttribute("aria-hidden") === "true",
      ariaDisabled: el.getAttribute("aria-disabled") === "true",
      readOnly: "readOnly" in el ? Boolean(el.readOnly) : el.getAttribute("aria-readonly") === "true",
      disabled: "disabled" in el ? Boolean(el.disabled) : false,
      maxLength,
      value: el.value ?? "",
      viewable: isElementViewable(el, ownedHost),
      labelTag: getLabelTagText(el),
      labelData: el.getAttribute("data-label") ?? "",
      labelAria: el.getAttribute("aria-label") ?? "",
      labelTop: getLabelTopText(el),
      labelLeft: getSiblingLabelText(el, "prev"),
      labelRight: getSiblingLabelText(el, "next"),
      dataStripe: el.getAttribute("data-stripe") ?? "",
      dataRecurly: el.getAttribute("data-recurly") ?? "",
      selectOptions,
    }

    fields.push(record)
    fieldByElement.set(el, record)
  })

  return {
    url: window.location.href,
    forms,
    fields,
    fieldByElement,
    shadowRoots,
  }
}

export function isSandboxedIframe(): boolean {
  try {
    if (String(window.self.origin).toLowerCase() === "null") return true
    if (!window.location.hostname) return true
    const fe = window.frameElement
    if (fe) {
      const sandbox = fe.getAttribute("sandbox")
      if (sandbox !== null) {
        const tokens = new Set(sandbox.toLowerCase().split(/\s+/).filter(Boolean))
        if (!tokens.has("allow-scripts") || !tokens.has("allow-same-origin")) {
          return true
        }
      }
    }
  } catch {
    // Cross-origin frameElement throws SecurityError -> not sandboxed if origin isn't "null"
  }
  return false
}
