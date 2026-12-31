import "dotenv/config";
import express from "express";
import multer from "multer";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { GoogleGenAI } from "@google/genai";

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const SAMPLE_VIDEO_PATH = path.resolve(
  ROOT_DIR,
  "public",
  "assets",
  "aistudio",
  "12_hours_aachu__innum__0___Aana_give_up_panna_maatten_____1_kooda_enakku_periya_help._Mudiyalana_29329594.mp4"
);

const TEMP_BASE = path.resolve(os.tmpdir(), "kural-studio");
const VIDEOS_DIR = path.resolve(TEMP_BASE, "videos");
const OUTPUTS_DIR = path.resolve(TEMP_BASE, "outputs");
const JOBS_DIR = path.resolve(TEMP_BASE, "jobs");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_VIDEO_MIMES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
]);
const ALLOWED_VOICES = new Set(["Puck", "Charon", "Fenrir", "Kore", "Zephyr"]);
const ALLOWED_QUALITIES = new Set(["1080p", "720p", "original"]);
const MAX_VIDEO_BYTES = 60 * 1024 * 1024; // 60 MB
const MAX_INLINE_ANALYSIS_BYTES = 14 * 1024 * 1024; // 14 MB proxy threshold

// Dedicated Gemini clients per skill instructions
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Audio TTS requires v1beta
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

async function ensureDirs() {
  await Promise.all([
    fsp.mkdir(VIDEOS_DIR, { recursive: true }),
    fsp.mkdir(OUTPUTS_DIR, { recursive: true }),
    fsp.mkdir(JOBS_DIR, { recursive: true }),
  ]);
}

function safeResolveIn(baseDir: string, fileName: string): string {
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error("Invalid file path");
  }
  return resolved;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function sanitizeVoice(voice: unknown): string {
  return typeof voice === "string" && ALLOWED_VOICES.has(voice) ? voice : "Puck";
}

interface JobResultPayload {
  jobId: string;
  videoUrl: string;
  audioUrl: string;
  duration: number;
  fileSizeBytes: number;
  width: number;
  height: number;
  quality: "1080p" | "720p" | "original";
  audioMix: "replace" | "duck";
  bgVolume: number;
  segmentsTiming?: Array<{
    id: string;
    startTime: number;
    actualStart: number;
    actualDuration: number;
    tempoApplied: number;
  }>;
}

interface JobRecord {
  jobId: string;
  status: "queued" | "synthesizing" | "encoding" | "ready" | "error";
  progressPercent: number;
  stage: string;
  completedSegments: number;
  totalSegments: number;
  result?: JobResultPayload;
  error?: string;
  createdAt: number;
}

const jobs = new Map<string, JobRecord>();

function createJob(jobId: string, totalSegments: number, stage: string): JobRecord {
  const record: JobRecord = {
    jobId,
    status: "queued",
    progressPercent: 5,
    stage,
    completedSegments: 0,
    totalSegments,
    createdAt: Date.now(),
  };
  jobs.set(jobId, record);
  return record;
}

function updateJob(jobId: string, patch: Partial<JobRecord>) {
  const existing = jobs.get(jobId);
  if (!existing) return;
  jobs.set(jobId, { ...existing, ...patch });
}

function cleanupOldJobs() {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, rec] of jobs.entries()) {
    if (rec.createdAt < cutoff) {
      jobs.delete(id);
    }
  }
}

function sanitizeQuality(quality: unknown): "1080p" | "720p" | "original" {
  if (typeof quality === "string" && ALLOWED_QUALITIES.has(quality)) {
    return quality as "1080p" | "720p" | "original";
  }
  return "720p";
}

function buildVideoEncodeArgs(
  videoPath: string,
  videoMeta: { width: number; height: number; videoCodec: string },
  quality: "1080p" | "720p" | "original",
  targetDuration = 20
): string[] {
  const canCopy =
    path.extname(videoPath).toLowerCase() === ".mp4" &&
    videoMeta.videoCodec === "h264";

  // Keep encoded MP4 files comfortably under Cloud Run's 32 MiB single-response cap
  // (~24 MB budget total including 256 kbps AAC audio) while staying sharp for Reels/Shorts.
  const safeDur = Math.max(1, Number.isFinite(targetDuration) ? targetDuration : 20);
  const totalBudgetBps = (24 * 1024 * 1024 * 8) / safeDur;
  const videoBudgetKbps = Math.max(600, Math.floor((totalBudgetBps - 280_000) / 1000));

  if (quality === "original") {
    if (canCopy) {
      return ["-c:v", "copy"];
    }
    const maxKbps = Math.min(4000, videoBudgetKbps);
    return [
      "-c:v",
      "libx264",
      "-profile:v",
      "high",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-maxrate",
      `${maxKbps}k`,
      "-bufsize",
      `${maxKbps * 2}k`,
      "-pix_fmt",
      "yuv420p",
    ];
  }

  const isVertical = videoMeta.height >= videoMeta.width;
  if (quality === "1080p") {
    const maxKbps = Math.min(3800, videoBudgetKbps);
    const scaleExpr = isVertical ? "scale=-2:1920:flags=lanczos" : "scale=1920:-2:flags=lanczos";
    const shouldSharpen =
      (isVertical && videoMeta.height < 1920) || (!isVertical && videoMeta.width < 1920);
    const vf = shouldSharpen
      ? `${scaleExpr},unsharp=5:5:0.35:3:3:0.0,format=yuv420p`
      : `${scaleExpr},format=yuv420p`;
    return [
      "-vf",
      vf,
      "-c:v",
      "libx264",
      "-profile:v",
      "high",
      "-level",
      "4.1",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-maxrate",
      `${maxKbps}k`,
      "-bufsize",
      `${maxKbps * 2}k`,
      "-pix_fmt",
      "yuv420p",
    ];
  }

  // Fast crisp 720p HD default
  const maxKbps = Math.min(2400, videoBudgetKbps);
  const scaleExpr = isVertical ? "scale=-2:1280:flags=lanczos" : "scale=1280:-2:flags=lanczos";
  const shouldSharpen =
    (isVertical && videoMeta.height < 1280) || (!isVertical && videoMeta.width < 1280);
  const vf = shouldSharpen
    ? `${scaleExpr},unsharp=5:5:0.3:3:3:0.0,format=yuv420p`
    : `${scaleExpr},format=yuv420p`;
  return [
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-level",
    "4.0",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-maxrate",
    `${maxKbps}k`,
    "-bufsize",
    `${maxKbps * 2}k`,
    "-pix_fmt",
    "yuv420p",
  ];
}

function sanitizeStyle(style: unknown): string {
  if (typeof style !== "string" || !style.trim()) {
    return "Enthusiastic, warm, friendly young Tamil social media creator narrating a vertical reel with natural spoken Tamil rhythm and crisp pronunciation.";
  }
  return style.trim().slice(0, 400);
}

function getExtFromMime(mime: string, originalName = ""): string {
  if (mime === "video/webm") return ".webm";
  if (mime === "video/quicktime") return ".mov";
  if (mime === "video/x-m4v") return ".m4v";
  const lower = originalName.toLowerCase();
  if (lower.endsWith(".webm")) return ".webm";
  if (lower.endsWith(".mov")) return ".mov";
  return ".mp4";
}

function containsTamilScript(text: string): boolean {
  return /[\u0B80-\u0BFF]/.test(text);
}

function getErrorText(err: unknown): string {
  if (!err || typeof err !== "object") return String(err ?? "");
  const e = err as { message?: unknown; body?: unknown; status?: unknown; cause?: unknown };
  const parts: string[] = [];
  if (e.status !== undefined) parts.push(String(e.status));
  if (typeof e.message === "string") parts.push(e.message);
  if (typeof e.body === "string") parts.push(e.body);
  if (e.cause instanceof Error && e.cause.message) parts.push(e.cause.message);
  return parts.join(" ") || String(err);
}

function extractApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const fullText = getErrorText(err);
  const lower = fullText.toLowerCase();

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 500,
      message: "GEMINI_API_KEY is not configured. Please check Settings > Secrets.",
    };
  }
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403")) {
    return {
      status: 403,
      message: "Gemini API key was rejected. Please verify your key in Settings > Secrets.",
    };
  }
  if (
    lower.includes("resource_exhausted") ||
    lower.includes("too_many_requests") ||
    lower.includes("429") ||
    lower.includes("quota") ||
    lower.includes("rate limit")
  ) {
    const isDaily = lower.includes("per day") || lower.includes("daily") || lower.includes("retry in");
    const retryMatch = fullText.match(/retry in\s+([0-9hms.\s]+)/i);
    const retryText = retryMatch ? ` (retry in ${retryMatch[1].trim()})` : "";
    if (isDaily) {
      return {
        status: 429,
        message: `Gemini TTS Free Tier daily quota reached${retryText}. Please select a billing-enabled API key in Settings > Secrets to continue generating voiceovers immediately.`,
      };
    }
    return {
      status: 429,
      message: "Rate limit reached on Gemini API. Please wait a few seconds and try again.",
    };
  }
  return {
    status: 500,
    message: raw.length > 260 ? raw.slice(0, 260) + "..." : raw,
  };
}

async function cleanupOldFiles() {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000; // 2 hours
  for (const dir of [VIDEOS_DIR, OUTPUTS_DIR, JOBS_DIR]) {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = safeResolveIn(dir, entry.name);
        const stat = await fsp.stat(fullPath).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) {
          await fsp.rm(fullPath, { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch {
      // ignore cleanup failures
    }
  }
}

async function probeMedia(filePath: string): Promise<{
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  videoCodec: string;
  sizeBytes: number;
}> {
  const stat = await fsp.stat(filePath);
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
  const info = JSON.parse(stdout);
  const streams: Array<Record<string, unknown>> = Array.isArray(info.streams)
    ? info.streams
    : [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  const audioStream = streams.find((s) => s.codec_type === "audio");
  const formatDuration = Number(info.format?.duration);
  const streamDuration = Number(videoStream?.duration);
  const duration = Number.isFinite(formatDuration) && formatDuration > 0
    ? formatDuration
    : Number.isFinite(streamDuration) && streamDuration > 0
      ? streamDuration
      : 0;

  return {
    duration,
    width: Number(videoStream?.width) || 0,
    height: Number(videoStream?.height) || 0,
    hasAudio: Boolean(audioStream),
    videoCodec: typeof videoStream?.codec_name === "string" ? videoStream.codec_name : "",
    sizeBytes: stat.size,
  };
}

async function findVideoFile(videoId: string): Promise<string | null> {
  if (!isValidId(videoId)) return null;
  for (const ext of [".mp4", ".webm", ".mov", ".m4v"]) {
    const candidate = safeResolveIn(VIDEOS_DIR, `${videoId}${ext}`);
    try {
      await fsp.access(candidate, fs.constants.R_OK);
      return candidate;
    } catch {
      // try next extension
    }
  }
  return null;
}

async function createAnalysisProxyIfNeeded(
  videoPath: string,
  jobDir: string
): Promise<{ path: string; mimeType: string }> {
  const stat = await fsp.stat(videoPath);
  const ext = path.extname(videoPath).toLowerCase();
  if (stat.size <= MAX_INLINE_ANALYSIS_BYTES && ext === ".mp4") {
    return { path: videoPath, mimeType: "video/mp4" };
  }
  const proxyPath = safeResolveIn(jobDir, "proxy.mp4");
  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    videoPath,
    "-t",
    "180",
    "-vf",
    "scale='min(480,iw)':-2,fps=2",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "32",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "48k",
    "-ac",
    "1",
    "-movflags",
    "+faststart",
    proxyPath,
  ]);
  return { path: proxyPath, mimeType: "video/mp4" };
}

async function convertTextForSpeech(
  text: string,
  mode: "to-tamil" | "to-tanglish" | "polish-spoken" | "phonetic-tamil"
): Promise<string> {
  const instructions: Record<string, string> = {
    "to-tamil":
      "Convert the given Tanglish or English text into natural, energetic spoken colloquial Tamil (பேச்சுத் தமிழ்) in Tamil script suitable for a vertical video reel voiceover. Keep English tech/brand words written phonetically in Tamil script so a Tamil voiceover reads them naturally (e.g., 'Day 1' -> 'டே ஒன்', 'post panni' -> 'போஸ்ட் பண்ணி', 'shoutout' -> 'ஷவுட்அவுட்', 'comment' -> 'கமெண்ட்', 'winner' -> 'வின்னர்', 'Rs.1' / '₹1' -> 'ஒரு ரூபாய்', 'Rs.0' / '₹0' -> 'ஜீரோ ரூபாய்', '12 hours' -> 'பன்னிரண்டு மணி நேரம்'). Return ONLY the spoken Tamil text with no quotes or extra explanation.",
    "to-tanglish":
      "Convert the given Tamil or English text into natural, crisp spoken Tanglish (Tamil written in English letters) suitable for a friendly social media reel caption and narration (e.g., 'Friends, naan Day 1 video post panni 12 mani nerathukku mela aaguthu!'). Return ONLY the Tanglish text with no quotes or extra explanation.",
    "polish-spoken":
      "Rewrite the given Tamil or Tanglish line so it sounds lively, natural, and conversational when spoken aloud in a Tamil YouTube Shorts / Instagram Reel voiceover. Preserve the exact same script (Tamil script stays Tamil script; Tanglish stays Tanglish). Spell out currency symbols or awkward abbreviations for smooth speech. Return ONLY the polished line with no quotes or explanation.",
    "phonetic-tamil":
      "Transliterate this Tanglish (Tamil written in English letters) line into exact phonetic Tamil script (பேச்சுத் தமிழ்) so a Tamil Text-to-Speech engine pronounces EVERY word with an authentic native Tamil accent — NOT an English accent. Keep English loanwords transliterated in Tamil letters as Tamil creators say them (e.g., 'Day 1' -> 'டே ஒன்', 'video' -> 'வீடியோ', 'post panni' -> 'போஸ்ட் பண்ணி', 'Rs.1' -> 'ஒரு ரூபாய்', '₹0' -> 'ஜீரோ ரூபாய்', '12 hours' -> 'பன்னிரண்டு மணி நேரம்', 'help' -> 'ஹெல்ப்', 'leaderboard' -> 'லீடர்போர்டு', 'shoutout' -> 'ஷவுட்அவுட்', 'comment' -> 'கமெண்ட்', 'winner' -> 'வின்னர்'). Return ONLY the Tamil script text with no quotes, markdown, or extra notes.",
  };

  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction: instructions[mode],
    input: text.trim().slice(0, 3000),
    generation_config: { thinking_level: "minimal" },
    store: false,
  });

  const out = interaction.output_text?.trim();
  return out || text.trim();
}

async function synthesizeSpeechWav(
  text: string,
  voice: string,
  style: string,
  preferTamilLang: boolean
): Promise<{ wavBuffer: Buffer; base64: string; modelUsed: string }> {
  const cleanText = text.trim();
  const buildRequest = (modelName: string, includeLanguage: boolean) => ({
    model: modelName,
    input: [
      {
        type: "text" as const,
        text: cleanText,
        annotations: [
          {
            type: "speech_metadata" as const,
            style,
          },
        ],
      },
    ],
    response_format: { type: "audio" as const },
    generation_config: {
      speech_config: [
        includeLanguage
          ? { language: "ta-IN", voice }
          : { voice },
      ],
    },
    store: false,
  });

  const isDailyQuotaError = (err: unknown): boolean => {
    const msg = getErrorText(err).toLowerCase();
    return msg.includes("per day") || msg.includes("daily") || msg.includes("retry in");
  };

  const isRateLimitError = (err: unknown): boolean => {
    const msg = getErrorText(err).toLowerCase();
    return (
      msg.includes("429") ||
      msg.includes("resource_exhausted") ||
      msg.includes("rate limit") ||
      msg.includes("too_many_requests")
    );
  };

  const callModelWithSmartRetry = async (modelName: string, includeLanguage: boolean) => {
    const delays = [1500];
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await audioAi.interactions.create(buildRequest(modelName, includeLanguage));
      } catch (err) {
        // Never waste time retrying a daily quota limit
        if (isDailyQuotaError(err)) {
          throw err;
        }
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const isTransient =
          isRateLimitError(err) ||
          msg.includes("503") ||
          msg.includes("unavailable") ||
          msg.includes("overloaded");
        if (!isTransient || attempt === delays.length) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
    throw new Error("TTS request failed after retries.");
  };

  const invokeModel = async (modelName: string) => {
    if (preferTamilLang) {
      try {
        return await callModelWithSmartRetry(modelName, true);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        if (msg.includes("language") || msg.includes("invalid_argument") || msg.includes("ta-in")) {
          return await callModelWithSmartRetry(modelName, false);
        }
        throw err;
      }
    }
    return await callModelWithSmartRetry(modelName, false);
  };

  // Try cost-efficient default first; automatically fail over to flagship gemini-3.8-flash-tts
  // if the lite model hits its separate Free Tier daily rate limit.
  const ttsModels = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];
  let lastErr: unknown = null;

  for (const modelName of ttsModels) {
    try {
      const interaction = await invokeModel(modelName);
      const audio = interaction.output_audio;
      if (!audio?.data) {
        throw new Error("The speech model did not return audio data. Please try again.");
      }
      const wavBuffer = Buffer.from(audio.data, "base64");
      return { wavBuffer, base64: audio.data, modelUsed: modelName };
    } catch (err) {
      lastErr = err;
      if (isRateLimitError(err) && modelName !== ttsModels[ttsModels.length - 1]) {
        console.warn(`${modelName} rate-limited; falling back to next Gemini TTS model.`);
        continue;
      }
      throw err;
    }
  }

  throw lastErr ?? new Error("Voiceover generation failed.");
}

function buildAtempoChain(tempo: number): string {
  const clamped = Math.max(0.5, Math.min(2.0, tempo));
  return `atempo=${clamped.toFixed(3)}`;
}

async function startServer() {
  await ensureDirs();
  cleanupOldFiles().catch(() => {});
  setInterval(() => cleanupOldFiles().catch(() => {}), 30 * 60 * 1000).unref();

  const app = express();
  app.use(express.json({ limit: "35mb" }));

  // Stateless CORS strictly for /api/* so a downloaded standalone HTML file
  // opened from disk (file://) can access all studio API routes without cookies.
  app.use("/api", (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range");
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Content-Length, Content-Range, Content-Disposition, Content-Type"
    );
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    return next();
  });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, VIDEOS_DIR),
      filename: (_req, file, cb) => {
        const id = crypto.randomUUID();
        const ext = getExtFromMime(file.mimetype, file.originalname);
        cb(null, `${id}${ext}`);
      },
    }),
    limits: { fileSize: MAX_VIDEO_BYTES },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_VIDEO_MIMES.has(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error("Unsupported video format. Please upload MP4, WebM, or MOV."));
      }
    },
  });

  // Upload video or load built-in reference sample video
  app.post("/api/upload-video", (req, res, next) => {
    const contentType = req.headers["content-type"] || "";
    if (contentType.includes("application/json")) {
      return next();
    }
    upload.single("video")(req, res, (err) => {
      if (err) {
        const message =
          err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
            ? "Video file exceeds the 60 MB limit."
            : err instanceof Error
              ? err.message
              : "Failed to upload video.";
        return res.status(400).json({ error: message });
      }
      return next();
    });
  }, async (req, res) => {
    try {
      // Load sample reference reel
      if (req.body?.useSample) {
        try {
          await fsp.access(SAMPLE_VIDEO_PATH, fs.constants.R_OK);
        } catch {
          return res.status(404).json({ error: "Sample reference video was not found." });
        }
        const videoId = crypto.randomUUID();
        const targetPath = safeResolveIn(VIDEOS_DIR, `${videoId}.mp4`);
        await fsp.copyFile(SAMPLE_VIDEO_PATH, targetPath);
        const meta = await probeMedia(targetPath);
        return res.json({
          videoId,
          fileName: "sample-laptop-challenge-reel.mp4",
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          hasAudio: meta.hasAudio,
          sizeBytes: meta.sizeBytes,
          videoUrl: `/api/video/${videoId}`,
          isSample: true,
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "No video file received." });
      }

      const fileNameBase = path.basename(req.file.filename, path.extname(req.file.filename));
      const meta = await probeMedia(req.file.path);
      return res.json({
        videoId: fileNameBase,
        fileName: req.file.originalname || "uploaded-video.mp4",
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        hasAudio: meta.hasAudio,
        sizeBytes: meta.sizeBytes,
        videoUrl: `/api/video/${fileNameBase}`,
        isSample: false,
      });
    } catch (err) {
      console.error("Upload error:", err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to process uploaded video.",
      });
    }
  });

  // Stream uploaded source video with Range support
  app.get("/api/video/:videoId", async (req, res) => {
    const { videoId } = req.params;
    const videoPath = await findVideoFile(videoId);
    if (!videoPath) {
      return res.status(404).json({ error: "Video not found." });
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    return res.sendFile(videoPath);
  });

  // Lightweight JSON health endpoint
  app.get("/api/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    return res.json({ ok: true });
  });

  // Analyze video captions & generate Tamil + Tanglish scripts
  app.post("/api/analyze-video", async (req, res) => {
    const jobDir = safeResolveIn(JOBS_DIR, crypto.randomUUID());
    try {
      const { videoId } = req.body ?? {};
      if (!isValidId(videoId)) {
        return res.status(400).json({ error: "Invalid video ID." });
      }
      const videoPath = await findVideoFile(videoId);
      if (!videoPath) {
        return res.status(404).json({ error: "Video not found. Please upload it again." });
      }

      const meta = await probeMedia(videoPath);
      await fsp.mkdir(jobDir, { recursive: true });
      const proxy = await createAnalysisProxyIfNeeded(videoPath, jobDir);
      const videoBytes = await fsp.readFile(proxy.path);
      const base64Video = videoBytes.toString("base64");

      const prompt = `You are an expert Tamil social media reel scriptwriter and subtitle reader.
Analyze this video carefully (total duration: ${meta.duration.toFixed(2)} seconds).
Look at EVERY frame and read ALL on-screen captions/subtitles shown in the video (especially the caption box or subtitle area) in exact chronological order. Also note the pacing and tone of any existing speech.

For each distinct caption segment:
1. Give accurate "startTime" and "endTime" in seconds (between 0 and ${Math.max(1, meta.duration).toFixed(2)}, non-overlapping, covering the full sequence).
2. "originalCaption": the exact text shown on screen in the video (or transcribed speech if there are no captions).
3. "tamilText": natural, energetic spoken colloquial Tamil (பேச்சுத் தமிழ்) in Tamil script that reads the caption smoothly like a Tamil YouTube Shorts / Instagram Reel creator voiceover. Convert currency symbols, numbers, and abbreviations into natural spoken words so a Tamil TTS voice reads them perfectly (e.g., "Rs.1" / "₹1" -> "ஒரு ரூபாய்", "Rs.0" / "₹0" -> "ஜீரோ ரூபாய்", "12 hours" -> "பன்னிரண்டு மணி நேரம்", "Day 1" -> "டே ஒன்", "Top 1" -> "டாப் ஒன்").
4. "tanglishText": natural conversational Tanglish (Tamil written in English letters) matching the same meaning and energy (e.g., "Friends, naan Day 1 video post panni 12 mani nerathukku mela aaguthu!").

Keep each segment concise enough to be spoken comfortably within its [startTime, endTime] window!`;

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: [
          {
            type: "video",
            mime_type: proxy.mimeType,
            data: base64Video,
          },
          {
            type: "text",
            text: prompt,
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              summary: {
                type: "string",
                description: "Short one-sentence description of the video content.",
              },
              detectedLanguage: {
                type: "string",
                description: "Detected language of the captions (e.g., Tanglish, Tamil, English).",
              },
              segments: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    startTime: { type: "number" },
                    endTime: { type: "number" },
                    originalCaption: { type: "string" },
                    tamilText: { type: "string" },
                    tanglishText: { type: "string" },
                  },
                  required: [
                    "startTime",
                    "endTime",
                    "originalCaption",
                    "tamilText",
                    "tanglishText",
                  ],
                },
              },
            },
            required: ["summary", "detectedLanguage", "segments"],
          },
        },
        generation_config: { thinking_level: "low" },
        store: false,
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        return res.status(502).json({
          error: "Could not read captions from the video. Please try another clip.",
        });
      }

      const parsed = JSON.parse(rawJson);
      const maxDur = meta.duration > 0 ? meta.duration : 600;
      const sanitizedSegments = Array.isArray(parsed.segments)
        ? parsed.segments
            .map((seg: Record<string, unknown>) => {
              const start = Math.max(0, Math.min(maxDur, Number(seg.startTime) || 0));
              const end = Math.max(start + 0.5, Math.min(maxDur, Number(seg.endTime) || start + 3));
              return {
                startTime: Number(start.toFixed(2)),
                endTime: Number(end.toFixed(2)),
                originalCaption: String(seg.originalCaption ?? "").trim(),
                tamilText: String(seg.tamilText ?? "").trim(),
                tanglishText: String(seg.tanglishText ?? "").trim(),
              };
            })
            .filter((s: { originalCaption: string; tamilText: string; tanglishText: string }) =>
              Boolean(s.tamilText || s.tanglishText || s.originalCaption)
            )
        : [];

      return res.json({
        summary: String(parsed.summary ?? ""),
        detectedLanguage: String(parsed.detectedLanguage ?? "Unknown"),
        segments: sanitizedSegments,
      });
    } catch (err) {
      console.error("Analyze video error:", err);
      const apiErr = extractApiError(err);
      return res.status(apiErr.status).json({ error: apiErr.message });
    } finally {
      await fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // Convert between Tamil and Tanglish scripts or polish for voiceover
  app.post("/api/convert-script", async (req, res) => {
    try {
      const { text, direction } = req.body ?? {};
      if (typeof text !== "string" || !text.trim()) {
        return res.status(400).json({ error: "Please enter text to convert." });
      }
      if (
        direction !== "to-tamil" &&
        direction !== "to-tanglish" &&
        direction !== "polish-spoken" &&
        direction !== "phonetic-tamil"
      ) {
        return res.status(400).json({ error: "Invalid conversion mode." });
      }
      const result = await convertTextForSpeech(text, direction);
      return res.json({ result });
    } catch (err) {
      console.error("Convert script error:", err);
      const apiErr = extractApiError(err);
      return res.status(apiErr.status).json({ error: apiErr.message });
    }
  });

  // Single Text-to-Speech generation (returns WAV or MP3 base64)
  app.post("/api/tts", async (req, res) => {
    const tempDir = safeResolveIn(JOBS_DIR, crypto.randomUUID());
    try {
      const {
        text,
        voice,
        style,
        nativeTamilAccent = true,
        format = "wav",
      } = req.body ?? {};

      if (typeof text !== "string" || !text.trim()) {
        return res.status(400).json({ error: "Please enter text to generate speech." });
      }

      const safeVoice = sanitizeVoice(voice);
      const safeStyle = sanitizeStyle(style);
      let spokenText = text.trim().slice(0, 3500);

      // If text is Tanglish/Latin and user wants authentic Tamil creator accent,
      // convert phonetically into Tamil script internally for TTS pronunciation!
      const isTamil = containsTamilScript(spokenText);
      let phoneticUsed = false;
      if (!isTamil && nativeTamilAccent) {
        spokenText = await convertTextForSpeech(spokenText, "phonetic-tamil");
        phoneticUsed = true;
      }

      const { wavBuffer, base64 } = await synthesizeSpeechWav(
        spokenText,
        safeVoice,
        safeStyle,
        isTamil || phoneticUsed
      );

      await fsp.mkdir(tempDir, { recursive: true });
      const wavPath = safeResolveIn(tempDir, "speech.wav");
      await fsp.writeFile(wavPath, wavBuffer);
      const mediaInfo = await probeMedia(wavPath);

      if (format === "mp3") {
        const mp3Path = safeResolveIn(tempDir, "speech.mp3");
        await execFileAsync("ffmpeg", [
          "-y",
          "-i",
          wavPath,
          "-c:a",
          "libmp3lame",
          "-b:a",
          "192k",
          mp3Path,
        ]);
        const mp3Buf = await fsp.readFile(mp3Path);
        return res.json({
          audioBase64: mp3Buf.toString("base64"),
          mimeType: "audio/mpeg",
          duration: mediaInfo.duration,
          spokenText,
          phoneticUsed,
        });
      }

      return res.json({
        audioBase64: base64,
        mimeType: "audio/wav",
        duration: mediaInfo.duration,
        spokenText,
        phoneticUsed,
      });
    } catch (err) {
      console.error("TTS error:", err);
      const apiErr = extractApiError(err);
      return res.status(apiErr.status).json({ error: apiErr.message });
    } finally {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // Start async background job to generate dubbed MP4 video (never times out on proxies!)
  app.post("/api/generate-dubbed-video", async (req, res) => {
    try {
      const {
        videoId,
        segments,
        scriptMode = "tamil",
        voice,
        style,
        audioMix = "replace",
        bgVolume = 0.16,
        nativeTamilAccent = true,
        quality = "720p",
      } = req.body ?? {};

      if (!isValidId(videoId)) {
        return res.status(400).json({ error: "Invalid video ID." });
      }
      const videoPath = await findVideoFile(videoId);
      if (!videoPath) {
        return res.status(404).json({ error: "Source video not found. Please upload it again." });
      }
      if (!Array.isArray(segments) || segments.length === 0) {
        return res.status(400).json({ error: "Add at least one caption segment before generating." });
      }
      if (segments.length > 40) {
        return res.status(400).json({ error: "Maximum 40 segments supported per video." });
      }

      const safeVoice = sanitizeVoice(voice);
      const safeStyle = sanitizeStyle(style);
      const safeQuality = sanitizeQuality(quality);
      const safeAudioMix: "replace" | "duck" = audioMix === "duck" ? "duck" : "replace";
      const safeBgVol = Math.max(0, Math.min(0.6, Number(bgVolume) || 0.16));

      const sortedSegments = [...segments]
        .map((s, idx) => ({
          id: String(s.id ?? idx),
          startTime: Math.max(0, Number(s.startTime) || 0),
          endTime: Math.max(0.5, Number(s.endTime) || (Number(s.startTime) || 0) + 3),
          tamilText: typeof s.tamilText === "string" ? s.tamilText.trim() : "",
          tanglishText: typeof s.tanglishText === "string" ? s.tanglishText.trim() : "",
          audioBase64: typeof s.audioBase64 === "string" ? s.audioBase64 : "",
        }))
        .sort((a, b) => a.startTime - b.startTime);

      const activeCount = sortedSegments.filter((s) =>
        Boolean(scriptMode === "tanglish" ? s.tanglishText || s.tamilText : s.tamilText || s.tanglishText)
      ).length;
      if (activeCount === 0) {
        return res.status(400).json({ error: "No text found in segments to synthesize." });
      }

      cleanupOldJobs();
      const jobId = crypto.randomUUID();
      createJob(jobId, activeCount, "Preparing voiceover job...");
      res.status(202).json({ jobId, status: "queued" });

      // Run asynchronously in the background
      void (async () => {
        const jobDir = safeResolveIn(JOBS_DIR, jobId);
        try {
          const videoMeta = await probeMedia(videoPath);
          await fsp.mkdir(jobDir, { recursive: true });

          const preparedClips: Array<{
            id: string;
            filePath: string;
            startTime: number;
            actualStart: number;
            actualDuration: number;
            tempoApplied: number;
          }> = [];

          let prevEnd = 0;

          const activeSegments = sortedSegments
            .map((seg) => ({
              ...seg,
              displayText:
                scriptMode === "tanglish"
                  ? seg.tanglishText || seg.tamilText
                  : seg.tamilText || seg.tanglishText,
            }))
            .filter((seg) => Boolean(seg.displayText));

          const allHaveCache = activeSegments.every((s) => Boolean(s.audioBase64));

          if (allHaveCache) {
            // Reuse all previewed segment clips — 0 TTS API calls needed!
            let completed = 0;
            for (let i = 0; i < activeSegments.length; i++) {
              const seg = activeSegments[i];
              const rawWavPath = safeResolveIn(jobDir, `raw_${i}.wav`);
              await fsp.writeFile(rawWavPath, Buffer.from(seg.audioBase64, "base64"));

              const rawInfo = await probeMedia(rawWavPath);
              const nextSeg = activeSegments[i + 1];
              const slotEnd = nextSeg
                ? Math.max(seg.endTime, Math.min(nextSeg.startTime, seg.endTime + 0.4))
                : videoMeta.duration > 0
                  ? Math.max(seg.endTime, videoMeta.duration)
                  : seg.endTime;
              const availableSlot = Math.max(0.8, slotEnd - seg.startTime);

              let tempo = 1.0;
              if (rawInfo.duration > availableSlot * 1.04) {
                tempo = Math.min(1.38, rawInfo.duration / availableSlot);
              }

              const processedPath = safeResolveIn(jobDir, `proc_${i}.wav`);
              const filters = ["aresample=24000", "aformat=sample_fmts=fltp:channel_layouts=stereo"];
              if (tempo > 1.02) {
                filters.push(buildAtempoChain(tempo));
              }

              await execFileAsync("ffmpeg", [
                "-y",
                "-i",
                rawWavPath,
                "-af",
                filters.join(","),
                processedPath,
              ]);

              const procInfo = await probeMedia(processedPath);
              const actualStart = Math.max(
                seg.startTime,
                prevEnd > seg.startTime + 0.15 ? prevEnd + 0.08 : seg.startTime
              );
              prevEnd = actualStart + procInfo.duration;

              preparedClips.push({
                id: seg.id,
                filePath: processedPath,
                startTime: seg.startTime,
                actualStart: Number(actualStart.toFixed(2)),
                actualDuration: Number(procInfo.duration.toFixed(2)),
                tempoApplied: Number(tempo.toFixed(2)),
              });

              completed += 1;
              updateJob(jobId, {
                status: "synthesizing",
                stage: `Preparing cached voice ${completed}/${activeCount}...`,
                completedSegments: completed,
                progressPercent: Math.round(12 + (completed / Math.max(1, activeCount)) * 48),
              });
            }
          } else {
            // SINGLE-CALL BATCH TTS: combines all caption lines into ONE TTS API request
            // to conserve Free Tier quota and deliver seamless continuous creator narration!
            updateJob(jobId, {
              status: "synthesizing",
              stage: "Preparing full Tamil script for single-pass narration...",
              completedSegments: 0,
              progressPercent: 20,
            });

            const fullScriptRaw = activeSegments
              .map((s) => {
                const line = s.displayText.trim();
                return /[.!?।]$/.test(line) ? line : `${line}.`;
              })
              .join(" ");

            let fullSpokenText = fullScriptRaw;
            const hasTamil = containsTamilScript(fullSpokenText);
            let converted = false;
            if (!hasTamil && nativeTamilAccent) {
              fullSpokenText = await convertTextForSpeech(fullSpokenText, "phonetic-tamil");
              converted = true;
            }

            updateJob(jobId, {
              status: "synthesizing",
              stage: `Generating full voiceover (${activeCount} lines in 1 call)...`,
              progressPercent: 38,
            });

            const { wavBuffer } = await synthesizeSpeechWav(
              fullSpokenText,
              safeVoice,
              safeStyle,
              hasTamil || converted
            );

            const fullRawPath = safeResolveIn(jobDir, "full_raw.wav");
            await fsp.writeFile(fullRawPath, wavBuffer);
            const rawInfo = await probeMedia(fullRawPath);

            const firstStart = Math.max(0, activeSegments[0].startTime);
            const targetEnd =
              videoMeta.duration > 0
                ? videoMeta.duration
                : activeSegments[activeSegments.length - 1].endTime;
            const availableSpan = Math.max(1.0, targetEnd - firstStart - 0.15);

            // Gently speed up only if narration exceeds video length so the end is never cut off
            let tempo = 1.0;
            if (rawInfo.duration > availableSpan * 1.03) {
              tempo = Math.min(1.32, rawInfo.duration / availableSpan);
            }

            const processedPath = safeResolveIn(jobDir, "full_proc.wav");
            const filters = ["aresample=24000", "aformat=sample_fmts=fltp:channel_layouts=stereo"];
            if (tempo > 1.02) {
              filters.push(buildAtempoChain(tempo));
            }
            await execFileAsync("ffmpeg", [
              "-y",
              "-i",
              fullRawPath,
              "-af",
              filters.join(","),
              processedPath,
            ]);

            const procInfo = await probeMedia(processedPath);
            prevEnd = firstStart + procInfo.duration;

            preparedClips.push({
              id: activeSegments[0].id,
              filePath: processedPath,
              startTime: firstStart,
              actualStart: Number(firstStart.toFixed(2)),
              actualDuration: Number(procInfo.duration.toFixed(2)),
              tempoApplied: Number(tempo.toFixed(2)),
            });

            updateJob(jobId, {
              completedSegments: activeCount,
              progressPercent: 62,
            });
          }

          if (preparedClips.length === 0) {
            updateJob(jobId, {
              status: "error",
              error: "No text found in segments to synthesize.",
            });
            return;
          }

          const finalDuration = Math.max(videoMeta.duration, prevEnd + 0.15);
          const outputVideoPath = safeResolveIn(OUTPUTS_DIR, `${jobId}.mp4`);
          const outputAudioPath = safeResolveIn(OUTPUTS_DIR, `${jobId}.wav`);

          updateJob(jobId, {
            status: "encoding",
            stage: "Mixing 48kHz audio track...",
            progressPercent: 68,
          });

          // Standalone 48kHz stereo voiceover track for fast re-exports
          const audioOnlyArgs = ["-y"];
          for (const clip of preparedClips) {
            audioOnlyArgs.push("-i", clip.filePath);
          }
          const soloParts: string[] = [];
          const soloLabels: string[] = [];
          for (let i = 0; i < preparedClips.length; i++) {
            const delayMs = Math.max(0, Math.round(preparedClips[i].actualStart * 1000));
            soloParts.push(`[${i}:a]adelay=${delayMs}|${delayMs},volume=1.08[s${i}]`);
            soloLabels.push(`[s${i}]`);
          }
          if (soloLabels.length === 1) {
            soloParts.push(
              `${soloLabels[0]}apad=whole_dur=${finalDuration.toFixed(3)},aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo[sout]`
            );
          } else {
            soloParts.push(
              `${soloLabels.join("")}amix=inputs=${soloLabels.length}:duration=longest:normalize=0,apad=whole_dur=${finalDuration.toFixed(3)},aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo[sout]`
            );
          }
          audioOnlyArgs.push(
            "-filter_complex",
            soloParts.join(";"),
            "-map",
            "[sout]",
            "-t",
            finalDuration.toFixed(3),
            outputAudioPath
          );
          await execFileAsync("ffmpeg", audioOnlyArgs);

          updateJob(jobId, {
            status: "encoding",
            stage: `Encoding ${safeQuality === "original" ? "original" : safeQuality} MP4 video...`,
            progressPercent: 80,
          });

          const ffmpegArgs: string[] = ["-y", "-i", videoPath];
          for (const clip of preparedClips) {
            ffmpegArgs.push("-i", clip.filePath);
          }
          const finalFilterParts: string[] = [];
          const finalMixLabels: string[] = [];
          if (safeAudioMix === "duck" && videoMeta.hasAudio) {
            finalFilterParts.push(
              `[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${safeBgVol.toFixed(2)}[bg]`
            );
            finalMixLabels.push("[bg]");
          }
          for (let i = 0; i < preparedClips.length; i++) {
            const delayMs = Math.max(0, Math.round(preparedClips[i].actualStart * 1000));
            const label = `[v${i}]`;
            finalFilterParts.push(
              `[${i + 1}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=1.08${label}`
            );
            finalMixLabels.push(label);
          }
          if (finalMixLabels.length === 1) {
            finalFilterParts.push(
              `${finalMixLabels[0]}apad=whole_dur=${finalDuration.toFixed(3)},loudnorm=I=-15:TP=-1.0:LRA=10[aout]`
            );
          } else {
            finalFilterParts.push(
              `${finalMixLabels.join("")}amix=inputs=${finalMixLabels.length}:duration=longest:normalize=0,apad=whole_dur=${finalDuration.toFixed(3)},loudnorm=I=-15:TP=-1.0:LRA=10[aout]`
            );
          }

          const videoEncodeArgs = buildVideoEncodeArgs(videoPath, videoMeta, safeQuality, finalDuration);
          await execFileAsync("ffmpeg", [
            ...ffmpegArgs,
            "-filter_complex",
            finalFilterParts.join(";"),
            "-map",
            "0:v:0",
            "-map",
            "[aout]",
            ...videoEncodeArgs,
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-t",
            finalDuration.toFixed(3),
            "-movflags",
            "+faststart",
            outputVideoPath,
          ]);

          const outMeta = await probeMedia(outputVideoPath);
          updateJob(jobId, {
            status: "ready",
            progressPercent: 100,
            stage: "Ready to download",
            completedSegments: activeCount,
            result: {
              jobId,
              videoUrl: `/api/download/${jobId}`,
              audioUrl: `/api/audio/${jobId}`,
              duration: Number(finalDuration.toFixed(2)),
              fileSizeBytes: outMeta.sizeBytes,
              width: outMeta.width,
              height: outMeta.height,
              quality: safeQuality,
              audioMix: safeAudioMix,
              bgVolume: safeBgVol,
              segmentsTiming: preparedClips.map((c) => ({
                id: c.id,
                startTime: c.startTime,
                actualStart: c.actualStart,
                actualDuration: c.actualDuration,
                tempoApplied: c.tempoApplied,
              })),
            },
          });
        } catch (err) {
          console.error("Dubbed video job error:", err);
          const apiErr = extractApiError(err);
          updateJob(jobId, {
            status: "error",
            error: apiErr.message,
          });
        } finally {
          await fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {});
        }
      })();
    } catch (err) {
      console.error("Start dubbing job error:", err);
      const apiErr = extractApiError(err);
      return res.status(apiErr.status).json({ error: apiErr.message });
    }
  });

  // Fast async re-export using already-synthesized voiceover track (no TTS re-calls!)
  app.post("/api/reexport-video", async (req, res) => {
    try {
      const {
        videoId,
        sourceJobId,
        quality = "720p",
        audioMix = "replace",
        bgVolume = 0.16,
      } = req.body ?? {};

      if (!isValidId(videoId) || !isValidId(sourceJobId)) {
        return res.status(400).json({ error: "Invalid video or audio job ID." });
      }
      const videoPath = await findVideoFile(videoId);
      if (!videoPath) {
        return res.status(404).json({ error: "Source video not found." });
      }
      const voiceoverWavPath = safeResolveIn(OUTPUTS_DIR, `${sourceJobId}.wav`);
      try {
        await fsp.access(voiceoverWavPath, fs.constants.R_OK);
      } catch {
        return res.status(404).json({ error: "Voiceover audio track expired. Please regenerate." });
      }

      const safeQuality = sanitizeQuality(quality);
      const safeAudioMix: "replace" | "duck" = audioMix === "duck" ? "duck" : "replace";
      const safeBgVol = Math.max(0, Math.min(0.6, Number(bgVolume) || 0.16));

      cleanupOldJobs();
      const newJobId = crypto.randomUUID();
      createJob(newJobId, 1, `Encoding ${safeQuality === "original" ? "original" : safeQuality} MP4...`);
      res.status(202).json({ jobId: newJobId, status: "queued" });

      void (async () => {
        try {
          updateJob(newJobId, {
            status: "encoding",
            progressPercent: 40,
            stage: `Encoding ${safeQuality === "original" ? "original" : safeQuality} MP4...`,
          });

          const videoMeta = await probeMedia(videoPath);
          const wavMeta = await probeMedia(voiceoverWavPath);
          const finalDuration = Math.max(videoMeta.duration, wavMeta.duration);

          const outputVideoPath = safeResolveIn(OUTPUTS_DIR, `${newJobId}.mp4`);
          const outputAudioPath = safeResolveIn(OUTPUTS_DIR, `${newJobId}.wav`);
          await fsp.copyFile(voiceoverWavPath, outputAudioPath);

          const videoEncodeArgs = buildVideoEncodeArgs(videoPath, videoMeta, safeQuality, finalDuration);
          const audioFilter =
            safeAudioMix === "duck" && videoMeta.hasAudio
              ? `[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${safeBgVol.toFixed(2)}[bg];[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=1.08[vo];[bg][vo]amix=inputs=2:duration=longest:normalize=0,apad=whole_dur=${finalDuration.toFixed(3)},loudnorm=I=-15:TP=-1.0:LRA=10[aout]`
              : `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${finalDuration.toFixed(3)},loudnorm=I=-15:TP=-1.0:LRA=10[aout]`;

          await execFileAsync("ffmpeg", [
            "-y",
            "-i",
            videoPath,
            "-i",
            voiceoverWavPath,
            "-filter_complex",
            audioFilter,
            "-map",
            "0:v:0",
            "-map",
            "[aout]",
            ...videoEncodeArgs,
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-t",
            finalDuration.toFixed(3),
            "-movflags",
            "+faststart",
            outputVideoPath,
          ]);

          const outMeta = await probeMedia(outputVideoPath);
          updateJob(newJobId, {
            status: "ready",
            progressPercent: 100,
            stage: "Ready to download",
            completedSegments: 1,
            result: {
              jobId: newJobId,
              videoUrl: `/api/download/${newJobId}`,
              audioUrl: `/api/audio/${newJobId}`,
              duration: Number(finalDuration.toFixed(2)),
              fileSizeBytes: outMeta.sizeBytes,
              width: outMeta.width,
              height: outMeta.height,
              quality: safeQuality,
              audioMix: safeAudioMix,
              bgVolume: safeBgVol,
            },
          });
        } catch (err) {
          console.error("Re-export job error:", err);
          const apiErr = extractApiError(err);
          updateJob(newJobId, {
            status: "error",
            error: apiErr.message,
          });
        }
      })();
    } catch (err) {
      console.error("Start re-export error:", err);
      const apiErr = extractApiError(err);
      return res.status(apiErr.status).json({ error: apiErr.message });
    }
  });

  // Poll live job status (always returns JSON, never HTML)
  app.get("/api/jobs/:jobId", (req, res) => {
    const { jobId } = req.params;
    if (!isValidId(jobId)) {
      return res.status(400).json({ error: "Invalid job ID." });
    }
    const job = jobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: "Job not found or expired." });
    }
    res.setHeader("Cache-Control", "no-store");
    return res.json(job);
  });

  // Serve generated dubbed MP4 with strict binary headers
  app.get("/api/download/:jobId", async (req, res) => {
    const { jobId } = req.params;
    if (!isValidId(jobId)) {
      return res.status(400).json({ error: "Invalid file ID." });
    }
    const outputPath = safeResolveIn(OUTPUTS_DIR, `${jobId}.mp4`);
    try {
      await fsp.access(outputPath, fs.constants.R_OK);
    } catch {
      return res.status(404).json({ error: "Generated video not found or expired." });
    }
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (req.query.attachment === "1") {
      const qLabel =
        typeof req.query.q === "string" && ALLOWED_QUALITIES.has(req.query.q)
          ? req.query.q
          : "hd";
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="kuralstudio-voiceover-${qLabel}-${jobId.slice(0, 8)}.mp4"`
      );
    }
    return res.sendFile(outputPath);
  });

  // Serve generated standalone WAV track with strict binary headers
  app.get("/api/audio/:jobId", async (req, res) => {
    const { jobId } = req.params;
    if (!isValidId(jobId)) {
      return res.status(400).json({ error: "Invalid file ID." });
    }
    const outputPath = safeResolveIn(OUTPUTS_DIR, `${jobId}.wav`);
    try {
      await fsp.access(outputPath, fs.constants.R_OK);
    } catch {
      return res.status(404).json({ error: "Generated audio not found or expired." });
    }
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (req.query.attachment === "1") {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="kuralstudio-voiceover-${jobId.slice(0, 8)}.wav"`
      );
    }
    return res.sendFile(outputPath);
  });

  // Build & cache one self-contained HTML bundle of the exact KuralStudio web app
  let cachedStandaloneHtmlTemplate: string | null = null;
  let buildingStandaloneHtmlPromise: Promise<string> | null = null;

  function resolvePublicServerOrigins(req: express.Request): {
    primary: string;
    fallback: string;
  } {
    let requestOrigin = "";
    const xfProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    const proto = xfProto === "https" || xfProto === "http" ? xfProto : req.protocol || "http";
    const xfHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
    const host = xfHost || req.get("host") || `localhost:${PORT}`;
    try {
      const parsed = new URL(`${proto}://${host}`);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        requestOrigin = parsed.origin;
      }
    } catch {
      // ignore invalid header URL
    }

    let envOrigin = "";
    const envAppUrl = (process.env.APP_URL || "").trim();
    if (envAppUrl && envAppUrl !== "MY_APP_URL") {
      try {
        const parsed = new URL(envAppUrl);
        if (parsed.protocol === "https:" || parsed.protocol === "http:") {
          envOrigin = parsed.origin;
        }
      } catch {
        // ignore invalid APP_URL
      }
    }

    const isLocalOrigin = (origin: string) =>
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

    const primary =
      requestOrigin && !isLocalOrigin(requestOrigin)
        ? requestOrigin
        : envOrigin || requestOrigin || `http://localhost:${PORT}`;

    let fallback = "";
    try {
      const parsedPrimary = new URL(primary);
      if (parsedPrimary.hostname.startsWith("ais-dev-")) {
        parsedPrimary.hostname = parsedPrimary.hostname.replace(/^ais-dev-/, "ais-pre-");
        fallback = parsedPrimary.origin;
      } else if (envOrigin && envOrigin !== primary && !isLocalOrigin(envOrigin)) {
        fallback = envOrigin;
      }
    } catch {
      // ignore
    }

    return { primary, fallback };
  }

  async function inlineBundleFromDir(bundleDir: string): Promise<string> {
    const indexPath = path.resolve(bundleDir, "index.html");
    let html = await fsp.readFile(indexPath, "utf8");

    // Inline local stylesheet links (<link rel="stylesheet" ... href="/assets/...">)
    const linkMatches = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)];
    for (const m of linkMatches) {
      const tag = m[0];
      const hrefMatch = tag.match(/href=["']([^"']+)["']/i);
      const href = hrefMatch?.[1] || "";
      if (!href || /^https?:\/\//i.test(href) || href.startsWith("//")) continue;
      const relPath = href.replace(/^\//, "");
      const cssFile = safeResolveIn(bundleDir, relPath);
      const cssText = await fsp.readFile(cssFile, "utf8").catch(() => null);
      if (cssText !== null) {
        const safeCss = cssText.replace(/<\/style/gi, "<\\/style");
        html = html.replace(tag, () => `<style>${safeCss}</style>`);
      }
    }

    // Inline local module scripts (<script type="module" ... src="/assets/..."></script>)
    const scriptMatches = [...html.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi)];
    for (const m of scriptMatches) {
      const fullTag = m[0];
      const src = m[1] || "";
      if (!src || /^https?:\/\//i.test(src) || src.startsWith("//")) continue;
      const relPath = src.replace(/^\//, "");
      const jsFile = safeResolveIn(bundleDir, relPath);
      const jsText = await fsp.readFile(jsFile, "utf8").catch(() => null);
      if (jsText !== null) {
        const safeJs = jsText.replace(/<\/script/gi, "<\\/script");
        html = html.replace(fullTag, () => `<script type="module">${safeJs}</script>`);
      }
    }

    // Remove Vite modulepreload hints since JS is now inlined
    html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>\s*/gi, "");
    return html;
  }

  async function buildStandaloneHtmlTemplate(): Promise<string> {
    if (cachedStandaloneHtmlTemplate) return cachedStandaloneHtmlTemplate;
    if (buildingStandaloneHtmlPromise) return buildingStandaloneHtmlPromise;

    buildingStandaloneHtmlPromise = (async () => {
      const distDir = path.resolve(ROOT_DIR, "dist");
      const distIndex = path.resolve(distDir, "index.html");
      const isProdMode = process.env.NODE_ENV === "production";

      // In production, inline straight from the compiled dist/ directory
      if (isProdMode && fs.existsSync(distIndex)) {
        const template = await inlineBundleFromDir(distDir);
        cachedStandaloneHtmlTemplate = template;
        return template;
      }

      // In dev (or if dist/ is missing), run a fresh single-chunk production Vite build into /tmp
      const tempBuildDir = safeResolveIn(TEMP_BASE, `html-export-${crypto.randomUUID()}`);
      try {
        const { build } = await import("vite");
        await build({
          root: ROOT_DIR,
          mode: "production",
          logLevel: "silent",
          define: {
            "process.env.NODE_ENV": JSON.stringify("production"),
          },
          build: {
            outDir: tempBuildDir,
            emptyOutDir: true,
            cssCodeSplit: false,
            assetsInlineLimit: 100 * 1024 * 1024,
            rollupOptions: {
              output: {
                inlineDynamicImports: true,
              },
            },
          },
        });
        const template = await inlineBundleFromDir(tempBuildDir);
        cachedStandaloneHtmlTemplate = template;
        return template;
      } finally {
        await fsp.rm(tempBuildDir, { recursive: true, force: true }).catch(() => {});
      }
    })();

    try {
      return await buildingStandaloneHtmlPromise;
    } finally {
      buildingStandaloneHtmlPromise = null;
    }
  }

  app.get("/api/download-website-html", async (req, res) => {
    try {
      if (req.query.refresh === "1") {
        cachedStandaloneHtmlTemplate = null;
      }
      const template = await buildStandaloneHtmlTemplate();
      const origins = resolvePublicServerOrigins(req);
      const escapeForScript = (val: string) =>
        JSON.stringify(val).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
      const injectScript = origins.fallback
        ? `<script>window.__KURAL_API_BASE__ = ${escapeForScript(origins.primary)}; window.__KURAL_FALLBACK_API_BASE__ = ${escapeForScript(origins.fallback)};</script>`
        : `<script>window.__KURAL_API_BASE__ = ${escapeForScript(origins.primary)};</script>`;
      const finalHtml = template.replace(
        /<head([^>]*)>/i,
        (match) => `${match}\n    ${injectScript}`
      );

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="kuralstudio-website.html"');
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-store");
      return res.send(finalHtml);
    } catch (err) {
      console.error("Download standalone HTML error:", err);
      const apiErr = extractApiError(err);
      return res.status(apiErr.status).json({ error: apiErr.message });
    }
  });

  // Global API 404 & JSON-only error middleware (never return Express HTML errors)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith("/api")) {
        console.error("API error:", err);
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Unexpected server error.";
        return res.status(500).json({ error: message });
      }
      return next(err);
    }
  );

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`KuralStudio server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start KuralStudio server:", err);
  process.exit(1);
});
