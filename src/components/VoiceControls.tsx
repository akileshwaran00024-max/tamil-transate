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
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-5 border-b border-[#E4E7EC]">
      {/* Voice Selection */}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="voice-select"
          className="text-xs font-medium text-[#475467]"
        >
          {isTa ? "குரல் (Voice)" : "Voice"}
        </label>
        <select
          id="voice-select"
          value={voice}
          onChange={(e) => onVoiceChange(e.target.value as VoiceId)}
          className="h-10 w-full rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
        >
          {VOICE_OPTIONS.map((v) => (
            <option key={v.id} value={v.id}>
              {isTa ? `${v.labelTa} · ${v.name}` : `${v.name} — ${v.descEn}`}
            </option>
          ))}
        </select>
      </div>

      {/* Style Selection */}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="style-select"
          className="text-xs font-medium text-[#475467]"
        >
          {isTa ? "பேசும் முறை (Tone)" : "Speaking style"}
        </label>
        <select
          id="style-select"
          value={styleId}
          onChange={(e) => onStyleChange(e.target.value)}
          className="h-10 w-full rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
        >
          {STYLE_OPTIONS.map((s) => (
            <option key={s.id} value={s.id}>
              {isTa ? s.labelTa : s.labelEn}
            </option>
          ))}
        </select>
      </div>

      {/* Speech Script Mode */}
      {showScriptMode && onScriptModeChange ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[#475467]">
            {isTa ? "வாய்ஸ் ஓவர் மொழி" : "Voiceover script"}
          </span>
          <div className="flex h-10 items-center rounded-lg bg-[#F1F3F6] p-1">
            <button
              type="button"
              onClick={() => onScriptModeChange("tamil")}
              className={`flex-1 h-full rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scriptMode === "tamil"
                  ? "bg-white text-[#111827] shadow-xs"
                  : "text-[#475467] hover:text-[#111827]"
              }`}
            >
              தமிழ்
            </button>
            <button
              type="button"
              onClick={() => onScriptModeChange("tanglish")}
              className={`flex-1 h-full rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scriptMode === "tanglish"
                  ? "bg-white text-[#111827] shadow-xs"
                  : "text-[#475467] hover:text-[#111827]"
              }`}
            >
              Tanglish
            </button>
          </div>
        </div>
      ) : null}

      {/* Authentic Tamil Pronunciation Toggle */}
      <div className="flex flex-col gap-1.5 justify-end">
        <span className="text-xs font-medium text-[#475467]">
          {isTa ? "உச்சரிப்பு" : "Pronunciation"}
        </span>
        <button
          type="button"
          onClick={() => onNativeTamilAccentChange(!nativeTamilAccent)}
          aria-pressed={nativeTamilAccent}
          className={`flex h-10 w-full items-center justify-between rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            nativeTamilAccent
              ? "border-[#1D4ED8]/30 bg-[#EFF6FF] text-[#1D4ED8]"
              : "border-[#D0D5DD] bg-white text-[#475467] hover:bg-[#F8F9FB]"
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
