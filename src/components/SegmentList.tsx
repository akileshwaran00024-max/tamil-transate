import {
  ArrowLeftRight,
  Loader2,
  Play,
  Plus,
  Square,
  Trash2,
} from "lucide-react";
import type { CaptionSegment, ScriptMode, UiLanguage } from "../types/studio";
import { formatTime } from "../utils/format";

interface SegmentListProps {
  uiLang: UiLanguage;
  segments: CaptionSegment[];
  scriptMode: ScriptMode;
  activeTime: number;
  maxDuration: number;
  playingSegId: string | null;
  synthesizingSegId: string | null;
  convertingSegId: string | null;
  onUpdateSegment: (id: string, patch: Partial<CaptionSegment>) => void;
  onDeleteSegment: (id: string) => void;
  onAddSegment: () => void;
  onSeekVideo: (time: number) => void;
  onPreviewSegment: (seg: CaptionSegment) => void;
  onStopPreview: () => void;
  onConvertSegment: (
    seg: CaptionSegment,
    direction: "to-tamil" | "to-tanglish"
  ) => void;
}

export function SegmentList({
  uiLang,
  segments,
  scriptMode,
  activeTime,
  maxDuration,
  playingSegId,
  synthesizingSegId,
  convertingSegId,
  onUpdateSegment,
  onDeleteSegment,
  onAddSegment,
  onSeekVideo,
  onPreviewSegment,
  onStopPreview,
  onConvertSegment,
}: SegmentListProps) {
  const isTa = uiLang === "ta";

  if (segments.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <p className="text-sm font-medium text-[#F7F3E9]">
          {isTa
            ? "இன்னும் கேப்சன்கள் படிக்கப்படவில்லை"
            : "No caption segments yet"}
        </p>
        <p className="mt-1 max-w-md text-xs text-[#94A0C2] leading-relaxed">
          {isTa
            ? "வீடியோவில் உள்ள கேப்சன்களைத் தானாக எடுக்க “கேப்சன் படி (AI)” பட்டனை அழுத்தவும் அல்லது கைமுறையாக வரியைச் சேர்க்கவும்."
            : "Click “Read captions” to automatically extract on-screen captions with timestamps, or add lines manually."}
        </p>
        <button
          type="button"
          onClick={onAddSegment}
          className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D4AF37]/35 bg-[#0B1226] px-3.5 text-xs font-medium text-[#F0D27A] hover:bg-[#1A254A] transition-colors cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isTa ? "வரி சேர்க்க" : "Add line manually"}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col divide-y divide-[#232E52]">
      {segments.map((seg, index) => {
        const isCurrent =
          activeTime >= seg.startTime && activeTime <= seg.endTime + 0.15;
        const isPlaying = playingSegId === seg.id;
        const isSynth = synthesizingSegId === seg.id;
        const isConv = convertingSegId === seg.id;
        const duration = Math.max(0, seg.endTime - seg.startTime);

        return (
          <div
            key={seg.id}
            className={`py-4 transition-colors ${
              isCurrent ? "bg-[#D4AF37]/6 -mx-5 px-5" : ""
            }`}
          >
            {/* Row Header: index, timestamps, inline actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
              <div className="flex items-center gap-2 text-xs text-[#94A0C2]">
                <button
                  type="button"
                  onClick={() => onSeekVideo(seg.startTime)}
                  className="font-mono font-semibold text-[#E5C158] hover:underline tabular-nums cursor-pointer"
                >
                  {String(index + 1).padStart(2, "0")}.
                </button>
                <div className="flex items-center gap-1 font-mono text-[11px] tabular-nums">
                  <input
                    type="number"
                    min={0}
                    max={maxDuration || 600}
                    step={0.1}
                    value={seg.startTime}
                    aria-label={`Segment ${index + 1} start time`}
                    onChange={(e) => {
                      const v = Math.max(0, Number(e.target.value) || 0);
                      onUpdateSegment(seg.id, {
                        startTime: Number(v.toFixed(2)),
                      });
                    }}
                    className="w-16 rounded border border-[#2C3863] bg-[#0B1226] px-1.5 py-0.5 text-center text-[#F7F3E9] focus:border-[#D4AF37] focus:outline-none"
                  />
                  <span className="text-[#6B79A3]">–</span>
                  <input
                    type="number"
                    min={0}
                    max={maxDuration || 600}
                    step={0.1}
                    value={seg.endTime}
                    aria-label={`Segment ${index + 1} end time`}
                    onChange={(e) => {
                      const v = Math.max(
                        seg.startTime + 0.5,
                        Number(e.target.value) || 0
                      );
                      onUpdateSegment(seg.id, {
                        endTime: Number(v.toFixed(2)),
                      });
                    }}
                    className="w-16 rounded border border-[#2C3863] bg-[#0B1226] px-1.5 py-0.5 text-center text-[#F7F3E9] focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px] tabular-nums">
                  {duration.toFixed(1)}s
                </span>
                {seg.audioBase64 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#34D399] font-medium">
                      {isTa ? "குரல் தயார்" : "Audio ready"}
                    </span>
                  </>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isSynth}
                  onClick={() =>
                    isPlaying ? onStopPreview() : onPreviewSegment(seg)
                  }
                  className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                    isPlaying
                      ? "border-[#D4AF37] bg-[#D4AF37]/15 text-[#F0D27A]"
                      : "border-[#2C3863] bg-[#0B1226] text-[#F7F3E9] hover:border-[#D4AF37]/45 hover:text-[#F0D27A]"
                  }`}
                >
                  {isSynth ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isPlaying ? (
                    <Square className="h-3 w-3 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isSynth
                      ? isTa
                        ? "உருவாக்குகிறது..."
                        : "Generating..."
                      : isPlaying
                        ? isTa
                          ? "நிறுத்து"
                          : "Stop"
                        : isTa
                          ? "கேள்"
                          : "Preview"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onDeleteSegment(seg.id)}
                  aria-label={isTa ? "வரியை நீக்கு" : "Delete segment"}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-[#8E9BBF] hover:bg-[#3B0D1D]/70 hover:text-[#FDA4AF] transition-colors cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Detected on-screen caption reference */}
            {seg.originalCaption ? (
              <p className="mb-2.5 text-xs text-[#94A0C2]">
                <span className="font-medium text-[#C8D0E4]">
                  {isTa ? "திரை கேப்சன்:" : "On-screen:"}
                </span>{" "}
                “{seg.originalCaption}”{" "}
                <span className="font-mono text-[11px] text-[#6B79A3] tabular-nums">
                  ({formatTime(seg.startTime)})
                </span>
              </p>
            ) : null}

            {/* Dual Editable Scripts: Tamil + Tanglish */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {/* Tamil script */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium text-[#B8C2DC]">
                    {isTa ? "தமிழ் (பேச்சுத் தமிழ்)" : "Tamil script"}
                    {scriptMode === "tamil" ? (
                      <span className="ml-1.5 text-[#E5C158]">
                        · {isTa ? "பயன்பாட்டில்" : "Active"}
                      </span>
                    ) : null}
                  </label>
                  <button
                    type="button"
                    disabled={isConv || !seg.tamilText.trim()}
                    onClick={() => onConvertSegment(seg, "to-tanglish")}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E5C158] hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                    <span>Tanglish</span>
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={seg.tamilText}
                  onChange={(e) =>
                    onUpdateSegment(seg.id, { tamilText: e.target.value })
                  }
                  placeholder={
                    isTa
                      ? "இங்கே தமிழ் வாய்ஸ் ஓவர் வரியை உள்ளிடவும்..."
                      : "Enter spoken Tamil text..."
                  }
                  className={`w-full rounded-lg border px-3 py-2 text-sm leading-relaxed text-[#F7F3E9] placeholder:text-[#6B79A3] focus:border-[#D4AF37] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/20 resize-none ${
                    scriptMode === "tamil"
                      ? "border-[#D4AF37]/40 bg-[#0B1226]"
                      : "border-[#232E52] bg-[#0D142B]"
                  }`}
                />
              </div>

              {/* Tanglish script */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium text-[#B8C2DC]">
                    {isTa ? "டங்க்லிஷ் (Tanglish)" : "Tanglish script"}
                    {scriptMode === "tanglish" ? (
                      <span className="ml-1.5 text-[#E5C158]">
                        · {isTa ? "பயன்பாட்டில்" : "Active"}
                      </span>
                    ) : null}
                  </label>
                  <button
                    type="button"
                    disabled={isConv || !seg.tanglishText.trim()}
                    onClick={() => onConvertSegment(seg, "to-tamil")}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E5C158] hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                    <span>தமிழ்</span>
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={seg.tanglishText}
                  onChange={(e) =>
                    onUpdateSegment(seg.id, { tanglishText: e.target.value })
                  }
                  placeholder="Friends, naan Day 1 video post panni..."
                  className={`w-full rounded-lg border px-3 py-2 text-sm leading-relaxed text-[#F7F3E9] placeholder:text-[#6B79A3] focus:border-[#D4AF37] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/20 resize-none ${
                    scriptMode === "tanglish"
                      ? "border-[#D4AF37]/40 bg-[#0B1226]"
                      : "border-[#232E52] bg-[#0D142B]"
                  }`}
                />
              </div>
            </div>
          </div>
        );
      })}

      {/* Add segment row */}
      <div className="pt-4">
        <button
          type="button"
          onClick={onAddSegment}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-dashed border-[#D4AF37]/35 px-3.5 text-xs font-medium text-[#C8D0E4] hover:border-[#D4AF37] hover:text-[#F0D27A] transition-colors cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isTa ? "புதிய கேப்சன் வரி சேர்க்க" : "Add caption segment"}</span>
        </button>
      </div>
    </div>
  );
}
