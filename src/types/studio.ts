export type UiLanguage = "ta" | "en";

export type StudioTab = "dubbing" | "tts" | "sample";

export type ScriptMode = "tamil" | "tanglish";

export type AudioMixMode = "replace" | "duck";

export type VideoQuality = "1080p" | "720p" | "original";

export type VoiceId = "Puck" | "Charon" | "Fenrir" | "Kore" | "Zephyr";

export interface VoiceOption {
  id: VoiceId;
  name: string;
  labelTa: string;
  descEn: string;
  descTa: string;
  gender: "male" | "female";
}

export interface StyleOption {
  id: string;
  labelEn: string;
  labelTa: string;
  prompt: string;
}

export interface VideoMeta {
  videoId: string;
  fileName: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  sizeBytes: number;
  videoUrl: string;
  isSample?: boolean;
}

export interface CaptionSegment {
  id: string;
  startTime: number;
  endTime: number;
  originalCaption: string;
  tamilText: string;
  tanglishText: string;
  /** Base64 WAV cache generated for this segment */
  audioBase64?: string;
  /** Script key that produced the cached audio so edits invalidate cache */
  audioCacheKey?: string;
  audioDuration?: number;
}

export interface AnalysisResponse {
  summary: string;
  detectedLanguage: string;
  segments: Array<{
    startTime: number;
    endTime: number;
    originalCaption: string;
    tamilText: string;
    tanglishText: string;
  }>;
}

export interface DubbedVideoResult {
  jobId: string;
  videoUrl: string;
  audioUrl: string;
  duration: number;
  fileSizeBytes: number;
  width: number;
  height: number;
  quality: VideoQuality;
  audioMix: AudioMixMode;
  bgVolume: number;
  /** Verified local Blob URL for instant playback & download */
  localBlobUrl?: string;
  /** True when the MP4 binary is verified and backed up in browser */
  backupReady?: boolean;
  segmentsTiming?: Array<{
    id: string;
    startTime: number;
    actualStart: number;
    actualDuration: number;
    tempoApplied: number;
  }>;
}

export type JobStatus = "queued" | "synthesizing" | "encoding" | "ready" | "error";

export interface JobStatusResponse {
  jobId: string;
  status: JobStatus;
  progressPercent: number;
  stage: string;
  completedSegments: number;
  totalSegments: number;
  result?: DubbedVideoResult;
  error?: string;
}

export interface QualityOption {
  id: VideoQuality;
  labelEn: string;
  labelTa: string;
  hintEn: string;
  hintTa: string;
}

export const QUALITY_OPTIONS: QualityOption[] = [
  {
    id: "720p",
    labelEn: "720p HD",
    labelTa: "720p HD",
    hintEn: "Fast crisp HD · Recommended default · 48kHz AAC",
    hintTa: "வேகமான தெளிவான HD · பரிந்துரைக்கப்படுவது · 48kHz ஆடியோ",
  },
  {
    id: "1080p",
    labelEn: "1080p HD",
    labelTa: "1080p HD",
    hintEn: "Sharp Full HD upscale · Larger file · 48kHz AAC",
    hintTa: "மிகத் தெளிவான Full HD · 48kHz ஆடியோ",
  },
  {
    id: "original",
    labelEn: "Original",
    labelTa: "அசல் தரம்",
    hintEn: "Keep exact source resolution · Fastest",
    hintTa: "மூல வீடியோ அளவிலேயே மிக வேகமான பதிவிறக்கம்",
  },
];

export const VOICE_OPTIONS: VoiceOption[] = [
  {
    id: "Puck",
    name: "Puck",
    labelTa: "யுவன் (இளைஞர்)",
    descEn: "Energetic young creator voice",
    descTa: "உற்சாகமான இளைஞர் குரல்",
    gender: "male",
  },
  {
    id: "Charon",
    name: "Charon",
    labelTa: "கதிர் (ஆழமான)",
    descEn: "Deep, clear storytelling voice",
    descTa: "ஆழமான கதைசொல்லி குரல்",
    gender: "male",
  },
  {
    id: "Fenrir",
    name: "Fenrir",
    labelTa: "விக்ரம் (வலிமையான)",
    descEn: "Bold, punchy reel narrator",
    descTa: "துடிப்பான ரீல்ஸ் குரல்",
    gender: "male",
  },
  {
    id: "Kore",
    name: "Kore",
    labelTa: "காவியா (இனிமையான)",
    descEn: "Warm, natural female voice",
    descTa: "இனிமையான இயல்பான குரல்",
    gender: "female",
  },
  {
    id: "Zephyr",
    name: "Zephyr",
    labelTa: "அனன்யா (தெளிவான)",
    descEn: "Bright, expressive female voice",
    descTa: "தெளிவான, அழகான பெண் குரல்",
    gender: "female",
  },
];

export const STYLE_OPTIONS: StyleOption[] = [
  {
    id: "creator",
    labelEn: "Energetic Creator",
    labelTa: "உற்சாகமான ரீல்ஸ்",
    prompt:
      "Enthusiastic, warm, friendly young Tamil social media creator narrating a viral vertical reel. Natural conversational rhythm, expressive pacing, clear diction, authentic spoken Tamil intonation.",
  },
  {
    id: "story",
    labelEn: "Storyteller",
    labelTa: "கதைசொல்லி",
    prompt:
      "Engaging, expressive Tamil storyteller with natural pauses and emotional warmth. Smooth conversational delivery like talking to a close friend.",
  },
  {
    id: "casual",
    labelEn: "Friendly Casual",
    labelTa: "நட்பான பேச்சு",
    prompt:
      "Relaxed, everyday spoken Tamil friendly voice, approachable and authentic, medium pace, crisp pronunciation.",
  },
  {
    id: "news",
    labelEn: "Clear Presenter",
    labelTa: "செய்தி / விளக்கம்",
    prompt:
      "Clear, confident, articulate Tamil presenter explaining concepts cleanly with crisp pacing and balanced energy.",
  },
  {
    id: "hype",
    labelEn: "Motivational",
    labelTa: "ஊக்கமூட்டும் குரல்",
    prompt:
      "Passionate, uplifting, energetic Tamil motivational speaker encouraging viewers with strong vocal clarity and excitement.",
  },
];
