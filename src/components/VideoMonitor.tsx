import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  Check,
  Download,
  Film,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  CaptionSegment,
  DubbedVideoResult,
  ScriptMode,
  UiLanguage,
  VideoMeta,
} from "../types/studio";
import { formatBytes, formatTime } from "../utils/format";
import { getDirectMp4DownloadUrl, resolveApiUrl } from "../utils/media";

interface VideoMonitorProps {
  uiLang: UiLanguage;
  video: VideoMeta | null;
  dubbed: DubbedVideoResult | null;
  segments: CaptionSegment[];
  scriptMode: ScriptMode;
  uploading: boolean;
  onUploadFile: (file: File) => void;
  onLoadSample: () => void;
  onCurrentTimeChange?: (time: number) => void;
  previewMode: "original" | "dubbed";
  onPreviewModeChange: (mode: "original" | "dubbed") => void;
  seekTarget?: number | null;
  onSeekHandled?: () => void;
  downloadingVideo: boolean;
  downloadedRecently: boolean;
  downloadingWav: boolean;
  onDownloadVideo: () => void;
  onDownloadWav: () => void;
}

export function VideoMonitor({
  uiLang,
  video,
  dubbed,
  segments,
  scriptMode,
  uploading,
  onUploadFile,
  onLoadSample,
  onCurrentTimeChange,
  previewMode,
  onPreviewModeChange,
  seekTarget,
  onSeekHandled,
  downloadingVideo,
  downloadedRecently,
  downloadingWav,
  onDownloadVideo,
  onDownloadWav,
}: VideoMonitorProps) {
  const isTa = uiLang === "ta";
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dragging, setDragging] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [showOverlay, setShowOverlay] = useState(true);

  const activeSrc =
    previewMode === "dubbed" && dubbed
      ? dubbed.localBlobUrl || resolveApiUrl(dubbed.videoUrl)
      : video?.videoUrl
        ? resolveApiUrl(video.videoUrl)
        : "";
  const duration =
    previewMode === "dubbed" && dubbed ? dubbed.duration : video?.duration || 0;

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.currentTime = 0;
    }
  }, [activeSrc]);

  useEffect(() => {
    if (seekTarget !== null && seekTarget !== undefined && videoRef.current) {
      videoRef.current.currentTime = Math.max(0, seekTarget);
      setCurrentTime(Math.max(0, seekTarget));
      onSeekHandled?.();
    }
  }, [seekTarget, onSeekHandled]);

  const activeSegment = segments.find(
    (s) => currentTime >= s.startTime && currentTime <= s.endTime + 0.15
  );

  const overlayText = activeSegment
    ? scriptMode === "tanglish"
      ? activeSegment.tanglishText || activeSegment.tamilText
      : activeSegment.tamilText || activeSegment.tanglishText
    : "";

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    e.target.value = "";
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onUploadFile(file);
    }
  };

  return (
    <div className="flex flex-col rounded-xl border border-[#D4AF37]/20 bg-[#121B36] p-5 shadow-[0_12px_36px_rgba(0,0,0,0.28)]">
      {/* Monitor Header */}
      <div className="flex items-center justify-between gap-3 pb-4">
        <div className="flex items-center gap-1 rounded-lg border border-[#232E52] bg-[#0B1226] p-1">
          <button
            type="button"
            onClick={() => onPreviewModeChange("original")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              previewMode === "original"
                ? "bg-[#D4AF37] text-[#0A0F1F] font-semibold"
                : "text-[#B8C2DC] hover:text-[#F7F3E9]"
            }`}
          >
            {isTa ? "அசல் வீடியோ" : "Original"}
          </button>
          <button
            type="button"
            disabled={!dubbed}
            onClick={() => onPreviewModeChange("dubbed")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              !dubbed
                ? "cursor-not-allowed text-[#6B79A3]"
                : previewMode === "dubbed"
                  ? "bg-[#D4AF37] text-[#0A0F1F] font-semibold cursor-pointer"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9] cursor-pointer"
            }`}
          >
            {isTa ? "வாய்ஸ் ஓவர் வீடியோ" : "Dubbed"}
          </button>
        </div>

        {video ? (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2C3863] bg-[#0B1226] px-2.5 py-1.5 text-xs font-medium text-[#C8D0E4] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{isTa ? "மாற்று" : "Replace"}</span>
          </button>
        ) : null}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/x-m4v"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Video Stage */}
      {!video ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center transition-colors min-h-[420px] ${
            dragging
              ? "border-[#D4AF37] bg-[#D4AF37]/10"
              : "border-[#D4AF37]/30 bg-[#0B1226]"
          }`}
        >
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#D4AF37]/35 bg-[#121B36] text-[#F0D27A]">
            <Film className="h-6 w-6" />
          </div>
          <h3 className="font-display text-lg font-semibold text-[#F7F3E9]">
            {isTa
              ? "உங்கள் வீடியோவை பதிவேற்றவும்"
              : "Upload a video to start"}
          </h3>
          <p className="mt-1.5 max-w-[260px] text-xs leading-relaxed text-[#94A0C2]">
            {isTa
              ? "MP4, WebM அல்லது MOV (அதிகபட்சம் 60 MB). வீடியோவில் உள்ள கேப்சன்களை AI தானாகப் படிக்கும்."
              : "MP4, WebM, or MOV up to 60 MB. On-screen captions are extracted automatically."}
          </p>

          <div className="mt-6 flex flex-col gap-2.5 w-full max-w-[230px]">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-4 text-sm font-semibold text-[#0A0F1F] hover:bg-[#E5C158] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              <span>
                {uploading
                  ? isTa
                    ? "பதிவேற்றுகிறது..."
                    : "Uploading..."
                  : isTa
                    ? "வீடியோ தேர்வு செய்"
                    : "Choose video"}
              </span>
            </button>

            <button
              type="button"
              disabled={uploading}
              onClick={onLoadSample}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[#2C3863] bg-[#121B36] px-4 text-sm font-medium text-[#F7F3E9] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>
                {isTa ? "மாதிரி வீடியோ இயக்கு" : "Try sample reel"}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="relative mx-auto w-full max-w-[330px] overflow-hidden rounded-xl border border-[#232E52] bg-[#060914] aspect-[9/16]">
            <video
              ref={videoRef}
              src={activeSrc}
              playsInline
              muted={isMuted}
              onClick={togglePlay}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                onCurrentTimeChange?.(t);
              }}
              className="h-full w-full object-contain cursor-pointer"
            />

            {/* Optional live subtitle preview scrim */}
            {showOverlay && overlayText ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-4 pb-5 pt-10">
                <p className="text-center text-xs sm:text-[13px] font-medium leading-snug text-white drop-shadow">
                  {overlayText}
                </p>
              </div>
            ) : null}

            {/* Center play button when paused */}
            {!isPlaying ? (
              <button
                type="button"
                aria-label={isTa ? "வீடியோ இயக்கு" : "Play video"}
                onClick={togglePlay}
                className="absolute inset-0 flex items-center justify-center bg-black/15 hover:bg-black/25 transition-colors cursor-pointer"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#D4AF37]/60 bg-[#0A0F1F]/90 text-[#F0D27A] shadow-lg">
                  <Play className="h-5 w-5 translate-x-0.5" />
                </span>
              </button>
            ) : null}
          </div>

          {/* Playback Controls & Timeline */}
          <div className="flex flex-col gap-2 pt-1">
            {/* Segment Markers Bar */}
            <div className="relative h-2 w-full rounded-full bg-[#232E52] overflow-hidden">
              {duration > 0
                ? segments.map((seg) => {
                    const left = (seg.startTime / duration) * 100;
                    const width = Math.max(
                      1.5,
                      ((seg.endTime - seg.startTime) / duration) * 100
                    );
                    const isActive = activeSegment?.id === seg.id;
                    return (
                      <div
                        key={seg.id}
                        style={{
                          left: `${Math.min(98, left)}%`,
                          width: `${Math.min(100 - left, width)}%`,
                        }}
                        className={`absolute inset-y-0 rounded-full transition-colors ${
                          isActive ? "bg-[#D4AF37]" : "bg-[#D4AF37]/40"
                        }`}
                      />
                    );
                  })
                : null}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? "Pause" : "Play"}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2C3863] bg-[#0B1226] text-[#F0D27A] hover:border-[#D4AF37]/60 hover:bg-[#172248] cursor-pointer shrink-0 transition-colors"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4 translate-x-0.5" />
                )}
              </button>

              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.05}
                value={Math.min(currentTime, duration || 1)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCurrentTime(val);
                  if (videoRef.current) videoRef.current.currentTime = val;
                }}
                aria-label="Seek timeline"
                className="h-1.5 flex-1 accent-[#D4AF37] cursor-pointer"
              />

              <span className="font-mono text-[11px] text-[#B8C2DC] tabular-nums whitespace-nowrap shrink-0">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>

              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2C3863] bg-[#0B1226] text-[#B8C2DC] hover:border-[#D4AF37]/50 hover:text-[#F7F3E9] cursor-pointer shrink-0 transition-colors"
              >
                {isMuted ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
            </div>

            {/* Quiet unboxed metadata line */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#232E52] text-xs text-[#94A0C2]">
              <div className="flex items-center gap-1.5 truncate max-w-[230px]">
                <span className="truncate font-medium text-[#C8D0E4]">
                  {video.fileName}
                </span>
                <span aria-hidden="true" className="text-[#6B79A3]">·</span>
                <span className="font-mono tabular-nums">
                  {video.width}×{video.height}
                </span>
                <span aria-hidden="true" className="text-[#6B79A3]">·</span>
                <span className="font-mono tabular-nums">
                  {formatBytes(video.sizeBytes)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowOverlay((s) => !s)}
                className="text-xs font-medium text-[#F0D27A] hover:text-[#E5C158] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showOverlay
                  ? isTa
                    ? "கேப்சன் மறை"
                    : "Hide preview text"
                  : isTa
                    ? "கேப்சன் காட்டு"
                    : "Show preview text"}
              </button>
            </div>

            {/* Download strip when dubbed video exists */}
            {dubbed ? (
              <div className="mt-1 flex flex-col gap-2.5 pt-3 border-t border-[#232E52]">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-[#94A0C2]">
                  <span className="font-medium text-[#34D399]">
                    {dubbed.backupReady
                      ? isTa
                        ? "MP4 சரிபார்க்கப்பட்டு சேமிக்கப்பட்டது"
                        : "Verified & backed up in browser"
                      : isTa
                        ? "பதிவிறக்கத் தயார்"
                        : "Ready to download"}
                  </span>
                  <span className="font-mono tabular-nums text-[#8E9BBF]">
                    {dubbed.width}×{dubbed.height} · 48kHz AAC ·{" "}
                    {formatBytes(dubbed.fileSizeBytes)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={downloadingVideo}
                    onClick={onDownloadVideo}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0D7A5F] px-3 text-xs font-semibold text-[#F7F3E9] hover:bg-[#0F8F6E] disabled:opacity-65 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {downloadingVideo ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : downloadedRecently ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {downloadingVideo
                        ? isTa
                          ? "சேமிக்கிறது..."
                          : "Saving MP4..."
                        : downloadedRecently
                          ? isTa
                            ? "பதிவிறக்கம் ஆனது"
                            : "Saved MP4"
                          : isTa
                            ? `${dubbed.quality === "original" ? "MP4" : `${dubbed.quality} MP4`} பதிவிறக்கம்`
                            : `Download ${dubbed.quality === "original" ? "MP4" : `${dubbed.quality} MP4`}`}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingWav}
                    onClick={onDownloadWav}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#2C3863] bg-[#0B1226] px-3 text-xs font-medium text-[#F7F3E9] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {downloadingWav ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    <span>{isTa ? "WAV மட்டும்" : "WAV only"}</span>
                  </button>
                </div>

                <a
                  href={getDirectMp4DownloadUrl(dubbed.videoUrl, dubbed.quality)}
                  download={`kuralstudio-voiceover-${dubbed.quality}-${dubbed.jobId.slice(0, 8)}.mp4`}
                  className="text-center text-[11px] text-[#94A0C2] hover:text-[#E5C158] hover:underline transition-colors"
                >
                  {isTa
                    ? "பதிவிறக்கம் ஆகவில்லையா? நேரடி MP4 இணைப்பை அழுத்தவும்"
                    : "Download didn’t start? Use direct MP4 link"}
                </a>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
