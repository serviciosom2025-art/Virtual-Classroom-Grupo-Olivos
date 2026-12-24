"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ExternalLink, FileVideo } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isOneDriveDocumentUrl } from "@/lib/cloud-document-links";

interface ExternalVideoPlayerProps {
  url: string;
  title?: string;
}

type PlaybackSource =
  | { kind: "iframe"; src: string }
  | { kind: "video"; src: string }
  | { kind: "open"; href: string; message?: string };

interface OneDriveVideoResponse {
  streamUrl?: string;
  embedUrl?: string;
  openUrl?: string;
  error?: string;
}

function getGoogleDriveEmbedUrl(url: string): string | null {
  const patterns = [
    /drive\.google\.com\/file\/d\/([^/?#]+)/,
    /drive\.google\.com\/open\?id=([^&#]+)/,
    /drive\.google\.com\/uc\?(?:[^#]*&)?id=([^&#]+)/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match?.[1]) {
      return `https://drive.google.com/file/d/${match[1]}/preview`;
    }
  }
  return null;
}

export function ExternalVideoPlayer({ url, title }: ExternalVideoPlayerProps) {
  const [source, setSource] = useState<PlaybackSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const googleEmbed = getGoogleDriveEmbedUrl(url);
    if (googleEmbed) {
      setSource({ kind: "iframe", src: googleEmbed });
      setLoading(false);
      setError(null);
      return;
    }

    if (!isOneDriveDocumentUrl(url)) {
      setSource({ kind: "iframe", src: url });
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setSource(null);
    setError(null);
    setLoading(true);

    async function resolveOneDriveVideo() {
      try {
        const response = await fetch(`/api/onedrive/video?url=${encodeURIComponent(url)}`, {
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => null)) as OneDriveVideoResponse | null;
        if (controller.signal.aborted) return;

        if (response.ok && payload?.streamUrl) {
          setSource({ kind: "video", src: payload.streamUrl });
        } else if (response.ok && payload?.embedUrl) {
          setSource({ kind: "iframe", src: payload.embedUrl });
        } else if (payload?.openUrl) {
          setSource({ kind: "open", href: payload.openUrl, message: payload.error });
        } else {
          setError(payload?.error || "Could not prepare this OneDrive video for playback.");
        }
      } catch {
        if (!controller.signal.aborted) {
          setError("Could not prepare this OneDrive video for playback. Check your connection and try again.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    resolveOneDriveVideo();
    return () => controller.abort();
  }, [url]);

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-full bg-muted/50 rounded-lg p-8">
        <AlertCircle className="h-12 w-12 text-destructive mb-4" />
        <p className="text-lg font-medium mb-2">Unable to load video</p>
        <p className="text-sm text-muted-foreground text-center mb-4 max-w-md">{error}</p>
        <Button asChild variant="outline" size="sm">
          <a href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="h-4 w-4 mr-2" />
            Open in new tab
          </a>
        </Button>
      </div>
    );
  }

  if (source?.kind === "open") {
    return (
      <div className="h-full flex items-center justify-center bg-slate-100 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <div className="w-16 h-16 mx-auto mb-4 bg-blue-50 rounded-full flex items-center justify-center">
            <FileVideo className="w-8 h-8 text-blue-600" />
          </div>
          <h3 className="text-lg font-semibold text-slate-900 mb-2">Watch this video in OneDrive</h3>
          <p className="text-sm text-slate-600 leading-relaxed mb-5">
            {source.message ||
              "Microsoft does not allow this OneDrive video to play inside another site. Open it in OneDrive in a new tab."}
          </p>
          <Button asChild className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white">
            <a href={source.href} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="w-4 h-4 mr-2" />
              Open in OneDrive
            </a>
          </Button>
        </div>
      </div>
    );
  }

  if (loading || !source) {
    return (
      <div className="relative w-full h-full bg-black overflow-hidden">
        <div className="absolute inset-0 flex items-center justify-center bg-black">
          <div className="flex flex-col items-center gap-3">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-white"></div>
            <p className="text-white text-sm">Loading video...</p>
          </div>
        </div>
      </div>
    );
  }

  if (source.kind === "video") {
    return (
      <div className="relative w-full h-full bg-black overflow-hidden">
        <video
          src={source.src}
          controls
          playsInline
          preload="metadata"
          className="w-full h-full bg-black object-contain"
          aria-label={title || "External video"}
          onError={() =>
            setError(
              "The video could not be played. Make sure the file is shared with \"Anyone with the link\" and try again."
            )
          }
        />
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-black overflow-hidden">
      <iframe
        src={source.src}
        className="w-full h-full"
        allow="autoplay; encrypted-media; fullscreen"
        allowFullScreen
        title={title || "External Video"}
        style={{ border: "none" }}
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
      />
      {/* Cover overlay to hide SharePoint/OneDrive pop-up button in top-right corner */}
      <div className="absolute top-0 right-0 w-20 h-16 bg-black z-30" style={{ pointerEvents: "none" }} />
      {/* Overlay to prevent right-click and interactions that could reveal URL */}
      <div
        className="absolute inset-0 z-20 pointer-events-none"
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}
