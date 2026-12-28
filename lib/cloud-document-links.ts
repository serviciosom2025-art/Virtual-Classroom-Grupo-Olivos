const GOOGLE_DRIVE_HOSTS = ["drive.google.com", "docs.google.com"]
const ONEDRIVE_HOSTS = ["1drv.ms", "onedrive.live.com", "onedrive.com", "photos.onedrive.com"]

function parseUrlSafe(value: string): URL | null {
  try {
    return new URL(value.trim())
  } catch {
    return null
  }
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "")
}

export function extractIframeSrc(input: string): string | null {
  const match = input.match(/<iframe[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i)
  const src = match?.[1] || match?.[2]
  return src ? src.replace(/&amp;/g, "&").trim() : null
}

// Teachers may paste either a plain link or the iframe embed code OneDrive/SharePoint
// offers under Share → Embed. Both normalize to the embeddable URL.
export function normalizeDocumentLinkInput(input: string): string {
  const trimmed = input.trim()
  if (trimmed.toLowerCase().includes("<iframe")) {
    return extractIframeSrc(trimmed) || trimmed
  }
  return trimmed
}

export function isGoogleDriveDocumentUrl(url: string): boolean {
  const trimmed = url.trim()
  if (/^https:\/\/script\.google\.com\/macros\//i.test(trimmed)) return true
  const parsed = parseUrlSafe(trimmed)
  if (!parsed) {
    return trimmed.includes("drive.google.com") || trimmed.includes("docs.google.com")
  }
  return GOOGLE_DRIVE_HOSTS.includes(normalizeHostname(parsed.hostname))
}

export function isOneDriveDocumentUrl(url: string): boolean {
  const parsed = parseUrlSafe(url)
  if (!parsed) return false
  const host = normalizeHostname(parsed.hostname)
  return ONEDRIVE_HOSTS.includes(host) || host.endsWith(".sharepoint.com")
}

export function isSupportedDocumentLink(url: string): boolean {
  return isGoogleDriveDocumentUrl(url) || isOneDriveDocumentUrl(url)
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// SharePoint/OneDrive share links put the file kind in the path (`/:b:/` and
// `1drv.ms/b/` for PDFs, `/:p:/` and `1drv.ms/p/` for PowerPoint), while direct
// file links end with the extension. File lists use this to pick the right icon.
export function getOneDriveFileKind(url: string): "pdf" | "powerpoint" | null {
  if (!isOneDriveDocumentUrl(url)) return null

  const parsed = parseUrlSafe(url)
  if (!parsed) return null

  const host = normalizeHostname(parsed.hostname)
  const pathname = safeDecode(parsed.pathname).toLowerCase()
  const decodedUrl = safeDecode(parsed.toString()).toLowerCase()

  if (host === "1drv.ms") {
    if (pathname.startsWith("/b/")) return "pdf"
    if (pathname.startsWith("/p/")) return "powerpoint"
  }

  if (/\/:b:\//.test(pathname)) return "pdf"
  if (/\/:p:\//.test(pathname)) return "powerpoint"

  if (/\.pptx?(?:$|[?#&/])/.test(decodedUrl)) return "powerpoint"
  if (/\.pdf(?:$|[?#&/])/.test(decodedUrl)) return "pdf"

  return null
}

// OneDrive for Business links live on the school/work tenant's SharePoint site.
// They need server-side resolution to reach the tenant's own document viewer.
export function isSharePointDocumentUrl(url: string): boolean {
  const parsed = parseUrlSafe(url)
  if (!parsed) return false
  return normalizeHostname(parsed.hostname).endsWith(".sharepoint.com")
}

// Converts OneDrive links that already carry their file identifiers into an
// iframe-friendly embed URL. Short 1drv.ms links need the server-side resolver
// because the identifiers only appear after redirects. OneDrive for Business
// (SharePoint) links never become embed URLs: Microsoft serves those pages with
// X-Frame-Options: SAMEORIGIN, so they can only be opened in their own tab.
export function getOneDriveEmbedUrl(originalUrl: string): string | null {
  const parsed = parseUrlSafe(originalUrl)
  if (!parsed) return null
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null

  const host = normalizeHostname(parsed.hostname)
  const pathname = parsed.pathname.toLowerCase()

  if (host === "onedrive.live.com") {
    if (pathname.includes("/embed")) {
      return parsed.toString()
    }

    const resid = parsed.searchParams.get("resid") || parsed.searchParams.get("id")
    if (!resid) return null

    const parts = [`resid=${encodeURIComponent(resid)}`]
    const authkey = parsed.searchParams.get("authkey")
    if (authkey) parts.push(`authkey=${encodeURIComponent(authkey)}`)
    const cid = parsed.searchParams.get("cid")
    if (cid) parts.push(`cid=${encodeURIComponent(cid)}`)

    return `https://onedrive.live.com/embed?${parts.join("&")}`
  }

  return null
}
