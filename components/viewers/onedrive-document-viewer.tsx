"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Document, Page, pdfjs } from "react-pdf";
import { ChevronLeft, ChevronRight, FileText, Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";

const MIN_PAGE_WIDTH = 280;
const MAX_PAGE_WIDTH = 920;

interface OneDriveDocumentViewerProps {
  url: string;
  title: string;
}

export function OneDriveDocumentViewer({ url, title }: OneDriveDocumentViewerProps) {
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [pageWidth, setPageWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNumPages(0);
    setCurrentPage(1);
    setHasError(false);
  }, [url]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    const updateWidth = () => {
      const available = element.clientWidth - 32;
      setPageWidth(Math.round(Math.min(MAX_PAGE_WIDTH, Math.max(MIN_PAGE_WIDTH, available))));
    };

    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isFullscreen]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [currentPage]);

  const goToPage = useCallback(
    (page: number) => {
      const lastPage = numPages || 1;
      setCurrentPage(Math.min(Math.max(1, page), lastPage));
    },
    [numPages]
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isFullscreen) {
        setIsFullscreen(false);
        return;
      }
      if (event.key === "ArrowRight") goToPage(currentPage + 1);
      if (event.key === "ArrowLeft") goToPage(currentPage - 1);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentPage, goToPage, isFullscreen]);

  const viewer = (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-[9999] flex flex-col bg-slate-900"
          : "relative flex h-full w-full min-w-0 flex-col bg-slate-900"
      }
      onContextMenu={(event) => event.preventDefault()}
    >
      {isFullscreen && (
        <div className="flex h-14 flex-shrink-0 items-center justify-between border-b border-slate-700 bg-slate-900 px-4">
          <h3 className="truncate font-medium text-white">{title}</h3>
          <Button
            variant="default"
            size="sm"
            className="border-0 bg-red-600 font-medium text-white hover:bg-red-700"
            onClick={() => setIsFullscreen(false)}
          >
            <Minimize2 className="mr-2 h-4 w-4" />
            Collapse / Exit
          </Button>
        </div>
      )}

      {!isFullscreen && (
        <Button
          variant="secondary"
          size="sm"
          className="absolute right-14 top-2 z-10 border-0 bg-slate-800/80 text-white hover:bg-slate-700"
          onClick={() => setIsFullscreen(true)}
        >
          <Maximize2 className="mr-2 h-4 w-4" />
          Expand
        </Button>
      )}

      <div className="relative min-h-0 min-w-0 flex-1">
        <div ref={scrollRef} className="absolute inset-0 overflow-auto">
          {hasError ? (
            <div className="flex h-full items-center justify-center p-6">
              <div className="max-w-md text-center">
                <FileText className="mx-auto mb-3 h-10 w-10 text-slate-400" />
                <p className="text-sm text-slate-300">This document could not be displayed.</p>
              </div>
            </div>
          ) : (
            <Document
              file={url}
              onLoadSuccess={({ numPages: total }) => {
                setNumPages(total);
                setCurrentPage(1);
              }}
              onLoadError={() => setHasError(true)}
              loading={
                <div className="flex h-full items-center justify-center py-16">
                  <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-white/70" />
                </div>
              }
            >
              {pageWidth > 0 && (
                <div className="flex justify-center p-4 sm:p-6">
                  <Page
                    pageNumber={currentPage}
                    width={pageWidth}
                    renderAnnotationLayer={false}
                    renderTextLayer={false}
                    className="overflow-hidden rounded-sm shadow-2xl"
                  />
                </div>
              )}
            </Document>
          )}
        </div>
      </div>

      {numPages > 1 && (
        <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-slate-950/90 px-2 py-1 text-white shadow-lg ring-1 ring-white/10">
          <button
            type="button"
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            aria-label="Previous page"
            className="rounded-full p-1.5 transition-colors hover:bg-white/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="px-2 text-sm tabular-nums">
            {`Page ${currentPage} / ${numPages}`}
          </span>
          <button
            type="button"
            onClick={() => goToPage(currentPage + 1)}
            disabled={currentPage >= numPages}
            aria-label="Next page"
            className="rounded-full p-1.5 transition-colors hover:bg-white/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );

  // The preview card is sticky, which traps fixed-position overlays under the
  // app sidebar and navbar, so the expanded viewer mounts on document.body.
  return isFullscreen ? createPortal(viewer, document.body) : viewer;
}
