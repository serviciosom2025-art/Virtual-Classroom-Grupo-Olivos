"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { Play, Pause, Volume2, VolumeX, Maximize, Minimize, SkipBack, SkipForward, AlertCircle, X } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { createPortal } from "react-dom";
import type Hls from "hls.js";

interface VideoPlayerProps {
  url: string;
  canDownload?: boolean;
  hls?: boolean;
}

export function VideoPlayer({ url, canDownload = true, hls = false }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Detect mobile device
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // Handle escape key to exit CSS fullscreen
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullscreen && isMobile) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, isMobile]);

  // Lock body scroll when in mobile fullscreen
  useEffect(() => {
    if (isFullscreen && isMobile) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isFullscreen, isMobile]);

  // HLS streams are attached through hls.js (MSE); browsers without MSE fall
  // back to native HLS when available (Safari/iOS).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hls) return;

    let player: Hls | null = null;
    let cancelled = false;
    setError(null);
    setIsLoading(true);

    import("hls.js")
      .then(({ default: HlsPlayer }) => {
        if (cancelled) return;
        if (HlsPlayer.isSupported()) {
          player = new HlsPlayer();
          player.on(HlsPlayer.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              setIsLoading(false);
              setError("Failed to load video. The file may be corrupted or in an unsupported format.");
            }
          });
          player.loadSource(url);
          player.attachMedia(video);
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = url;
        } else {
          setIsLoading(false);
          setError("Your browser cannot play this video format.");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsLoading(false);
          setError("Could not prepare this video for playback. Please try again.");
        }
      });

    return () => {
      cancelled = true;
      player?.destroy();
    };
  }, [url, hls]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleTimeUpdate = () => setCurrentTime(video.currentTime);
    const handleLoadedMetadata = () => {
      setDuration(video.duration);
      setIsLoading(false);
    };
    const handleEnded = () => setIsPlaying(false);
    const handleCanPlay = () => setIsLoading(false);
    const handleWaiting = () => setIsLoading(true);
    const handlePlaying = () => setIsLoading(false);
    const handleError = () => {
      setIsLoading(false);
      setError("Failed to load video. The file may be corrupted or in an unsupported format.");
    };

    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    video.addEventListener("ended", handleEnded);
    video.addEventListener("canplay", handleCanPlay);
    video.addEventListener("waiting", handleWaiting);
    video.addEventListener("playing", handlePlaying);
    video.addEventListener("error", handleError);

    return () => {
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      video.removeEventListener("ended", handleEnded);
      video.removeEventListener("canplay", handleCanPlay);
      video.removeEventListener("waiting", handleWaiting);
      video.removeEventListener("playing", handlePlaying);
      video.removeEventListener("error", handleError);
    };
  }, []);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;

    if (isPlaying) {
      video.pause();
    } else {
      video.play().catch((err) => {
        console.error("Play error:", err);
        setError("Unable to play video. Please try again.");
      });
    }
    setIsPlaying(!isPlaying);
  };

  const handleSeek = (value: number[]) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = value[0];
    setCurrentTime(value[0]);
  };

  const handleVolumeChange = (value: number[]) => {
    const video = videoRef.current;
    if (!video) return;
    const newVolume = value[0];
    video.volume = newVolume;
    setVolume(newVolume);
    setIsMuted(newVolume === 0);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const toggleFullscreen = useCallback(async () => {
    // ALWAYS use CSS-based fullscreen when downloads are disabled
    // This prevents mobile browsers from showing native controls with download options
    if (!canDownload) {
      setIsFullscreen(prev => !prev);
      return;
    }

    // On mobile with downloads allowed: still use CSS fullscreen to avoid native controls
    if (isMobile) {
      setIsFullscreen(prev => !prev);
      return;
    }

    // On desktop with download allowed: use native fullscreen
    const container = containerRef.current;
    if (!container) return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else {
        if (container.requestFullscreen) {
          await container.requestFullscreen();
        } else if ((container as any).webkitRequestFullscreen) {
          await (container as any).webkitRequestFullscreen();
        }
        setIsFullscreen(true);
      }
    } catch (err) {
      // Fallback to CSS fullscreen if native fails
      setIsFullscreen(prev => !prev);
    }
  }, [isMobile, canDownload]);

  const skip = (seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(duration, video.currentTime + seconds));
  };

  const formatTime = (time: number) => {
    if (!isFinite(time)) return "0:00";
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    return false;
  };

  // Auto-hide controls on mobile after interaction
  const showControlsTemporarily = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }
    if (isPlaying) {
      controlsTimeoutRef.current = setTimeout(() => {
        setShowControls(false);
      }, 3000);
    }
  }, [isPlaying]);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    showControlsTemporarily();
  }, [showControlsTemporarily]);

  // Prevent native video fullscreen on double-tap (mobile)
  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    if (!canDownload) {
      e.preventDefault();
      e.stopPropagation();
      // Toggle play instead of fullscreen on double-click
      togglePlay();
    }
  }, [canDownload]);

  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center bg-slate-900 p-8">
        <AlertCircle className="w-16 h-16 text-red-500 mb-4" />
        <p className="text-white text-center mb-4">{error}</p>
        {canDownload && (
          <Button asChild variant="outline" className="text-white border-white hover:bg-white/10">
            <a href={url} target="_blank" rel="noopener noreferrer">
              Open video in new tab
            </a>
          </Button>
        )}
      </div>
    );
  }

  // Video player content (used both in normal and fullscreen modes)
  const videoContent = (
    <div
      ref={containerRef}
      className={`relative bg-black flex items-center justify-center group ${
        isFullscreen && (isMobile || !canDownload)
          ? 'fixed inset-0 z-[9999] w-screen h-screen'
          : 'h-full'
      }`}
      onMouseEnter={() => setShowControls(true)}
      onMouseLeave={() => setShowControls(isPlaying ? false : true)}
      onTouchStart={handleTouchStart}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
      style={isFullscreen && (isMobile || !canDownload) ? { 
        position: 'fixed', 
        top: 0, 
        left: 0, 
        right: 0, 
        bottom: 0,
        zIndex: 9999,
        backgroundColor: 'black'
      } : undefined}
    >
      {/* Close button for CSS fullscreen */}
      {isFullscreen && (isMobile || !canDownload) && (
        <button
          onClick={() => setIsFullscreen(false)}
          className="absolute top-4 right-4 z-50 p-2 bg-black/50 rounded-full text-white hover:bg-black/70 transition-colors"
          style={{ WebkitTapHighlightColor: 'transparent' }}
        >
          <X className="w-6 h-6" />
        </button>
      )}

      {/* Prevent download overlay - blocks long-press on mobile */}
      {!canDownload && (
        <div 
          className="absolute inset-0 z-10" 
          onContextMenu={handleContextMenu}
          style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
        />
      )}
      <video
        ref={videoRef}
        src={hls ? undefined : url}
        className={`pointer-events-none ${isFullscreen ? 'w-full h-full object-contain' : 'max-h-full max-w-full'}`}
        onContextMenu={handleContextMenu}
        controlsList="nodownload nofullscreen noremoteplayback"
        disablePictureInPicture
        disableRemotePlayback
        playsInline
        preload="metadata"
        controls={false}
        x-webkit-airplay="deny"
        style={{ 
          WebkitTouchCallout: 'none', 
          userSelect: 'none',
          // Hide any browser-injected video controls
          WebkitMediaControls: 'none',
        } as React.CSSProperties}
      />
      {/* Additional overlay to block browser-injected controls */}
      {!canDownload && (
        <div 
          className="absolute inset-0 z-[15]"
          style={{ 
            pointerEvents: 'none',
            // This invisible layer sits above the video but below our controls
          }}
        >
          {/* Bottom area blocker for browser-injected fullscreen/PiP buttons */}
          <div 
            className="absolute bottom-0 left-0 right-0 h-20 pointer-events-auto"
            onClick={(e) => { e.stopPropagation(); togglePlay(); showControlsTemporarily(); }}
            onContextMenu={handleContextMenu}
          />
        </div>
      )}

      {/* Loading Overlay */}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50">
          <Spinner className="w-12 h-12 text-white" />
        </div>
      )}

      {/* Controls Overlay */}
      <div
        className={`absolute bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-black/80 to-transparent p-4 transition-opacity ${
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        {/* Progress Bar */}
        <div className="mb-3">
          <Slider
            value={[currentTime]}
            max={duration || 100}
            step={0.1}
            onValueChange={handleSeek}
            className="cursor-pointer"
          />
        </div>

        {/* Controls */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => skip(-10)} className="text-white/80 hover:text-white transition-colors">
              <SkipBack className="w-5 h-5" />
            </button>
            <button onClick={togglePlay} className="text-white hover:text-white/80 transition-colors">
              {isPlaying ? <Pause className="w-8 h-8" /> : <Play className="w-8 h-8" />}
            </button>
            <button onClick={() => skip(10)} className="text-white/80 hover:text-white transition-colors">
              <SkipForward className="w-5 h-5" />
            </button>
            <span className="text-white/80 text-sm ml-2">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 w-32">
              <button onClick={toggleMute} className="text-white/80 hover:text-white transition-colors">
                {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
              <Slider
                value={[isMuted ? 0 : volume]}
                max={1}
                step={0.01}
                onValueChange={handleVolumeChange}
                className="cursor-pointer"
              />
            </div>
            <button onClick={toggleFullscreen} className="text-white/80 hover:text-white transition-colors">
              {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Clickable area for play/pause */}
      <button
        onClick={togglePlay}
        onTouchEnd={(e) => { e.preventDefault(); togglePlay(); showControlsTemporarily(); }}
        className="absolute inset-0 z-20 flex items-center justify-center"
        style={{ WebkitTapHighlightColor: 'transparent' }}
      >
        {/* Play Button Overlay - only visible when paused */}
        {!isPlaying && !isLoading && (
          <div className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center backdrop-blur-sm">
            <Play className="w-10 h-10 text-white ml-1" />
          </div>
        )}
      </button>
    </div>
  );

  // For CSS fullscreen on mobile, render in a portal to escape any overflow:hidden containers
  if (isFullscreen && (isMobile || !canDownload) && typeof document !== 'undefined') {
    return createPortal(videoContent, document.body);
  }

  return videoContent;
}
