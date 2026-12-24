import { NextRequest, NextResponse } from "next/server"
import { getOneDriveEmbedUrl, normalizeDocumentLinkInput } from "@/lib/cloud-document-links"

const ALLOWED_HOSTS = new Set(["1drv.ms", "onedrive.live.com", "onedrive.com"])
const MAX_REDIRECTS = 5
const REQUEST_TIMEOUT_MS = 8000

function isAllowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "")
  return ALLOWED_HOSTS.has(host) || host.endsWith(".sharepoint.com")
}

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url")
  if (!rawUrl) {
    return NextResponse.json({ error: "Missing URL" }, { status: 400 })
  }

  const normalized = normalizeDocumentLinkInput(rawUrl)
  let current: URL
  try {
    current = new URL(normalized)
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 })
  }

  if (current.protocol !== "https:" || !isAllowedHost(current.hostname)) {
    return NextResponse.json({ error: "Unsupported URL" }, { status: 400 })
  }

  const directEmbedUrl = getOneDriveEmbedUrl(current.toString())
  if (directEmbedUrl) {
    return NextResponse.json({ embedUrl: directEmbedUrl })
  }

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
          "User-Agent": "Mozilla/5.0 (compatible; VirtualClassroom/1.0)",
        },
      })
    } catch {
      break
    }

    const location = response.headers.get("location")
    response.body?.cancel().catch(() => {})

    if (!location) break

    let next: URL
    try {
      next = new URL(location, current)
    } catch {
      break
    }

    // Only follow redirects that stay on Microsoft OneDrive/SharePoint hosts.
    if (next.protocol !== "https:" || !isAllowedHost(next.hostname)) {
      break
    }

    current = next

    const embedUrl = getOneDriveEmbedUrl(current.toString())
    if (embedUrl) {
      return NextResponse.json({ embedUrl })
    }
  }

  return NextResponse.json(
    { error: "This OneDrive link cannot be embedded for viewing." },
    { status: 422 }
  )
}
