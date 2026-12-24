"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getOneDriveEmbedUrl } from "@/lib/cloud-document-links";

interface OneDriveViewerProps {
  url: string;
  title: string;
}

export function OneDriveViewer({ url, title }: OneDriveViewerProps) {
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function resolveEmbedUrl() {
      setEmbedUrl(null);
      setError(null);

      const direct = getOneDriveEmbedUrl(url);
      if (direct) {
        if (!cancelled) setEmbedUrl(direct);
        return;
      }

      try {
        const response = await fetch(`/api/onedrive/resolve?url=${encodeURIComponent(url)}`);
        const payload = await response.json().catch(() => null);
        if (cancelled) return;

        if (response.ok && payload?.embedUrl) {
          setEmbedUrl(payload.embedUrl);
        } else {
          setError(
            "Could not prepare this OneDrive link for viewing. In OneDrive open Share → Embed and paste the embed link or iframe code, and make sure sharing is set to \"Anyone with the link\"."
          );
        }
      } catch {
        if (!cancelled) {
          setError("Could not prepare this OneDrive link for viewing.");
        }
      }
    }

    resolveEmbedUrl();
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isFullscreen]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen(prev => !prev);
  }, []);

  if (error) {
    return (
      <div className="h-full flex items-center justify-center bg-slate-100">
        <div className="text-center p-6 max-w-md">
          <div className="w-16 h-16 mx-auto mb-4 bg-red-100 rounded-full flex items-center justify-center">
            <FileText className="w-8 h-8 text-red-500" />
          </div>
          <h3 className="text-lg font-medium text-slate-800 mb-2">Unable to Load Document</h3>
          <p className="text-sm text-slate-500">{error}</p>
        </div>
      </div>
    );
  }

  if (!embedUrl) {
    return (
      <div className="h-full flex items-center justify-center bg-slate-100">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  // Sandbox omits allow-downloads so the embedded viewer cannot download the file.
  const iframeSandbox = "allow-scripts allow-same-origin allow-presentation";

  const fullscreenOverlay = isFullscreen
    ? createPortal(
        <div className="fixed inset-0 z-[9999] bg-black flex flex-col">
          <div className="flex-shrink-0 h-14 bg-slate-900 flex items-center justify-between px-4 border-b border-slate-700">
            <h3 className="text-white font-medium truncate">{title}</h3>
            <Button
              variant="default"
              size="sm"
              className="bg-red-600 hover:bg-red-700 text-white border-0 font-medium"
              onClick={toggleFullscreen}
            >
              <Minimize2 className="h-4 w-4 mr-2" />
              Collapse / Exit
            </Button>
          </div>

          <div className="flex-1 relative">
            <iframe
              src={embedUrl}
              className="w-full h-full border-0"
              allow="autoplay; fullscreen"
              allowFullScreen
              sandbox={iframeSandbox}
              title={title}
            />
            {/* Keep OneDrive's download/open-in-OneDrive controls out of reach. */}
            <div className="absolute top-0 right-0 w-16 h-14 bg-slate-900 z-10" />
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      {fullscreenOverlay}
      <div className="h-full w-full bg-slate-900 relative" onContextMenu={(e) => e.preventDefault()}>
        <Button
          variant="secondary"
          size="sm"
          className="absolute top-2 right-14 z-10 bg-slate-800/80 hover:bg-slate-700 text-white border-0"
          onClick={toggleFullscreen}
        >
          <Maximize2 className="h-4 w-4 mr-2" />
          Expand
        </Button>

        {/* Keep OneDrive's download/open-in-OneDrive controls out of reach. */}
        <div className="absolute top-0 right-0 w-16 h-14 bg-slate-900 z-[5]" />

        <iframe
          src={embedUrl}
          className="w-full h-full border-0"
          allow="autoplay; fullscreen"
          allowFullScreen
          sandbox={iframeSandbox}
          title={title}
        />
      </div>
    </>
  );
}
