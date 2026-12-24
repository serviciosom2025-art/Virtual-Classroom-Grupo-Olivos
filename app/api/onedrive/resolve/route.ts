import { NextRequest, NextResponse } from "next/server"
import { getOneDriveEmbedUrl, normalizeDocumentLinkInput } from "@/lib/cloud-document-links"
import {
  isAllowedOneDriveHost,
  isSharePointHost,
  isSharePointViewerPath,
  ONEDRIVE_MAX_REDIRECTS,
  ONEDRIVE_REQUEST_TIMEOUT_MS,
  ONEDRIVE_USER_AGENT,
} from "@/lib/onedrive-viewer"

async function isEmbedPageAvailable(embedUrl: string): Promise<boolean> {
  try {
    const response = await fetch(embedUrl, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(ONEDRIVE_REQUEST_TIMEOUT_MS),
      headers: { "User-Agent": ONEDRIVE_USER_AGENT },
    })
    const location = response.headers.get("location") || ""
    response.body?.cancel().catch(() => {})
    if (location.toLowerCase().includes("embedservererror")) return false
    return response.status === 200
  } catch {
    return false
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

  if (input.protocol !== "https:" || !isAllowedOneDriveHost(input.hostname)) {
    return NextResponse.json({ error: "Unsupported URL" }, { status: 400 })
  }

  const directEmbedUrl = getOneDriveEmbedUrl(input.toString())
  if (directEmbedUrl) {
    if (await isEmbedPageAvailable(directEmbedUrl)) {
      return NextResponse.json({ embedUrl: directEmbedUrl })
    }
    return NextResponse.json({ openUrl: input.toString() })
  }

  const sharePoint = isSharePointHost(input.hostname)
  if (sharePoint && !isSharePointViewerPath(input.pathname)) {
    return NextResponse.json(
      { error: "This SharePoint link has no viewer page. Use Share → Copy link instead of the Embed code." },
      { status: 422 }
    )
  }

  const cookies = new Map<string, string>()
  let current = input

  for (let hop = 0; hop < ONEDRIVE_MAX_REDIRECTS; hop++) {
    let response: Response
    try {
      response = await fetch(current.toString(), {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(ONEDRIVE_REQUEST_TIMEOUT_MS),
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": ONEDRIVE_USER_AGENT,
          ...(cookies.size
            ? { Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; ") }
            : {}),
        },
      })
    } catch {
      break
    }

    const setCookies =
      typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : []
    for (const header of setCookies) {
      const [pair] = header.split(";")
      const separator = pair.indexOf("=")
      if (separator > 0) {
        cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim())
      }
    }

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
    if (next.protocol !== "https:" || !isAllowedOneDriveHost(next.hostname)) {
      break
    }

    current = next

    const embedUrl = getOneDriveEmbedUrl(current.toString())
    if (embedUrl) {
      if (await isEmbedPageAvailable(embedUrl)) {
        return NextResponse.json({ embedUrl })
      }
      return NextResponse.json({ openUrl: current.toString() })
    }

    if (sharePoint && !isSharePointViewerPath(current.pathname)) {
      break
    }
  }

  return NextResponse.json(
    {
      error:
        'Could not open this OneDrive link. Make sure the file is shared with "Anyone with the link" and paste the link from Share → Copy link (not the Embed code).',
    },
    { status: 422 }
  )
}
