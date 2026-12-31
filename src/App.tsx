import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Download,
  FileCode2,
  Film,
  Loader2,
  ScanText,
  Volume2,
  Wand2,
} from "lucide-react";
import {
  QUALITY_OPTIONS,
  STYLE_OPTIONS,
  type AudioMixMode,
  type CaptionSegment,
  type DubbedVideoResult,
  type JobStatusResponse,
  type ScriptMode,
  type StudioTab,
  type UiLanguage,
  type VideoMeta,
  type VideoQuality,
  type VoiceId,
} from "./types/studio";
import { VideoMonitor } from "./components/VideoMonitor";
import { VoiceControls } from "./components/VoiceControls";
import { SegmentList } from "./components/SegmentList";
import { TextToSpeechPanel } from "./components/TextToSpeechPanel";
import { base64ToBlobUrl, formatBytes, makeId } from "./utils/format";
import {
  apiFetchJson,
  downloadFullWebsiteHtml,
  downloadVerifiedMp4,
  downloadVerifiedWav,
  fetchVerifyAndBackupMp4,
} from "./utils/media";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default function App() {
  const [uiLang, setUiLang] = useState<UiLanguage>("ta");
  const [activeTab, setActiveTab] = useState<StudioTab>("dubbing");

  // Shared voice & export preferences (fast crisp 720p HD default)
  const [voice, setVoice] = useState<VoiceId>("Puck");
  const [styleId, setStyleId] = useState<string>("creator");
  const [scriptMode, setScriptMode] = useState<ScriptMode>("tamil");
  const [nativeTamilAccent, setNativeTamilAccent] = useState<boolean>(true);
  const [audioMix, setAudioMix] = useState<AudioMixMode>("replace");
  const [bgVolume, setBgVolume] = useState<number>(0.15);
  const [videoQuality, setVideoQuality] = useState<VideoQuality>("720p");

  // Video dubbing state
  const [video, setVideo] = useState<VideoMeta | null>(null);
  const [videoSummary, setVideoSummary] = useState<string>("");
  const [detectedLanguage, setDetectedLanguage] = useState<string>("");
  const [segments, setSegments] = useState<CaptionSegment[]>([]);
  const [dubbed, setDubbed] = useState<DubbedVideoResult | null>(null);
  const [previewMode, setPreviewMode] = useState<"original" | "dubbed">("original");
  const [activeVideoTime, setActiveVideoTime] = useState<number>(0);
  const [seekTarget, setSeekTarget] = useState<number | null>(null);

  // Operation status & live progress
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [generatingVideo, setGeneratingVideo] = useState(false);
  const [reexporting, setReexporting] = useState(false);
  const [jobProgress, setJobProgress] = useState<number>(0);
  const [jobStage, setJobStage] = useState<string>("");
  const [downloadingVideo, setDownloadingVideo] = useState(false);
  const [downloadedRecently, setDownloadedRecently] = useState(false);
  const [downloadingWav, setDownloadingWav] = useState(false);
  const [downloadingHtml, setDownloadingHtml] = useState(false);
  const [htmlDownloaded, setHtmlDownloaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Per-segment preview audio
  const [playingSegId, setPlayingSegId] = useState<string | null>(null);
  const [synthesizingSegId, setSynthesizingSegId] = useState<string | null>(null);
  const [convertingSegId, setConvertingSegId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewBlobRef = useRef<string | null>(null);
  const dubbedBlobRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);

  const isTa = uiLang === "ta";
  const activeStylePrompt =
    STYLE_OPTIONS.find((s) => s.id === styleId)?.prompt ||
    STYLE_OPTIONS[0].prompt;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (previewBlobRef.current) URL.revokeObjectURL(previewBlobRef.current);
      if (dubbedBlobRef.current) URL.revokeObjectURL(dubbedBlobRef.current);
    };
  }, []);

  const replaceDubbedResult = useCallback((next: DubbedVideoResult | null) => {
    if (dubbedBlobRef.current && dubbedBlobRef.current !== next?.localBlobUrl) {
      URL.revokeObjectURL(dubbedBlobRef.current);
      dubbedBlobRef.current = null;
    }
    if (next?.localBlobUrl) {
      dubbedBlobRef.current = next.localBlobUrl;
    }
    setDubbed(next);
  }, []);

  const stopPreview = useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
    }
    setPlayingSegId(null);
  }, []);

  const pollJobUntilReady = useCallback(
    async (jobId: string): Promise<DubbedVideoResult> => {
      const deadline = Date.now() + 5 * 60 * 1000; // 5 min safety ceiling
      while (Date.now() < deadline && isMountedRef.current) {
        const job = await apiFetchJson<JobStatusResponse>(
          `/api/jobs/${jobId}`,
          { cache: "no-store" },
          uiLang
        );

        setJobProgress(Math.max(5, Math.min(98, job.progressPercent || 10)));
        if (job.stage) {
          setJobStage(job.stage);
        }

        if (job.status === "ready" && job.result) {
          return job.result;
        }
        if (job.status === "error") {
          throw new Error(
            job.error ||
              (isTa
                ? "வீடியோ உருவாக்கத்தில் பிழை ஏற்பட்டது."
                : "Video generation failed.")
          );
        }

        await sleep(850);
      }

      throw new Error(
        isTa
          ? "வீடியோ உருவாக்கம் அதிக நேரம் எடுத்துக் கொண்டது. மீண்டும் முயற்சிக்கவும்."
          : "Video generation timed out. Please try again."
      );
    },
    [isTa, uiLang]
  );

  const finalizeVerifiedResult = useCallback(
    async (rawResult: DubbedVideoResult) => {
      setJobProgress(95);
      setJobStage(
        isTa
          ? "MP4 கோப்பைச் சரிபார்த்து உலாவியில் சேமிக்கிறது..."
          : "Verifying MP4 binary & saving browser backup..."
      );
      const verified = await fetchVerifyAndBackupMp4(
        rawResult.videoUrl,
        rawResult.jobId,
        rawResult.quality,
        uiLang
      );
      const enriched: DubbedVideoResult = {
        ...rawResult,
        localBlobUrl: verified.localBlobUrl,
        backupReady: verified.backupReady,
      };
      replaceDubbedResult(enriched);
      setPreviewMode("dubbed");
      setJobProgress(100);
      setJobStage("");
      setStatusMessage(
        isTa
          ? `${enriched.width}×${enriched.height} MP4 சரிபார்க்கப்பட்டு தயார் (${formatBytes(enriched.fileSizeBytes)}). பதிவிறக்கம் பட்டனை அழுத்தவும்!`
          : `${enriched.width}×${enriched.height} MP4 verified & backed up (${formatBytes(enriched.fileSizeBytes)}). Ready to download.`
      );
    },
    [isTa, replaceDubbedResult, uiLang]
  );

  const handleAnalyzeVideo = useCallback(
    async (targetVideo: VideoMeta) => {
      setAnalyzing(true);
      setError(null);
      setStatusMessage(
        isTa
          ? "வீடியோவில் உள்ள கேப்சன்களை AI படிக்கிறது..."
          : "Reading on-screen captions from video..."
      );
      try {
        const data = await apiFetchJson<{
          summary?: string;
          detectedLanguage?: string;
          segments?: Array<Record<string, unknown>>;
        }>(
          "/api/analyze-video",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ videoId: targetVideo.videoId }),
          },
          uiLang
        );
        const mapped: CaptionSegment[] = Array.isArray(data.segments)
          ? data.segments.map((s) => ({
              id: makeId(),
              startTime: Number(s.startTime) || 0,
              endTime: Number(s.endTime) || 3,
              originalCaption: String(s.originalCaption || ""),
              tamilText: String(s.tamilText || ""),
              tanglishText: String(s.tanglishText || ""),
            }))
          : [];
        setSegments(mapped);
        setVideoSummary(String(data.summary || ""));
        setDetectedLanguage(String(data.detectedLanguage || ""));
        setStatusMessage(
          mapped.length > 0
            ? isTa
              ? `${mapped.length} கேப்சன் வரிகள் தயார். இப்போது திருத்தலாம் அல்லது வாய்ஸ் ஓவர் உருவாக்கலாம்.`
              : `${mapped.length} caption segments extracted. Edit scripts or generate voiceover.`
            : isTa
              ? "திரையில் கேப்சன் எதுவும் தெளிவாகக் கிடைக்கவில்லை. கைமுறையாக வரியைச் சேர்க்கலாம்."
              : "No captions detected automatically. You can add lines manually."
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to analyze video.");
        setStatusMessage(null);
      } finally {
        setAnalyzing(false);
      }
    },
    [isTa, uiLang]
  );

  const handleUploadFile = async (file: File) => {
    setUploading(true);
    setError(null);
    replaceDubbedResult(null);
    setPreviewMode("original");
    setSegments([]);
    setVideoSummary("");
    setDetectedLanguage("");
    setStatusMessage(null);
    stopPreview();
    try {
      const formData = new FormData();
      formData.append("video", file);
      const data = await apiFetchJson<VideoMeta>(
        "/api/upload-video",
        {
          method: "POST",
          body: formData,
        },
        uiLang
      );
      setVideo(data);
      setUploading(false);
      await handleAnalyzeVideo(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
      setUploading(false);
    }
  };

  const handleLoadSample = useCallback(async () => {
    setUploading(true);
    setError(null);
    replaceDubbedResult(null);
    setPreviewMode("original");
    setSegments([]);
    setVideoSummary("");
    setDetectedLanguage("");
    setStatusMessage(null);
    stopPreview();
    try {
      const data = await apiFetchJson<VideoMeta>(
        "/api/upload-video",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ useSample: true }),
        },
        uiLang
      );
      setVideo(data);
      setUploading(false);
      await handleAnalyzeVideo(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load sample reel.");
      setUploading(false);
    }
  }, [handleAnalyzeVideo, replaceDubbedResult, stopPreview, uiLang]);

  const handleSwitchTab = (tab: StudioTab) => {
    stopPreview();
    setActiveTab(tab);
    setError(null);
    if (tab === "sample" && !video?.isSample && !uploading && !analyzing) {
      void handleLoadSample();
    }
  };

  const handleUpdateSegment = (id: string, patch: Partial<CaptionSegment>) => {
    setSegments((prev) =>
      prev.map((seg) => {
        if (seg.id !== id) return seg;
        const textChanged =
          (patch.tamilText !== undefined && patch.tamilText !== seg.tamilText) ||
          (patch.tanglishText !== undefined && patch.tanglishText !== seg.tanglishText);
        return {
          ...seg,
          ...patch,
          ...(textChanged ? { audioBase64: undefined, audioCacheKey: undefined } : {}),
        };
      })
    );
  };

  const handleDeleteSegment = (id: string) => {
    if (playingSegId === id) stopPreview();
    setSegments((prev) => prev.filter((s) => s.id !== id));
  };

  const handleAddSegment = () => {
    const lastEnd =
      segments.length > 0 ? segments[segments.length - 1].endTime : 0;
    const maxDur = video?.duration || lastEnd + 30;
    const start = Number(Math.min(Math.max(0, lastEnd), Math.max(0, maxDur - 1)).toFixed(2));
    const end = Number(Math.min(maxDur, start + 3.5).toFixed(2));
    setSegments((prev) => [
      ...prev,
      {
        id: makeId(),
        startTime: start,
        endTime: Math.max(start + 1, end),
        originalCaption: "",
        tamilText: "",
        tanglishText: "",
      },
    ]);
  };

  const buildCacheKey = (seg: CaptionSegment) => {
    const txt =
      scriptMode === "tanglish"
        ? seg.tanglishText || seg.tamilText
        : seg.tamilText || seg.tanglishText;
    return `${scriptMode}|${voice}|${styleId}|${nativeTamilAccent ? "1" : "0"}|${txt}`;
  };

  const handlePreviewSegment = async (seg: CaptionSegment) => {
    const textToSpeak =
      scriptMode === "tanglish"
        ? seg.tanglishText || seg.tamilText
        : seg.tamilText || seg.tanglishText;
    if (!textToSpeak.trim()) {
      setError(isTa ? "இந்த வரியில் உரை இல்லை." : "This segment has no text to speak.");
      return;
    }

    stopPreview();
    setError(null);
    const cacheKey = buildCacheKey(seg);

    const playBase64 = (b64: string) => {
      if (previewBlobRef.current) URL.revokeObjectURL(previewBlobRef.current);
      const url = base64ToBlobUrl(b64, "audio/wav");
      previewBlobRef.current = url;
      if (!previewAudioRef.current) previewAudioRef.current = new Audio();
      const audio = previewAudioRef.current;
      audio.src = url;
      audio.onended = () => setPlayingSegId(null);
      setPlayingSegId(seg.id);
      audio.play().catch(() => setPlayingSegId(null));
    };

    if (seg.audioBase64 && seg.audioCacheKey === cacheKey) {
      playBase64(seg.audioBase64);
      return;
    }

    setSynthesizingSegId(seg.id);
    try {
      const data = await apiFetchJson<{ audioBase64: string; duration?: number }>(
        "/api/tts",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: textToSpeak,
            voice,
            style: activeStylePrompt,
            nativeTamilAccent,
            format: "wav",
          }),
        },
        uiLang
      );
      setSegments((prev) =>
        prev.map((s) =>
          s.id === seg.id
            ? {
                ...s,
                audioBase64: data.audioBase64,
                audioCacheKey: cacheKey,
                audioDuration: Number(data.duration) || 0,
              }
            : s
        )
      );
      playBase64(data.audioBase64);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice preview failed.");
    } finally {
      setSynthesizingSegId(null);
    }
  };

  const handleConvertSegment = async (
    seg: CaptionSegment,
    direction: "to-tamil" | "to-tanglish"
  ) => {
    const sourceText =
      direction === "to-tamil" ? seg.tanglishText : seg.tamilText;
    if (!sourceText.trim()) return;
    setConvertingSegId(seg.id);
    setError(null);
    try {
      const data = await apiFetchJson<{ result: string }>(
        "/api/convert-script",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: sourceText, direction }),
        },
        uiLang
      );
      handleUpdateSegment(
        seg.id,
        direction === "to-tamil"
          ? { tamilText: data.result }
          : { tanglishText: data.result }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Conversion failed.");
    } finally {
      setConvertingSegId(null);
    }
  };

  const handleGenerateDubbedVideo = async () => {
    if (!video) {
      setError(isTa ? "முதலில் ஒரு வீடியோவைப் பதிவேற்றவும்." : "Please upload a video first.");
      return;
    }
    if (segments.length === 0) {
      setError(
        isTa
          ? "குறைந்தது ஒரு கேப்சன் வரியாவது சேர்க்கவும்."
          : "Add at least one caption segment before generating."
      );
      return;
    }

    stopPreview();
    setGeneratingVideo(true);
    setError(null);
    setStatusMessage(null);
    setJobProgress(5);
    setJobStage(
      isTa
        ? "வாய்ஸ் ஓவர் பணி தொடங்கப்படுகிறது..."
        : "Starting voiceover generation..."
    );

    try {
      const payloadSegments = segments.map((s) => {
        const key = buildCacheKey(s);
        return {
          id: s.id,
          startTime: s.startTime,
          endTime: s.endTime,
          tamilText: s.tamilText,
          tanglishText: s.tanglishText,
          audioBase64: s.audioCacheKey === key ? s.audioBase64 : undefined,
        };
      });

      const started = await apiFetchJson<{ jobId: string }>(
        "/api/generate-dubbed-video",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            videoId: video.videoId,
            segments: payloadSegments,
            scriptMode,
            voice,
            style: activeStylePrompt,
            audioMix,
            bgVolume,
            nativeTamilAccent,
            quality: videoQuality,
          }),
        },
        uiLang
      );

      const rawResult = await pollJobUntilReady(started.jobId);
      await finalizeVerifiedResult(rawResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Video generation failed.");
      setStatusMessage(null);
      setJobProgress(0);
      setJobStage("");
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleReexportQuality = async (
    nextQuality: VideoQuality,
    nextAudioMix: AudioMixMode = audioMix,
    nextBgVolume: number = bgVolume
  ) => {
    if (!video || !dubbed) return;
    setReexporting(true);
    setError(null);
    setStatusMessage(null);
    setJobProgress(15);
    setJobStage(
      isTa
        ? `${nextQuality === "original" ? "அசல்" : nextQuality} தரத்தில் ஏற்றுமதி ஆகிறது...`
        : `Re-exporting at ${nextQuality} quality...`
    );
    try {
      const started = await apiFetchJson<{ jobId: string }>(
        "/api/reexport-video",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            videoId: video.videoId,
            sourceJobId: dubbed.jobId,
            quality: nextQuality,
            audioMix: nextAudioMix,
            bgVolume: nextBgVolume,
          }),
        },
        uiLang
      );
      const rawResult = await pollJobUntilReady(started.jobId);
      await finalizeVerifiedResult(rawResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Re-export failed.");
      setStatusMessage(null);
      setJobProgress(0);
      setJobStage("");
    } finally {
      setReexporting(false);
    }
  };

  const handleDownloadVideo = async () => {
    if (!dubbed) return;
    setDownloadingVideo(true);
    setError(null);
    try {
      await downloadVerifiedMp4(
        {
          jobId: dubbed.jobId,
          quality: dubbed.quality,
          videoUrl: dubbed.videoUrl,
          localBlobUrl: dubbed.localBlobUrl,
        },
        uiLang
      );
      setDownloadedRecently(true);
      setTimeout(() => setDownloadedRecently(false), 2600);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isTa
            ? "வீடியோ பதிவிறக்கம் தோல்வியடைந்தது."
            : "Could not download MP4 file."
      );
    } finally {
      setDownloadingVideo(false);
    }
  };

  const handleDownloadWav = async () => {
    if (!dubbed) return;
    setDownloadingWav(true);
    setError(null);
    try {
      await downloadVerifiedWav(dubbed.audioUrl, dubbed.jobId, uiLang);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isTa
            ? "WAV பதிவிறக்கம் தோல்வியடைந்தது."
            : "Could not download WAV audio."
      );
    } finally {
      setDownloadingWav(false);
    }
  };

  const handleDownloadWebsiteHtml = async () => {
    if (downloadingHtml) return;
    setDownloadingHtml(true);
    setError(null);
    try {
      await downloadFullWebsiteHtml(uiLang);
      setHtmlDownloaded(true);
      window.setTimeout(() => {
        if (isMountedRef.current) setHtmlDownloaded(false);
      }, 2500);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isTa
            ? "HTML கோப்பு பதிவிறக்கம் தோல்வியடைந்தது."
            : "Could not download HTML file."
      );
    } finally {
      setDownloadingHtml(false);
    }
  };

  const showDubbingStudio = activeTab === "dubbing" || activeTab === "sample";
  const isBusyJob = generatingVideo || reexporting;

  return (
    <div className="min-h-screen bg-[#0A0F1F] text-[#F7F3E9]">
      {/* Strictly 3-zone, single-row Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#D4AF37]/20 bg-[#0F162D]/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1380px] items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Single text wordmark */}
          <button
            type="button"
            onClick={() => handleSwitchTab("dubbing")}
            className="font-display text-xl font-bold tracking-wide text-[#F0D27A] hover:text-[#F5DFA0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            KuralStudio
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav
            aria-label="Primary"
            className="flex items-center gap-6 sm:gap-8 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => handleSwitchTab("dubbing")}
              className={`relative py-5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "dubbing"
                  ? "text-[#F0D27A]"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9]"
              }`}
            >
              {isTa ? "வீடியோ டப்பிங்" : "Video Dubbing"}
              {activeTab === "dubbing" ? (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#D4AF37]" />
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => handleSwitchTab("tts")}
              className={`relative py-5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "tts"
                  ? "text-[#F0D27A]"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9]"
              }`}
            >
              {isTa ? "உரை → குரல்" : "Text to Speech"}
              {activeTab === "tts" ? (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#D4AF37]" />
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => handleSwitchTab("sample")}
              className={`relative py-5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "sample"
                  ? "text-[#F0D27A]"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9]"
              }`}
            >
              {isTa ? "மாதிரி ரீல்" : "Sample Reel"}
              {activeTab === "sample" ? (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#D4AF37]" />
              ) : null}
            </button>
          </nav>

          {/* Zone 3: Compact HTML download link + single primary action button */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={downloadingHtml}
              onClick={() => void handleDownloadWebsiteHtml()}
              title={
                isTa
                  ? "முழு KuralStudio வெப்சைட்டை HTML கோப்பாகப் பதிவிறக்கவும்"
                  : "Download the full KuralStudio website as one HTML file"
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2C3863] bg-[#0B1226] px-2.5 text-xs font-medium text-[#C8D0E4] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {downloadingHtml ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F0D27A]" />
              ) : htmlDownloaded ? (
                <Check className="h-3.5 w-3.5 text-[#34D399]" />
              ) : (
                <FileCode2 className="h-3.5 w-3.5 text-[#F0D27A]" />
              )}
              <span>
                {downloadingHtml
                  ? isTa
                    ? "தயார்..."
                    : "Saving..."
                  : htmlDownloaded
                    ? isTa
                      ? "சேமிக்கப்பட்டது"
                      : "Saved"
                    : "HTML"}
              </span>
            </button>

            {dubbed && showDubbingStudio ? (
              <button
                type="button"
                disabled={downloadingVideo}
                onClick={() => void handleDownloadVideo()}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#0D7A5F] px-4 text-xs font-semibold text-[#F7F3E9] hover:bg-[#0F8F6E] disabled:opacity-65 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
                      : "Saving..."
                    : downloadedRecently
                      ? isTa
                        ? "சேமிக்கப்பட்டது"
                        : "Saved"
                      : isTa
                        ? `${dubbed.quality === "original" ? "MP4" : `${dubbed.quality} MP4`} பதிவிறக்கம்`
                        : `Download ${dubbed.quality === "original" ? "MP4" : `${dubbed.quality} MP4`}`}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (activeTab === "tts") {
                    handleSwitchTab("dubbing");
                  } else {
                    void handleLoadSample();
                  }
                }}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#D4AF37] px-4 text-xs font-semibold text-[#0A0F1F] hover:bg-[#E5C158] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {activeTab === "tts" ? (
                  <>
                    <Film className="h-3.5 w-3.5" />
                    <span>{isTa ? "வீடியோ டப்பிங்" : "Dub a Video"}</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>{isTa ? "மாதிரி முயற்சி" : "Try Sample"}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Studio Container */}
      <main className="mx-auto max-w-[1380px] px-4 sm:px-6 py-7">
        {/* Workspace Intro + UI Language Switch */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6">
          <div>
            <h1 className="font-display text-2xl sm:text-[30px] font-bold tracking-tight text-[#F7F3E9] [text-wrap:balance]">
              {activeTab === "tts"
                ? isTa
                  ? "தமிழ் & டங்க்லிஷ் வாய்ஸ் ஓவர்"
                  : "Tamil & Tanglish Text to Speech"
                : isTa
                  ? "வீடியோ கேப்சன் → தமிழ் வாய்ஸ் ஓவர்"
                  : "Video Caption to Tamil Voiceover"}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[#B8C2DC] leading-relaxed">
              {activeTab === "tts"
                ? isTa
                  ? "தமிழ் அல்லது Tanglish வரிகளை ஒட்டி, இயல்பான ரீல்ஸ் குரலில் WAV / MP3 வாய்ஸ் ஓவராகப் பெறுங்கள்."
                  : "Paste Tamil or Tanglish text and generate natural creator-style voiceover audio in seconds."
                : isTa
                  ? "வீடியோவை பதிவேற்றினால் கேப்சன்களைப் படித்து தமிழ் & Tanglish-ல் ஸ்கிரிப்ட் தயாரித்து, பிழையின்றி சரிபார்க்கப்பட்ட HD MP4 வீடியோவாகப் பதிவிறக்கம் செய்யலாம்."
                  : "Upload any reel to read on-screen captions, edit Tamil & Tanglish lines, and export a verified HD MP4 video backed up right in your browser."}
            </p>
          </div>

          {/* UI Language Segmented Control (outside top bar) */}
          <div className="flex items-center gap-1 rounded-lg border border-[#232E52] bg-[#0B1226] p-1 self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setUiLang("ta")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                uiLang === "ta"
                  ? "bg-[#D4AF37] text-[#0A0F1F] font-semibold"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9]"
              }`}
            >
              தமிழ்
            </button>
            <button
              type="button"
              onClick={() => setUiLang("en")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                uiLang === "en"
                  ? "bg-[#D4AF37] text-[#0A0F1F] font-semibold"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9]"
              }`}
            >
              English
            </button>
          </div>
        </div>

        {/* Main Studio Views */}
        {showDubbingStudio ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: 9:16 Video Monitor */}
            <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-24">
              <VideoMonitor
                uiLang={uiLang}
                video={video}
                dubbed={dubbed}
                segments={segments}
                scriptMode={scriptMode}
                uploading={uploading}
                onUploadFile={handleUploadFile}
                onLoadSample={handleLoadSample}
                onCurrentTimeChange={setActiveVideoTime}
                previewMode={previewMode}
                onPreviewModeChange={setPreviewMode}
                seekTarget={seekTarget}
                onSeekHandled={() => setSeekTarget(null)}
                downloadingVideo={downloadingVideo}
                downloadedRecently={downloadedRecently}
                downloadingWav={downloadingWav}
                onDownloadVideo={() => void handleDownloadVideo()}
                onDownloadWav={() => void handleDownloadWav()}
              />
            </div>

            {/* Right Column: Script & Voiceover Timeline Studio */}
            <div className="lg:col-span-7 xl:col-span-8 flex flex-col rounded-xl border border-[#D4AF37]/20 bg-[#121B36] shadow-[0_12px_36px_rgba(0,0,0,0.28)]">
              <div className="p-5 sm:p-6">
                <VoiceControls
                  uiLang={uiLang}
                  voice={voice}
                  onVoiceChange={setVoice}
                  styleId={styleId}
                  onStyleChange={setStyleId}
                  scriptMode={scriptMode}
                  onScriptModeChange={setScriptMode}
                  nativeTamilAccent={nativeTamilAccent}
                  onNativeTamilAccentChange={setNativeTamilAccent}
                  showScriptMode
                />

                {/* Action Strip: Auto-read captions + summary metadata */}
                <div className="flex flex-wrap items-center justify-between gap-3 py-4 border-b border-[#232E52]">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A0C2]">
                    <span className="font-semibold text-[#F7F3E9]">
                      {isTa ? "கேப்சன் வரிகள்" : "Caption timeline"}
                    </span>
                    <span aria-hidden="true" className="text-[#6B79A3]">·</span>
                    <span className="font-mono tabular-nums">
                      {segments.length} {isTa ? "வரிகள்" : "segments"}
                    </span>
                    {detectedLanguage ? (
                      <>
                        <span aria-hidden="true" className="text-[#6B79A3]">·</span>
                        <span>{detectedLanguage}</span>
                      </>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={!video || analyzing || uploading || isBusyJob}
                    onClick={() => video && void handleAnalyzeVideo(video)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/12 px-3.5 text-xs font-medium text-[#F0D27A] hover:bg-[#D4AF37]/20 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {analyzing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ScanText className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {analyzing
                        ? isTa
                          ? "கேப்சன் படிக்கிறது..."
                          : "Reading captions..."
                        : isTa
                          ? "கேப்சன் மீண்டும் படி"
                          : "Read captions"}
                    </span>
                  </button>
                </div>

                {videoSummary ? (
                  <p className="pt-3 text-xs text-[#B8C2DC] leading-relaxed">
                    {videoSummary}
                  </p>
                ) : null}

                {error ? (
                  <div
                    role="alert"
                    className="mt-4 rounded-lg border border-[#E11D48]/40 bg-[#3B0D1D] px-4 py-3 text-xs text-[#FECDD3]"
                  >
                    {error}
                  </div>
                ) : null}

                {/* Live background job progress bar */}
                {isBusyJob ? (
                  <div className="mt-4 rounded-lg border border-[#D4AF37]/35 bg-[#172554]/60 px-4 py-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#F5DFA0]">
                      <span className="font-medium truncate">
                        {jobStage ||
                          (isTa ? "உருவாக்கப்படுகிறது..." : "Processing...")}
                      </span>
                      <span className="font-mono tabular-nums font-semibold shrink-0">
                        {jobProgress}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#232E52]">
                      <div
                        style={{ width: `${Math.max(4, jobProgress)}%` }}
                        className="h-full rounded-full bg-[#D4AF37] transition-all duration-300"
                      />
                    </div>
                  </div>
                ) : null}

                {statusMessage && !error && !isBusyJob ? (
                  <div className="mt-4 rounded-lg border border-[#10B981]/35 bg-[#0B2E26] px-4 py-2.5 text-xs text-[#A7F3D0]">
                    {statusMessage}
                  </div>
                ) : null}

                {/* Segment Rows or Loading Skeleton */}
                <div className="pt-2">
                  {analyzing ? (
                    <div className="flex flex-col gap-4 py-6">
                      {[1, 2, 3].map((row) => (
                        <div
                          key={row}
                          className="animate-pulse space-y-2.5 py-2 border-b border-[#232E52]"
                        >
                          <div className="h-3.5 w-36 rounded bg-[#1E294D]" />
                          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                            <div className="h-14 rounded-lg bg-[#1E294D]/70" />
                            <div className="h-14 rounded-lg bg-[#1E294D]/70" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <SegmentList
                      uiLang={uiLang}
                      segments={segments}
                      scriptMode={scriptMode}
                      activeTime={activeVideoTime}
                      maxDuration={video?.duration || 600}
                      playingSegId={playingSegId}
                      synthesizingSegId={synthesizingSegId}
                      convertingSegId={convertingSegId}
                      onUpdateSegment={handleUpdateSegment}
                      onDeleteSegment={handleDeleteSegment}
                      onAddSegment={handleAddSegment}
                      onSeekVideo={(t) => setSeekTarget(t)}
                      onPreviewSegment={handlePreviewSegment}
                      onStopPreview={stopPreview}
                      onConvertSegment={handleConvertSegment}
                    />
                  )}
                </div>
              </div>

              {/* Generation, HD Quality & Audio Mix Bar */}
              <div className="flex flex-col gap-4 border-t border-[#232E52] bg-[#0F162D] px-5 sm:px-6 py-4 rounded-b-xl">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  {/* Audio mix */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1 rounded-lg border border-[#232E52] bg-[#0B1226] p-1">
                      <button
                        type="button"
                        onClick={() => setAudioMix("replace")}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          audioMix === "replace"
                            ? "bg-[#D4AF37] text-[#0A0F1F] font-semibold"
                            : "text-[#B8C2DC] hover:text-[#F7F3E9]"
                        }`}
                      >
                        {isTa ? "புதிய குரல் மட்டும்" : "Voiceover only"}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(video && !video.hasAudio)}
                        onClick={() => setAudioMix("duck")}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                          audioMix === "duck"
                            ? "bg-[#D4AF37] text-[#0A0F1F] font-semibold"
                            : "text-[#B8C2DC] hover:text-[#F7F3E9]"
                        }`}
                      >
                        {isTa ? "பின்னணி இசையுடன்" : "Keep BG audio"}
                      </button>
                    </div>

                    {audioMix === "duck" ? (
                      <div className="flex items-center gap-2 text-xs text-[#B8C2DC]">
                        <span>{isTa ? "அளவு" : "BG"}</span>
                        <input
                          type="range"
                          min={0.05}
                          max={0.45}
                          step={0.01}
                          value={bgVolume}
                          onChange={(e) => setBgVolume(Number(e.target.value))}
                          className="w-20 accent-[#D4AF37] cursor-pointer"
                        />
                        <span className="font-mono text-[11px] tabular-nums w-8">
                          {Math.round(bgVolume * 100)}%
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* Export Video Quality Selector */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[#B8C2DC] whitespace-nowrap">
                      {isTa ? "வீடியோ தரம்:" : "Quality:"}
                    </span>
                    <div className="flex items-center gap-1 rounded-lg border border-[#232E52] bg-[#0B1226] p-1">
                      {QUALITY_OPTIONS.map((q) => (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setVideoQuality(q.id)}
                          title={isTa ? q.hintTa : q.hintEn}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            videoQuality === q.id
                              ? "bg-[#D4AF37] text-[#0A0F1F] font-semibold"
                              : "text-[#B8C2DC] hover:text-[#F7F3E9]"
                          }`}
                        >
                          {isTa ? q.labelTa : q.labelEn}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Action Row: Re-export quality / Download / Generate */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#232E52]">
                  <p className="text-xs text-[#94A0C2]">
                    {isTa
                      ? QUALITY_OPTIONS.find((q) => q.id === videoQuality)?.hintTa
                      : QUALITY_OPTIONS.find((q) => q.id === videoQuality)?.hintEn}
                  </p>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {dubbed &&
                    (dubbed.quality !== videoQuality ||
                      dubbed.audioMix !== audioMix ||
                      Math.abs(dubbed.bgVolume - bgVolume) > 0.01) ? (
                      <button
                        type="button"
                        disabled={isBusyJob}
                        onClick={() => void handleReexportQuality(videoQuality)}
                        className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/12 px-4 text-xs font-medium text-[#F0D27A] hover:bg-[#D4AF37]/20 disabled:opacity-55 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {reexporting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {reexporting
                            ? isTa
                              ? "ஏற்றுமதி ஆகிறது..."
                              : "Re-exporting..."
                            : isTa
                              ? `${videoQuality === "original" ? "அசல்" : videoQuality} தரத்தில் புதுப்பி`
                              : `Apply ${videoQuality}`}
                        </span>
                      </button>
                    ) : null}

                    {dubbed ? (
                      <button
                        type="button"
                        disabled={downloadingVideo}
                        onClick={() => void handleDownloadVideo()}
                        className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#0D7A5F] px-4 text-xs font-semibold text-[#F7F3E9] hover:bg-[#0F8F6E] disabled:opacity-65 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
                            : isTa
                              ? `பதிவிறக்கம் (${dubbed.width}×${dubbed.height})`
                              : `Download (${dubbed.width}×${dubbed.height})`}
                        </span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      disabled={
                        !video ||
                        segments.length === 0 ||
                        isBusyJob ||
                        analyzing
                      }
                      onClick={handleGenerateDubbedVideo}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-5 text-xs font-semibold text-[#0A0F1F] hover:bg-[#E5C158] disabled:opacity-55 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {generatingVideo ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {generatingVideo
                          ? isTa
                            ? "உருவாக்கப்படுகிறது..."
                            : "Generating..."
                          : isTa
                            ? dubbed
                              ? "மீண்டும் உருவாக்கு"
                              : "வாய்ஸ் ஓவர் வீடியோ உருவாக்கு"
                            : dubbed
                              ? "Regenerate video"
                              : "Generate dubbed video"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <TextToSpeechPanel
            uiLang={uiLang}
            voice={voice}
            onVoiceChange={setVoice}
            styleId={styleId}
            onStyleChange={setStyleId}
            nativeTamilAccent={nativeTamilAccent}
            onNativeTamilAccentChange={setNativeTamilAccent}
          />
        )}
      </main>
    </div>
  );
}
