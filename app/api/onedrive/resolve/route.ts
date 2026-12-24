import { NextRequest, NextResponse } from "next/server"
import { getOneDriveEmbedUrl, normalizeDocumentLinkInput } from "@/lib/cloud-document-links"

const ALLOWED_HOSTS = new Set(["1drv.ms", "onedrive.live.com", "onedrive.com"])
const MAX_REDIRECTS = 8
const REQUEST_TIMEOUT_MS = 8000
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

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

// SharePoint/OneDrive for Business sets X-Frame-Options: SAMEORIGIN on every
// viewer page, so those links cannot be embedded and must be opened in a tab.
// Their viewer pages are the ones that still make sense to hand to a browser;
// embed.aspx and the sign-in pages are not.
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

export async function GET(request: NextRequest) {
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

  const sharePoint = isSharePointHost(input.hostname)
  if (sharePoint && !isSharePointViewerPath(input.pathname)) {
    return NextResponse.json(
      { error: "This SharePoint link has no viewer page. Use Share → Copy link instead of the Embed code." },
      { status: 422 }
    )
  }

  // SharePoint guest links redeem themselves through guestaccess.aspx, which
  // sets a FedAuth cookie before redirecting back to onedrive.aspx. Without
  // carrying that cookie the two pages bounce back and forth forever.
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
      break
    }

    collectCookies(response, cookies)

    const location = response.headers.get("location")
    response.body?.cancel().catch(() => {})

    if (!location) {
      if (response.status !== 200) break

      if (!sharePoint) {
        return NextResponse.json({ openUrl: current.toString() })
      }

      if (isSharePointViewerPath(current.pathname)) {
        return NextResponse.json({ openUrl: input.toString() })
      }
      break
    }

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

    if (sharePoint && !isSharePointViewerPath(current.pathname)) {
      break
    }
  }

  return NextResponse.json(
    {
      error:
        "Could not open this OneDrive link. Make sure the file is shared with \"Anyone with the link\" and paste the link from Share → Copy link (not the Embed code).",
    },
    { status: 422 }
  )
}
