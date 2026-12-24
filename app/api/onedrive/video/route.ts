import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { getOneDriveEmbedUrl, normalizeDocumentLinkInput } from "@/lib/cloud-document-links"
import {
  isAllowedOneDriveHost,
  isSharePointHost,
  isSharePointViewerPath,
  isVideoFileType,
  loadSharePointViewerPage,
  ONEDRIVE_MAX_REDIRECTS,
  ONEDRIVE_REQUEST_TIMEOUT_MS,
  ONEDRIVE_USER_AGENT,
  parseSharePointViewerConfig,
  type SharePointViewerConfig,
} from "@/lib/onedrive-viewer"

function looksLikeStreamContentType(contentType: string | null): boolean {
  if (!contentType) return false
  const lower = contentType.toLowerCase()
  if (lower.includes("text/html") || lower.includes("application/json")) return false
  return (
    lower.startsWith("video/") ||
    lower.startsWith("application/octet-stream") ||
    lower.startsWith("binary/octet-stream")
  )
}

// MediaTA answers with CORS and byte-range support, so the browser can stream
// the video straight from it. Confirm the URL actually serves video bytes
// before handing it to the player.
async function isVideoStreamReachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(ONEDRIVE_REQUEST_TIMEOUT_MS),
      headers: {
        Range: "bytes=0-1023",
        Accept: "*/*",
        "User-Agent": ONEDRIVE_USER_AGENT,
      },
    })
    const contentType = response.headers.get("content-type")
    const hasRange = response.headers.get("content-range") !== null
    response.body?.cancel().catch(() => {})
    if (response.status !== 200 && response.status !== 206) return false
    return looksLikeStreamContentType(contentType) || hasRange
  } catch {
    return false
  }
}

// Stream/SharePoint videos are served by MediaTA as an AES-128 HLS stream.
// The player builds the manifest URL from the page's `.transformUrl`, keeping
// its provider/docid/tempauth query and swapping the endpoint + player params.
function buildSharePointHlsManifestUrl(config: SharePointViewerConfig): string | null {
  if (!config.transformUrl) return null
  let manifest: URL
  try {
    manifest = new URL(config.transformUrl)
  } catch {
    return null
  }
  manifest.pathname = "transform/videomanifest"
  const params = manifest.searchParams
  params.set("cTag", config.ctag)
  params.set("action", "Access")
  params.set("part", "index")
  params.set("format", "hls-vnext")
  params.set("altTranscode", "1")
  params.set("useScf", "true")
  params.set("pretranscode", "0")
  params.set("transcodeahead", "0")
  params.set("enableCdn", "1")
  params.set("hybridPlayback", "false")
  return manifest.toString()
}

async function isHlsManifestReachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(ONEDRIVE_REQUEST_TIMEOUT_MS),
      headers: { Accept: "application/vnd.apple.mpegurl,*/*", "User-Agent": ONEDRIVE_USER_AGENT },
    })
    const contentType = (response.headers.get("content-type") || "").toLowerCase()
    if (!response.ok || !contentType.includes("mpegurl")) {
      response.body?.cancel().catch(() => {})
      return false
    }
    const manifest = await response.text()
    return manifest.includes("#EXTM3U")
  } catch {
    return false
  }
}

function buildSharePointStreamCandidates(config: SharePointViewerConfig): string[] {
  const params = new URLSearchParams({
    provider: "spo",
    farmid: config.farmId,
    inputFormat: config.fileType || "mp4",
    cs: config.callerStack,
    docid: config.spItemUrl,
  })

  const separator = config.spItemUrl.includes("?") ? "&" : "?"
  return [
    `${config.mediaBaseUrl}/transform/passthrough?${params.toString()}&${config.accessToken}`,
    `${config.spItemUrl.replace(/\/$/, "")}/content${separator}${config.accessToken}`,
  ]
}

type ResolvedSharePointVideo =
  | { hlsUrl: string }
  | { streamUrl: string }
  | { embedUrl: string }
  | { openUrl: string; error: string }

async function resolveSharePointVideo(input: URL): Promise<ResolvedSharePointVideo> {
  if (!isSharePointViewerPath(input.pathname)) {
    return {
      openUrl: input.toString(),
      error: "This SharePoint link has no viewer page. Use Share → Copy link instead of the Embed code.",
    }
  }

  const viewerPage = await loadSharePointViewerPage(input)
  if (!viewerPage) {
    return {
      openUrl: input.toString(),
      error:
        'Could not open this OneDrive link. Make sure the video is shared with "Anyone with the link" and paste the link from Share → Copy link.',
    }
  }

  if ("openUrl" in viewerPage) {
    return {
      openUrl: viewerPage.openUrl,
      error: "This OneDrive video could not be prepared for in-app playback.",
    }
  }

  const config = parseSharePointViewerConfig(viewerPage.html)
  if (!config || (config.fileType && !isVideoFileType(config.fileType))) {
    return {
      openUrl: input.toString(),
      error: "This OneDrive link does not point to a video file that can be played here.",
    }
  }

  const hlsManifestUrl = buildSharePointHlsManifestUrl(config)
  if (hlsManifestUrl && (await isHlsManifestReachable(hlsManifestUrl))) {
    return { hlsUrl: hlsManifestUrl }
  }

  for (const candidate of buildSharePointStreamCandidates(config)) {
    if (await isVideoStreamReachable(candidate)) {
      return { streamUrl: candidate }
    }
  }

  return {
    openUrl: input.toString(),
    error:
      "Microsoft did not allow this OneDrive video to stream inside the classroom. Check the sharing permissions or open it in OneDrive.",
  }
}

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

async function resolvePersonalOneDriveVideo(input: URL): Promise<ResolvedSharePointVideo> {
  const directEmbedUrl = getOneDriveEmbedUrl(input.toString())
  if (directEmbedUrl) {
    if (await isEmbedPageAvailable(directEmbedUrl)) {
      return { embedUrl: directEmbedUrl }
    }
    return {
      openUrl: input.toString(),
      error: "Microsoft no longer allows this OneDrive embed link to play inside another site.",
    }
  }

  let current = input
  for (let hop = 0; hop < ONEDRIVE_MAX_REDIRECTS; hop++) {
    let response: Response
    try {
      response = await fetch(current.toString(), {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(ONEDRIVE_REQUEST_TIMEOUT_MS),
        headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": ONEDRIVE_USER_AGENT },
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

    if (next.protocol !== "https:" || !isAllowedOneDriveHost(next.hostname)) break
    current = next

    if (isSharePointHost(current.hostname)) {
      return resolveSharePointVideo(current)
    }

    const embedUrl = getOneDriveEmbedUrl(current.toString())
    if (embedUrl) {
      if (await isEmbedPageAvailable(embedUrl)) {
        return { embedUrl }
      }
      break
    }
  }

  return {
    openUrl: input.toString(),
    error:
      'Microsoft now blocks modern OneDrive video links from playing inside other sites. In OneDrive use Share → Embed, or upload the video directly.',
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

  const result = isSharePointHost(input.hostname)
    ? await resolveSharePointVideo(input)
    : await resolvePersonalOneDriveVideo(input)

  if ("streamUrl" in result || "embedUrl" in result || "hlsUrl" in result) {
    return NextResponse.json(result)
  }

  return NextResponse.json(result, { status: 422 })
}

export const dynamic = "force-dynamic"
