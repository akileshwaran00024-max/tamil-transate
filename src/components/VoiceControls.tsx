import {
  STYLE_OPTIONS,
  VOICE_OPTIONS,
  type ScriptMode,
  type UiLanguage,
  type VoiceId,
} from "../types/studio";

interface VoiceControlsProps {
  uiLang: UiLanguage;
  voice: VoiceId;
  onVoiceChange: (voice: VoiceId) => void;
  styleId: string;
  onStyleChange: (styleId: string) => void;
  scriptMode?: ScriptMode;
  onScriptModeChange?: (mode: ScriptMode) => void;
  nativeTamilAccent: boolean;
  onNativeTamilAccentChange: (val: boolean) => void;
  showScriptMode?: boolean;
}

export function VoiceControls({
  uiLang,
  voice,
  onVoiceChange,
  styleId,
  onStyleChange,
  scriptMode = "tamil",
  onScriptModeChange,
  nativeTamilAccent,
  onNativeTamilAccentChange,
  showScriptMode = true,
}: VoiceControlsProps) {
  const isTa = uiLang === "ta";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-5 border-b border-[#232E52]">
      {/* Voice Selection */}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="voice-select"
          className="text-xs font-medium text-[#B8C2DC]"
        >
          {isTa ? "குரல் (Voice)" : "Voice"}
        </label>
        <select
          id="voice-select"
          value={voice}
          onChange={(e) => onVoiceChange(e.target.value as VoiceId)}
          className="h-10 w-full rounded-lg border border-[#2C3863] bg-[#0B1226] px-3 text-sm text-[#F7F3E9] focus:border-[#D4AF37] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/20"
        >
          {VOICE_OPTIONS.map((v) => (
            <option key={v.id} value={v.id} className="bg-[#0F162D] text-[#F7F3E9]">
              {isTa ? `${v.labelTa} · ${v.name}` : `${v.name} — ${v.descEn}`}
            </option>
          ))}
        </select>
      </div>

      {/* Style Selection */}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="style-select"
          className="text-xs font-medium text-[#B8C2DC]"
        >
          {isTa ? "பேசும் முறை (Tone)" : "Speaking style"}
        </label>
        <select
          id="style-select"
          value={styleId}
          onChange={(e) => onStyleChange(e.target.value)}
          className="h-10 w-full rounded-lg border border-[#2C3863] bg-[#0B1226] px-3 text-sm text-[#F7F3E9] focus:border-[#D4AF37] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/20"
        >
          {STYLE_OPTIONS.map((s) => (
            <option key={s.id} value={s.id} className="bg-[#0F162D] text-[#F7F3E9]">
              {isTa ? s.labelTa : s.labelEn}
            </option>
          ))}
        </select>
      </div>

      {/* Speech Script Mode */}
      {showScriptMode && onScriptModeChange ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[#B8C2DC]">
            {isTa ? "வாய்ஸ் ஓவர் மொழி" : "Voiceover script"}
          </span>
          <div className="flex h-10 items-center rounded-lg border border-[#232E52] bg-[#0B1226] p-1">
            <button
              type="button"
              onClick={() => onScriptModeChange("tamil")}
              className={`flex-1 h-full rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scriptMode === "tamil"
                  ? "bg-[#D4AF37] text-[#0A0F1F]"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9]"
              }`}
            >
              தமிழ்
            </button>
            <button
              type="button"
              onClick={() => onScriptModeChange("tanglish")}
              className={`flex-1 h-full rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scriptMode === "tanglish"
                  ? "bg-[#D4AF37] text-[#0A0F1F]"
                  : "text-[#B8C2DC] hover:text-[#F7F3E9]"
              }`}
            >
              Tanglish
            </button>
          </div>
        </div>
      ) : null}

      {/* Authentic Tamil Pronunciation Toggle */}
      <div className="flex flex-col gap-1.5 justify-end">
        <span className="text-xs font-medium text-[#B8C2DC]">
          {isTa ? "உச்சரிப்பு" : "Pronunciation"}
        </span>
        <button
          type="button"
          onClick={() => onNativeTamilAccentChange(!nativeTamilAccent)}
          aria-pressed={nativeTamilAccent}
          className={`flex h-10 w-full items-center justify-between rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            nativeTamilAccent
              ? "border-[#D4AF37]/45 bg-[#D4AF37]/12 text-[#F0D27A]"
              : "border-[#2C3863] bg-[#0B1226] text-[#B8C2DC] hover:border-[#D4AF37]/30 hover:text-[#F7F3E9]"
          }`}
        >
          <span className="truncate">
            {isTa ? "இயல்பான தமிழ் உச்சரிப்பு" : "Native Tamil accent"}
          </span>
          <span className="ml-2 font-mono text-[11px] font-semibold">
            {nativeTamilAccent ? "ON" : "OFF"}
          </span>
        </button>
      </div>
    </div>
  );
}
