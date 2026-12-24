export const ONEDRIVE_ALLOWED_HOSTS = new Set([
  "1drv.ms",
  "onedrive.live.com",
  "onedrive.com",
  "photos.onedrive.com",
])
export const ONEDRIVE_MAX_REDIRECTS = 8
export const ONEDRIVE_REQUEST_TIMEOUT_MS = 8000
export const ONEDRIVE_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
export const SHAREPOINT_DEFAULT_MEDIA_BASE = "https://centralus1-mediap.svc.ms"

export function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "")
}

export function isAllowedOneDriveHost(hostname: string): boolean {
  const host = normalizeHostname(hostname)
  return ONEDRIVE_ALLOWED_HOSTS.has(host) || host.endsWith(".sharepoint.com")
}

export function isSharePointHost(hostname: string): boolean {
  return normalizeHostname(hostname).endsWith(".sharepoint.com")
}

// SharePoint/OneDrive for Business viewer pages send X-Frame-Options: SAMEORIGIN,
// so they cannot be embedded. Their viewer pages are the ones that still make
// sense to hand to a browser; embed.aspx and sign-in pages are not.
export function isSharePointViewerPath(pathname: string): boolean {
  const lower = pathname.toLowerCase()
  if (lower.includes("/embed.aspx")) return false
  return (
    /\/(onedrive|doc|wopiframe|guestaccess|stream)\.aspx$/.test(lower) || /^\/:[a-z]:\//.test(lower)
  )
}

export function collectOneDriveCookies(response: Response, cookies: Map<string, string>) {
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

export async function loadSharePointViewerPage(
  input: URL
): Promise<{ html: string } | { openUrl: string } | null> {
  // SharePoint guest links redeem themselves through guestaccess.aspx, which
  // sets a FedAuth cookie before redirecting back to onedrive.aspx. Without
  // carrying that cookie the two pages bounce back and forth forever.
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
      return null
    }

    collectOneDriveCookies(response, cookies)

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

    if (next.protocol !== "https:" || !isAllowedOneDriveHost(next.hostname)) {
      return null
    }

    current = next

    if (!isSharePointViewerPath(current.pathname)) {
      return { openUrl: input.toString() }
    }
  }

  return { openUrl: input.toString() }
}

export interface SharePointViewerConfig {
  spItemUrl: string
  accessToken: string
  mediaBaseUrl: string
  callerStack: string
  farmId: string
  fileType: string
  ctag: string
  transformUrl: string | null
}

// The viewer page embeds the signed-in viewer configuration as JSON: the drive
// item URL, a MediaTA access token, the MediaTA host and the input file type.
// Classic onedrive.aspx pages expose those as `.mediaBaseUrl`, `.callerStack`
// and `.fileType`; Stream pages (stream.aspx) instead carry them inside the
// `.transformUrl` thumbnail request (origin, cs, inputFormat, farmid).
export function parseSharePointViewerConfig(html: string): SharePointViewerConfig | null {
  const unescaped = html
    .replace(/\\u002f/gi, "/")
    .replace(/\\u0026/gi, "&")
    .replace(/\\"/g, '"')
    .replace(/\\\//g, "/")
  const pick = (pattern: RegExp) => unescaped.match(pattern)?.[1] ?? null

  const spItemUrl = pick(/\.spItemUrl"\s*:\s*"([^"]+)"/)
  const accessToken = pick(/\.driveAccessToken"\s*:\s*"([^"]+)"/)
  // The version tag is stored as \u0022c:{GUID},2\u0022 (literal quotes in the value).
  const ctag = (pick(/\.ctag"\s*:\s*"([^"]+)"/) ?? "").replace(/\\u0022/gi, '"')
  const transformUrlRaw = pick(/\.transformUrl"\s*:\s*"([^"]+)"/)

  let transform: URL | null = null
  if (transformUrlRaw) {
    try {
      transform = new URL(transformUrlRaw)
    } catch {
      transform = null
    }
  }

  const mediaBaseUrl =
    pick(/\.mediaBaseUrl"\s*:\s*"([^"]+)"/) ?? transform?.origin ?? SHAREPOINT_DEFAULT_MEDIA_BASE
  const callerStack =
    pick(/\.callerStack"\s*:\s*"([^"]+)"/) ?? transform?.searchParams.get("cs") ?? "fFNQTw"
  const farmId = unescaped.match(/farmid=(\d+)/)?.[1] ?? null
  const fileType = (
    pick(/\.fileType"\s*:\s*"([^"]+)"/) ??
    transform?.searchParams.get("inputFormat") ??
    ""
  ).toLowerCase()

  if (!spItemUrl || !accessToken || !farmId || !fileType) return null
  // Classic onedrive.aspx pages embed `access_token=<token>`; Stream pages embed the bare token.
  const tokenValue = accessToken.startsWith("access_token=")
    ? accessToken.slice("access_token=".length)
    : accessToken
  if (!/^[A-Za-z0-9._-]+$/.test(tokenValue)) return null

  let item: URL
  try {
    item = new URL(spItemUrl)
  } catch {
    return null
  }
  if (item.protocol !== "https:" || !isSharePointHost(item.hostname)) return null

  let media: URL
  try {
    media = new URL(mediaBaseUrl)
  } catch {
    return null
  }
  if (media.protocol !== "https:" || !media.hostname.toLowerCase().endsWith(".svc.ms")) return null

  return {
    spItemUrl,
    accessToken: `access_token=${tokenValue}`,
    mediaBaseUrl: media.origin,
    callerStack,
    farmId,
    fileType,
    ctag,
    transformUrl: transform ? transform.toString() : null,
  }
}

const VIDEO_FILE_TYPES = new Set([
  "mp4",
  "m4v",
  "mov",
  "webm",
  "avi",
  "wmv",
  "mkv",
  "mpg",
  "mpeg",
  "3gp",
  "3g2",
  "ogv",
  "ts",
])

export function isVideoFileType(fileType: string): boolean {
  return VIDEO_FILE_TYPES.has(fileType.toLowerCase().replace(/^\./, ""))
}
