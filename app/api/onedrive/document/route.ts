import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import {
  getOneDriveEmbedUrl,
  isSharePointDocumentUrl,
  normalizeDocumentLinkInput,
} from "@/lib/cloud-document-links"
import {
  isAllowedOneDriveHost,
  isSharePointHost,
  isSharePointViewerPath,
  loadSharePointViewerPage,
  ONEDRIVE_REQUEST_TIMEOUT_MS,
  ONEDRIVE_USER_AGENT,
  parseSharePointViewerConfig,
  type SharePointViewerConfig,
} from "@/lib/onedrive-viewer"

const CACHE_TTL_MS = 30 * 60 * 1000

interface ResolvedDocument {
  documentUrl: string
  fileType: string
}

type ResolvedPreview = ResolvedDocument | { embedUrl: string; officePreview?: boolean }

interface OfficePreview {
  embedUrl: string
  expiresAt: number
}

// The resolved URL carries a short-lived viewer token, so keep it warm for a
// while to avoid repeating the SharePoint handshake on every open.
const documentCache = new Map<string, { value: ResolvedPreview; expiresAt: number }>()

// PDFs are streamed as-is; other documents (PowerPoint, Word, Excel) are
// rendered to PDF by the same MediaTA endpoint OneDrive uses for previews.
function buildDocumentUrl(config: SharePointViewerConfig): string {
  const method = config.fileType === "pdf" ? "passthrough" : "pdf"
  const params = new URLSearchParams({
    provider: "spo",
    farmid: config.farmId,
    inputFormat: config.fileType,
    cs: config.callerStack,
    docid: config.spItemUrl,
  })

  return `${config.mediaBaseUrl}/transform/${method}?${params.toString()}&${config.accessToken}`
}

// Office files (PowerPoint, Word, Excel) shared as "view only" are never
// released to the download/conversion APIs — Microsoft only serves them through
// the Office web viewer, whose page embeds the WOPI access token the viewer
// frame expects. That frame refuses to be framed inside SharePoint, but the
// Office frame host itself renders there with the token appended.
function extractWopiContext(html: string): Record<string, unknown> | null {
  const marker = html.indexOf("wopiContextJson")
  if (marker < 0) return null

  const start = html.indexOf("{", marker)
  if (start < 0) return null

  let depth = 0
  let inString = false
  let escaped = false
  let end = -1

  for (let index = start; index < html.length; index++) {
    const char = html[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === "\\") {
      escaped = true
      continue
    }
    if (char === '"') {
      inString = !inString
      continue
    }
    if (inString) continue
    if (char === "{") depth++
    if (char === "}") {
      depth--
      if (depth === 0) {
        end = index + 1
        break
      }
    }
  }

  if (end < 0) return null

  try {
    return JSON.parse(html.slice(start, end)) as Record<string, unknown>
  } catch {
    return null
  }
}

function parseOfficePreview(html: string, sharePointHost: string): OfficePreview | null {
  const context = extractWopiContext(html)
  if (!context) return null

  const webAppUrl = typeof context.WebAppUrl === "string" ? context.WebAppUrl : null
  if (!webAppUrl) return null

  const authIndex = html.indexOf("wopiAuthInfo")
  if (authIndex < 0) return null
  const authChunk = html.slice(authIndex, authIndex + 6000)
  const accessToken = authChunk.match(/AccessToken\s*:\s*'([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)'/)?.[1]
  const expiryRaw = authChunk.match(/AccessTokenExpiry\s*:\s*(\d+)/)?.[1]
  const expiresAt = expiryRaw ? Number(expiryRaw) : NaN

  if (!accessToken || !Number.isFinite(expiresAt) || expiresAt <= Date.now() + 60_000) return null

  let frame: URL
  try {
    frame = new URL(webAppUrl)
  } catch {
    return null
  }

  if (frame.protocol !== "https:") return null
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.officeapps\.live\.com$/i.test(frame.hostname)) return null
  if (!/\.aspx$/i.test(frame.pathname)) return null

  // The WOPI source must stay on the tenant site this link belongs to.
  const wopiSource = frame.searchParams.get("WOPISrc")
  try {
    if (!wopiSource || new URL(wopiSource).hostname.toLowerCase() !== sharePointHost.toLowerCase()) {
      return null
    }
  } catch {
    return null
  }

  frame.searchParams.set("access_token", accessToken)
  return { embedUrl: frame.toString(), expiresAt }
}

// MediaTA answers with CORS enabled and byte-range support, so the browser can
// stream the document straight from it. Confirm the URL is readable before
// handing it to the viewer.
async function isDocumentReachable(documentUrl: string): Promise<boolean> {
  try {
    const response = await fetch(documentUrl, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(ONEDRIVE_REQUEST_TIMEOUT_MS),
      headers: { Range: "bytes=0-0", "User-Agent": ONEDRIVE_USER_AGENT },
    })
    response.body?.cancel().catch(() => {})
    const contentLength = response.headers.get("content-length")
    const hasContent =
      response.status === 206 || (contentLength !== null && Number(contentLength) > 0)
    return (response.status === 200 || response.status === 206) && hasContent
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

  if (input.protocol !== "https:" || !isAllowedOneDriveHost(input.hostname)) {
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

  const officePreview = parseOfficePreview(viewerPage.html, input.hostname)
  if (officePreview) {
    const cacheExpiry = Math.min(Date.now() + CACHE_TTL_MS, officePreview.expiresAt - 60_000)
    if (cacheExpiry > Date.now()) {
      documentCache.set(cacheKey, {
        value: { embedUrl: officePreview.embedUrl, officePreview: true },
        expiresAt: cacheExpiry,
      })
    }
    return NextResponse.json({ embedUrl: officePreview.embedUrl, officePreview: true })
  }

  const config = parseSharePointViewerConfig(viewerPage.html)
  if (!config) {
    return NextResponse.json(
      {
        openUrl: input.toString(),
        error: "This OneDrive document could not be prepared for in-app preview.",
      },
      { status: 422 }
    )
  }

  const resolved: ResolvedDocument = {
    documentUrl: buildDocumentUrl(config),
    fileType: config.fileType,
  }

  if (!(await isDocumentReachable(resolved.documentUrl))) {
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
