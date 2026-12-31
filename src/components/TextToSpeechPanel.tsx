import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Download,
  Loader2,
  Pause,
  Play,
  Volume2,
} from "lucide-react";
import {
  STYLE_OPTIONS,
  type UiLanguage,
  type VoiceId,
} from "../types/studio";
import { VoiceControls } from "./VoiceControls";
import { base64ToBlobUrl, formatTime, triggerBlobDownload } from "../utils/format";
import { apiFetchJson } from "../utils/media";

interface TextToSpeechPanelProps {
  uiLang: UiLanguage;
  voice: VoiceId;
  onVoiceChange: (voice: VoiceId) => void;
  styleId: string;
  onStyleChange: (styleId: string) => void;
  nativeTamilAccent: boolean;
  onNativeTamilAccentChange: (val: boolean) => void;
}

const SAMPLE_PROMPTS = [
  {
    id: "laptop",
    labelEn: "Day 1 Challenge Reel",
    labelTa: "டே 1 சேலஞ்ச் ரீல்",
    tamil:
      "பிரண்ட்ஸ், நான் டே ஒன் வீடியோ போஸ்ட் பண்ணி பன்னிரண்டு மணி நேரத்துக்கு மேல ஆகுது. ஆனா இன்னும் ஒரு ரூபாய் கூட யாரும் கொடுக்கல! பாக்குற நீங்க ஒரு ரூபாய் அனுப்புனா கூட, அதுவே எனக்கு ஒரு பெரிய ஹெல்ப் தான். லீடர்போர்டுல டாப் ஒன்ல வரவங்களுக்கு ஸ்பெஷல் ஷவுட்அவுட் உண்டு. கமெண்ட் பாருங்க!",
    tanglish:
      "Friends, naan Day 1 video post panni 12 hours mela aaguthu. Aana innum Rs.1 kooda yaarum kudukkala! Paakura neenga Rs.1 anuppuna kooda, adhuve enakku oru periya help dhaan. Leaderboard-la Top 1-ku special shoutout undu. Comment paarunga!",
  },
  {
    id: "tech",
    labelEn: "Tech Tip Short",
    labelTa: "டெக் டிப்ஸ் ஷார்ட்",
    tamil:
      "உங்க போன் ரொம்ப ஸ்லோவா இருக்கா? இந்த ஒரே ஒரு செட்டிங்கை மட்டும் மாத்திப் பாருங்க, போன் சூப்பர் ஃபாஸ்டா மாறிடும். மறக்காம சேவ் பண்ணிக்கோங்க!",
    tanglish:
      "Unga phone romba slow-aa irukkaa? Indha ore oru setting-ah mattum maathi paarunga, phone super fast-aa maaridum. Marakkaama save pannikkonga!",
  },
  {
    id: "motivation",
    labelEn: "Motivation Line",
    labelTa: "ஊக்கமூட்டும் வரி",
    tamil:
      "இன்னைக்கு கஷ்டமா இருக்கலாம். ஆனா கிவ் அப் பண்ணாதீங்க. தினமும் சின்ன சின்ன முயற்சி எடுத்தாலே போதும், நிச்சயம் வெற்றி கிடைக்கும்!",
    tanglish:
      "Innaikku kashtamaa irukkalaam. Aana give up pannaadheenga. Dhinamum chinna chinna muyarchi eduthaale podhum, nichayam vetri kidaikkum!",
  },
];

export function TextToSpeechPanel({
  uiLang,
  voice,
  onVoiceChange,
  styleId,
  onStyleChange,
  nativeTamilAccent,
  onNativeTamilAccentChange,
}: TextToSpeechPanelProps) {
  const isTa = uiLang === "ta";
  const [text, setText] = useState(SAMPLE_PROMPTS[0].tanglish);
  const [loading, setLoading] = useState(false);
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBase64, setAudioBase64] = useState<string | null>(null);
  const [spokenUsed, setSpokenUsed] = useState<string>("");
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [mp3Loading, setMp3Loading] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const activeStyle =
    STYLE_OPTIONS.find((s) => s.id === styleId)?.prompt ||
    STYLE_OPTIONS[0].prompt;

  const handleConvert = async (direction: "to-tamil" | "to-tanglish" | "polish-spoken") => {
    if (!text.trim()) return;
    setConverting(true);
    setError(null);
    try {
      const data = await apiFetchJson<{ result: string }>(
        "/api/convert-script",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, direction }),
        },
        uiLang
      );
      setText(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to convert text.");
    } finally {
      setConverting(false);
    }
  };

  const handleGenerate = async () => {
    if (!text.trim()) {
      setError(isTa ? "தயவுசெய்து உரையை உள்ளிடவும்." : "Please enter some text first.");
      return;
    }
    setLoading(true);
    setError(null);
    setIsPlaying(false);
    if (audioRef.current) {
      audioRef.current.pause();
    }
    try {
      const data = await apiFetchJson<{
        audioBase64: string;
        mimeType?: string;
        duration?: number;
        spokenText?: string;
      }>(
        "/api/tts",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            voice,
            style: activeStyle,
            nativeTamilAccent,
            format: "wav",
          }),
        },
        uiLang
      );
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      const nextUrl = base64ToBlobUrl(data.audioBase64, data.mimeType || "audio/wav");
      setAudioUrl(nextUrl);
      setAudioBase64(data.audioBase64);
      setDuration(Number(data.duration) || 0);
      setCurrentTime(0);
      setSpokenUsed(data.spokenText || "");
      // Auto-play newly generated clip
      setTimeout(() => {
        audioRef.current?.play().catch(() => {});
      }, 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate voiceover.");
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadMp3 = async () => {
    if (!text.trim()) return;
    setMp3Loading(true);
    setError(null);
    try {
      const data = await apiFetchJson<{ audioBase64: string }>(
        "/api/tts",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: spokenUsed || text,
            voice,
            style: activeStyle,
            nativeTamilAccent,
            format: "mp3",
          }),
        },
        uiLang
      );
      const mp3Url = base64ToBlobUrl(data.audioBase64, "audio/mpeg");
      triggerBlobDownload(mp3Url, "kuralstudio-voiceover.mp3");
      setTimeout(() => URL.revokeObjectURL(mp3Url), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download MP3.");
    } finally {
      setMp3Loading(false);
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main TTS Editor */}
      <div className="lg:col-span-8 rounded-xl border border-[#D4AF37]/20 bg-[#121B36] p-6 shadow-[0_12px_36px_rgba(0,0,0,0.28)]">
        <VoiceControls
          uiLang={uiLang}
          voice={voice}
          onVoiceChange={onVoiceChange}
          styleId={styleId}
          onStyleChange={onStyleChange}
          nativeTamilAccent={nativeTamilAccent}
          onNativeTamilAccentChange={onNativeTamilAccentChange}
          showScriptMode={false}
        />

        {/* Sample presets */}
        <div className="flex flex-wrap items-center gap-2 pt-5 pb-3">
          <span className="text-xs font-medium text-[#94A0C2]">
            {isTa ? "மாதிரி வரிகள்:" : "Presets:"}
          </span>
          {SAMPLE_PROMPTS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                setText(isTa ? preset.tamil : preset.tanglish)
              }
              className="rounded-md border border-[#2C3863] bg-[#0B1226] px-2.5 py-1 text-xs font-medium text-[#C8D0E4] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isTa ? preset.labelTa : preset.labelEn}
            </button>
          ))}
        </div>

        {/* Textarea */}
        <div className="flex flex-col gap-2">
          <textarea
            rows={7}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              isTa
                ? "தமிழ் அல்லது Tanglish வரிகளை இங்கே தட்டச்சு செய்யவும் அல்லது ஒட்டவும்..."
                : "Type or paste Tamil or Tanglish script here..."
            }
            className="w-full rounded-xl border border-[#2C3863] bg-[#0B1226] p-4 text-[15px] leading-relaxed text-[#F7F3E9] placeholder:text-[#6B79A3] focus:border-[#D4AF37] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/25"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={converting || !text.trim()}
                onClick={() => handleConvert("to-tamil")}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2C3863] bg-[#0B1226] px-2.5 text-xs font-medium text-[#C8D0E4] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>{isTa ? "தமிழ் எழுத்துக்கு மாற்று" : "Convert to Tamil"}</span>
              </button>
              <button
                type="button"
                disabled={converting || !text.trim()}
                onClick={() => handleConvert("to-tanglish")}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2C3863] bg-[#0B1226] px-2.5 text-xs font-medium text-[#C8D0E4] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>{isTa ? "Tanglish-க்கு மாற்று" : "Convert to Tanglish"}</span>
              </button>
              <button
                type="button"
                disabled={converting || !text.trim()}
                onClick={() => handleConvert("polish-spoken")}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2C3863] bg-[#0B1226] px-2.5 text-xs font-medium text-[#C8D0E4] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <span>{isTa ? "பேச்சு நடை சீரமை" : "Polish for speech"}</span>
              </button>
            </div>
            <span className="font-mono text-xs text-[#94A0C2] tabular-nums">
              {text.length} / 3500
            </span>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[#E11D48]/40 bg-[#3B0D1D] px-4 py-3 text-xs text-[#FECDD3]"
          >
            {error}
          </div>
        ) : null}

        {/* Generate Action */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={loading || !text.trim()}
            onClick={handleGenerate}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-6 text-sm font-semibold text-[#0A0F1F] hover:bg-[#E5C158] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
            <span>
              {loading
                ? isTa
                  ? "குரல் உருவாக்கப்படுகிறது..."
                  : "Generating voiceover..."
                : isTa
                  ? "வாய்ஸ் ஓவர் உருவாக்கு"
                  : "Generate voiceover"}
            </span>
          </button>

          {audioUrl && audioBase64 ? (
            <>
              <button
                type="button"
                onClick={() =>
                  triggerBlobDownload(audioUrl, "kuralstudio-voiceover.wav")
                }
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#2C3863] bg-[#0B1226] px-4 text-sm font-medium text-[#F7F3E9] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>WAV</span>
              </button>
              <button
                type="button"
                disabled={mp3Loading}
                onClick={handleDownloadMp3}
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#2C3863] bg-[#0B1226] px-4 text-sm font-medium text-[#F7F3E9] hover:border-[#D4AF37]/50 hover:text-[#F0D27A] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {mp3Loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>MP3</span>
              </button>
            </>
          ) : null}
        </div>

        {/* Output Audio Player */}
        {audioUrl ? (
          <div className="mt-6 pt-5 border-t border-[#232E52]">
            <audio
              ref={audioRef}
              src={audioUrl}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration)) {
                  setDuration(e.currentTarget.duration);
                }
              }}
              className="hidden"
            />
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#D4AF37] text-[#0A0F1F] hover:bg-[#E5C158] cursor-pointer shrink-0 transition-colors"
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
                  if (audioRef.current) audioRef.current.currentTime = val;
                }}
                aria-label="Audio playback progress"
                className="h-1.5 flex-1 accent-[#D4AF37] cursor-pointer"
              />

              <span className="font-mono text-xs text-[#B8C2DC] tabular-nums whitespace-nowrap shrink-0">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            {spokenUsed && spokenUsed !== text.trim() ? (
              <p className="mt-3 text-xs text-[#94A0C2] leading-relaxed">
                <span className="font-medium text-[#F0D27A]">
                  {isTa ? "தமிழ் உச்சரிப்பு உரை:" : "Spoken Tamil phonetics used:"}
                </span>{" "}
                {spokenUsed}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Live Reel Caption Card Preview */}
      <div className="lg:col-span-4 rounded-xl border border-[#D4AF37]/20 bg-[#121B36] p-5 shadow-[0_12px_36px_rgba(0,0,0,0.28)]">
        <div className="flex items-center justify-between pb-3 text-xs text-[#94A0C2]">
          <span className="font-medium text-[#C8D0E4]">
            {isTa ? "ரீல் கேப்சன் முன்னோட்டம்" : "Reel caption preview"}
          </span>
          <span className="font-mono tabular-nums">9:16</span>
        </div>

        <div className="relative mx-auto flex w-full max-w-[280px] flex-col justify-between overflow-hidden rounded-xl border border-[#D4AF37]/30 bg-gradient-to-b from-[#172248] via-[#101833] to-[#0A0F1F] p-5 aspect-[9/16]">
          <div className="text-center">
            <p className="text-xs font-semibold text-[#F0D27A]">
              #TamilCreatorVoice
            </p>
            <p className="mt-1 font-mono text-[11px] text-[#B8C2DC] tabular-nums">
              {voice} · {isPlaying ? "Speaking" : audioUrl ? "Ready" : "Preview"}
            </p>
          </div>

          <div className="my-auto flex flex-col items-center gap-3">
            <div className="flex h-16 items-end gap-1.5">
              {[22, 42, 60, 34, 52, 26, 46].map((h, i) => (
                <div
                  key={i}
                  style={{
                    height: isPlaying ? `${Math.max(18, ((h + i * 11) % 58) + 12)}px` : `${h * 0.45}px`,
                    transitionDelay: `${i * 30}ms`,
                  }}
                  className={`w-2 rounded-full transition-all duration-200 ${
                    isPlaying ? "bg-[#D4AF37]" : "bg-[#D4AF37]/35"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#D4AF37]/35 bg-[#0B1226]/95 px-4 py-3.5 shadow-md">
            <p className="text-center text-xs font-semibold leading-snug text-[#F7F3E9] line-clamp-4">
              {text.trim() ||
                (isTa
                  ? "உங்கள் கேப்சன் இங்கே தோன்றும்..."
                  : "Your caption text appears here...")}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
