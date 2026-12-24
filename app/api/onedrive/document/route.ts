import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import {
  getOneDriveEmbedUrl,
  isSharePointDocumentUrl,
  normalizeDocumentLinkInput,
} from "@/lib/cloud-document-links"

const ALLOWED_HOSTS = new Set(["1drv.ms", "onedrive.live.com", "onedrive.com"])
const MAX_REDIRECTS = 8
const REQUEST_TIMEOUT_MS = 8000
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
const DEFAULT_MEDIA_BASE = "https://centralus1-mediap.svc.ms"
const CACHE_TTL_MS = 30 * 60 * 1000

interface ResolvedDocument {
  documentUrl: string
  fileType: string
}

// The resolved URL carries a short-lived viewer token, so keep it warm for a
// while to avoid repeating the SharePoint handshake on every open.
const documentCache = new Map<string, { value: ResolvedDocument; expiresAt: number }>()

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "")
}

function isAllowedHost(hostname: string): boolean {
  const host = normalizeHostname(hostname)
  return ALLOWED_HOSTS.has(host) || host.endsWith(".sharepoint.com")
}

function isSharePointHost(hostname: string): boolean {
  return normalizeHostname(hostname).endsWith(".sharepoint.com")
}

// SharePoint/OneDrive for Business viewer pages cannot be embedded (they send
// X-Frame-Options: SAMEORIGIN), so the document itself is streamed through the
// tenant's MediaTA service, exactly like OneDrive's own web viewer does.
function isSharePointViewerPath(pathname: string): boolean {
  const lower = pathname.toLowerCase()
  if (lower.includes("/embed.aspx")) return false
  return /\/(onedrive|doc|wopiframe|guestaccess)\.aspx$/.test(lower) || /^\/:[a-z]:\//.test(lower)
}

function collectCookies(response: Response, cookies: Map<string, string>) {
  const setCookies =
    typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : []
  for (const header of setCookies) {
    const [pair] = header.split(";")
    const separator = pair.indexOf("=")
    if (separator > 0) {
      cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim())
    }
  }
}

// SharePoint guest links redeem themselves through guestaccess.aspx, which sets
// a FedAuth cookie before redirecting back to onedrive.aspx. Without carrying
// that cookie the two pages bounce back and forth forever.
async function loadSharePointViewerPage(
  input: URL
): Promise<{ html: string } | { openUrl: string } | null> {
  const cookies = new Map<string, string>()
  let current = input

  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    let response: Response
    try {
      response = await fetch(current.toString(), {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": USER_AGENT,
          ...(cookies.size
            ? { Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; ") }
            : {}),
        },
      })
    } catch {
      return null
    }

    collectCookies(response, cookies)

    const location = response.headers.get("location")
    if (!location) {
      if (response.status !== 200) {
        response.body?.cancel().catch(() => {})
        return null
      }
      if (!isSharePointViewerPath(current.pathname)) {
        response.body?.cancel().catch(() => {})
        return null
      }
      try {
        return { html: await response.text() }
      } catch {
        return null
      }
    }

    response.body?.cancel().catch(() => {})

    let next: URL
    try {
      next = new URL(location, current)
    } catch {
      return null
    }

    if (next.protocol !== "https:" || !isAllowedHost(next.hostname)) {
      return null
    }

    current = next

    if (!isSharePointViewerPath(current.pathname)) {
      return { openUrl: input.toString() }
    }
  }

  return { openUrl: input.toString() }
}

// The viewer page embeds the signed-in viewer configuration as JSON: the drive
// item URL, a MediaTA access token, the MediaTA host and the input file type.
function parseDocumentViewer(html: string): ResolvedDocument | null {
  const unescaped = html
    .replace(/\\u002f/gi, "/")
    .replace(/\\u0026/gi, "&")
    .replace(/\\"/g, '"')
    .replace(/\\\//g, "/")
  const pick = (pattern: RegExp) => unescaped.match(pattern)?.[1] ?? null

  const spItemUrl = pick(/\.spItemUrl"\s*:\s*"([^"]+)"/)
  const accessToken = pick(/\.driveAccessToken"\s*:\s*"([^"]+)"/)
  const mediaBase = pick(/\.mediaBaseUrl"\s*:\s*"([^"]+)"/) ?? DEFAULT_MEDIA_BASE
  const callerStack = pick(/\.callerStack"\s*:\s*"([^"]+)"/) ?? "fFNQTw"
  const farmId = unescaped.match(/farmid=(\d+)/)?.[1] ?? null
  const fileType = (pick(/\.fileType"\s*:\s*"([^"]+)"/) ?? "").toLowerCase()

  if (!spItemUrl || !accessToken || !farmId || !fileType) return null
  if (!/^access_token=[A-Za-z0-9._-]+$/.test(accessToken)) return null

  let item: URL
  try {
    item = new URL(spItemUrl)
  } catch {
    return null
  }
  if (item.protocol !== "https:" || !isSharePointHost(item.hostname)) return null

  let media: URL
  try {
    media = new URL(mediaBase)
  } catch {
    return null
  }
  if (media.protocol !== "https:" || !media.hostname.toLowerCase().endsWith(".svc.ms")) return null

  // PDFs are streamed as-is; other documents (PowerPoint, Word, Excel) are
  // rendered to PDF by the same MediaTA endpoint OneDrive uses for previews.
  const method = fileType === "pdf" ? "passthrough" : "pdf"
  const params = new URLSearchParams({
    provider: "spo",
    farmid: farmId,
    inputFormat: fileType,
    cs: callerStack,
    docid: spItemUrl,
  })

  return {
    documentUrl: `${media.origin}/transform/${method}?${params.toString()}&${accessToken}`,
    fileType,
  }
}

// MediaTA answers with CORS enabled and byte-range support, so the browser can
// stream the document straight from it. Confirm the URL is readable before
// handing it to the viewer.
async function isDocumentReachable(documentUrl: string): Promise<boolean> {
  try {
    const response = await fetch(documentUrl, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { Range: "bytes=0-0", "User-Agent": USER_AGENT },
    })
    response.body?.cancel().catch(() => {})
    return response.status === 200 || response.status === 206
  } catch {
    return false
  }
}

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const rawUrl = request.nextUrl.searchParams.get("url")
  if (!rawUrl) {
    return NextResponse.json({ error: "Missing URL" }, { status: 400 })
  }

  const normalized = normalizeDocumentLinkInput(rawUrl)
  let input: URL
  try {
    input = new URL(normalized)
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 })
  }

  if (input.protocol !== "https:" || !isAllowedHost(input.hostname)) {
    return NextResponse.json({ error: "Unsupported URL" }, { status: 400 })
  }

  const directEmbedUrl = getOneDriveEmbedUrl(input.toString())
  if (directEmbedUrl) {
    return NextResponse.json({ embedUrl: directEmbedUrl })
  }

  if (!isSharePointDocumentUrl(input.toString())) {
    return NextResponse.json({ error: "Unsupported URL" }, { status: 400 })
  }

  const cacheKey = input.toString()
  const cached = documentCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.value)
  }

  if (!isSharePointViewerPath(input.pathname)) {
    return NextResponse.json(
      { error: "This SharePoint link has no viewer page. Use Share → Copy link instead of the Embed code." },
      { status: 422 }
    )
  }

  const viewerPage = await loadSharePointViewerPage(input)
  if (!viewerPage) {
    return NextResponse.json(
      {
        error:
          'Could not open this OneDrive link. Make sure the file is shared with "Anyone with the link" and paste the link from Share → Copy link (not the Embed code).',
      },
      { status: 422 }
    )
  }

  if ("openUrl" in viewerPage) {
    return NextResponse.json(
      {
        openUrl: viewerPage.openUrl,
        error: "This OneDrive document could not be prepared for in-app preview.",
      },
      { status: 422 }
    )
  }

  const resolved = parseDocumentViewer(viewerPage.html)
  if (!resolved || !(await isDocumentReachable(resolved.documentUrl))) {
    return NextResponse.json(
      {
        openUrl: input.toString(),
        error: "This OneDrive document could not be prepared for in-app preview.",
      },
      { status: 422 }
    )
  }

  documentCache.set(cacheKey, { value: resolved, expiresAt: Date.now() + CACHE_TTL_MS })
  return NextResponse.json(resolved)
}
