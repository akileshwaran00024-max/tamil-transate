import type { UiLanguage } from "../types/studio";
import { triggerBlobDownload } from "./format";

const IDB_NAME = "kuralstudio-video-backups";
const IDB_STORE = "videos";
const MAX_BACKUPS = 3;

declare global {
  interface Window {
    __KURAL_API_BASE__?: string;
    __KURAL_FALLBACK_API_BASE__?: string;
  }
}

let activeApiBase: string | null = null;

function normalizeOrigin(raw?: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin;
    }
  } catch {
    // ignore invalid injected URL
  }
  return "";
}

/**
 * Returns ordered server API origin candidates.
 * - On the hosted app itself (http/https), always uses relative same-origin paths ("").
 * - Inside a downloaded standalone HTML file (file://), prefers the public shared
 *   (ais-pre-*) origin first to avoid 200 text/html login-redirect responses from ais-dev-*.
 */
export function getApiBaseCandidates(): string[] {
  if (typeof window === "undefined") return [""];
  const primary = normalizeOrigin(window.__KURAL_API_BASE__);
  const fallback = normalizeOrigin(window.__KURAL_FALLBACK_API_BASE__);

  const isHttpPage =
    window.location.protocol === "https:" || window.location.protocol === "http:";
  if (isHttpPage) {
    const currentOrigin = window.location.origin;
    // Live hosted site or same-origin deployment: never cross-origin redirect
    if (
      (!primary && !fallback) ||
      currentOrigin === primary ||
      currentOrigin === fallback ||
      window.location.hostname.endsWith(".run.app") ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1"
    ) {
      return [""];
    }
  }

  const list: string[] = [];
  const pushUnique = (val: string) => {
    if (val && !list.includes(val)) list.push(val);
  };

  if (activeApiBase) pushUnique(activeApiBase);

  // On file://, prefer non-dev shared URL first to prevent 200 HTML auth walls
  if (primary && !/^https?:\/\/ais-dev-/i.test(primary)) pushUnique(primary);
  if (fallback && !/^https?:\/\/ais-dev-/i.test(fallback)) pushUnique(fallback);
  if (primary) pushUnique(primary);
  if (fallback) pushUnique(fallback);

  return list.length > 0 ? list : [""];
}

export function getApiBaseUrl(): string {
  return getApiBaseCandidates()[0] || "";
}

/**
 * Resolves relative /api/... paths against the active live server when running inside
 * the exported standalone HTML file; leaves URLs untouched on the hosted app.
 */
export function resolveApiUrl(url: string): string {
  if (!url || !url.startsWith("/")) return url;
  const base = getApiBaseUrl();
  if (!base) return url;
  return `${base}${url}`;
}

interface BackupRecord {
  jobId: string;
  blob: Blob;
  savedAt: number;
  quality: string;
}

function isHtmlPayload(contentType: string, text: string): boolean {
  return (
    contentType.includes("text/html") ||
    /^\s*<!doctype|^\s*<html/i.test(text)
  );
}

/**
 * Safely calls fetch() and ensures the response is genuine JSON,
 * automatically retrying fallback server origins if a proxy returns a 200 HTML page.
 */
export async function apiFetchJson<T = Record<string, unknown>>(
  url: string,
  init: RequestInit | undefined,
  uiLang: UiLanguage = "ta"
): Promise<T> {
  const isTa = uiLang === "ta";
  const isRelative = url.startsWith("/");
  const candidates = isRelative ? getApiBaseCandidates() : [""];
  let lastHtmlStatus: number | null = null;
  let lastNetworkError = false;

  for (let i = 0; i < candidates.length; i++) {
    const base = candidates[i];
    const targetUrl = isRelative && base ? `${base}${url}` : url;
    let resp: Response;
    try {
      resp = await fetch(targetUrl, init);
    } catch {
      lastNetworkError = true;
      continue;
    }

    const contentType = (resp.headers.get("content-type") || "").toLowerCase();
    const rawText = (await resp.text()).replace(/^\uFEFF/, "");

    if (isHtmlPayload(contentType, rawText)) {
      lastHtmlStatus = resp.status;
      continue;
    }

    let parsed: unknown;
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {
      if (i < candidates.length - 1) {
        lastHtmlStatus = resp.status;
        continue;
      }
      throw new Error(
        isTa
          ? `தவறான சர்வர் பதில் கிடைத்தது. பக்கத்தைப் புதுப்பித்து மீண்டும் முயற்சிக்கவும்.`
          : `Invalid JSON response from server. Please refresh and try again.`
      );
    }

    if (base) {
      activeApiBase = base;
    }

    if (!resp.ok) {
      const errMsg =
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof (parsed as { error: unknown }).error === "string"
          ? (parsed as { error: string }).error
          : isTa
            ? `செயல் தோல்வியடைந்தது (${resp.status}).`
            : `Request failed (${resp.status}).`;
      throw new Error(errMsg);
    }

    return parsed as T;
  }

  if (lastHtmlStatus !== null) {
    const isFileMode =
      typeof window !== "undefined" && window.location.protocol === "file:";
    throw new Error(
      isFileMode
        ? isTa
          ? "சேமித்த HTML கோப்பிலிருந்து நேரடி AI சர்வரை அணுக முடியவில்லை. தயவுசெய்து நேரடி KuralStudio வெப்சைட் இணைப்பைத் திறந்து பயன்படுத்தவும்."
          : "The saved HTML file received a login/HTML page instead of API data. Please open the live Shared KuralStudio URL directly in your browser."
        : isTa
          ? "சர்வர் இணைப்பு தற்காலிகமாகப் புதுப்பிக்கப்படுகிறது. பக்கத்தைப் புதுப்பித்து மீண்டும் முயற்சிக்கவும்."
          : "Server session returned an HTML page instead of JSON. Please refresh the page and try again."
    );
  }

  if (lastNetworkError) {
    throw new Error(
      isTa
        ? "சர்வருடன் இணைக்க முடியவில்லை. இணைய இணைப்பைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்."
        : "Network error reaching the server. Please check your connection and try again."
    );
  }

  throw new Error(
    isTa ? "சர்வர் பதில் கிடைக்கவில்லை. மீண்டும் முயற்சிக்கவும்." : "No response from server. Please try again."
  );
}

/** Checks MP4 ISO Base Media header ("ftyp" at offset 4..8) to ensure binary is a real MP4. */
async function isValidMp4Blob(blob: Blob): Promise<boolean> {
  if (blob.size < 64) return false;
  const headerBuf = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const boxType = String.fromCharCode(
    headerBuf[4] || 0,
    headerBuf[5] || 0,
    headerBuf[6] || 0,
    headerBuf[7] || 0
  );
  if (boxType === "ftyp" || boxType === "moov" || boxType === "mdat") {
    return true;
  }
  // Explicitly reject HTML text masquerading as a video file
  const startText = new TextDecoder().decode(headerBuf).toLowerCase();
  if (startText.includes("<!doc") || startText.includes("<html")) {
    return false;
  }
  return blob.type.toLowerCase().includes("video/mp4");
}

function openBackupDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "jobId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveBackupToIndexedDb(
  jobId: string,
  blob: Blob,
  quality: string
): Promise<boolean> {
  const db = await openBackupDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      store.put({
        jobId,
        blob,
        savedAt: Date.now(),
        quality,
      } satisfies BackupRecord);

      // Keep only newest MAX_BACKUPS videos to avoid bloating browser storage
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const items = (allReq.result as BackupRecord[]).sort(
          (a, b) => b.savedAt - a.savedAt
        );
        for (const old of items.slice(MAX_BACKUPS)) {
          store.delete(old.jobId);
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadBackupFromIndexedDb(jobId: string): Promise<Blob | null> {
  const db = await openBackupDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(jobId);
      req.onsuccess = () => {
        db.close();
        const rec = req.result as BackupRecord | undefined;
        resolve(rec?.blob ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

const MP4_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks safely stay below proxy response limits

function parseContentRangeTotal(header: string | null): number {
  if (!header) return 0;
  const m = header.match(/\/(\d+)\s*$/);
  return m ? Number(m[1]) || 0 : 0;
}

export function getDirectMp4DownloadUrl(videoUrl: string, quality: string): string {
  const base = resolveApiUrl(videoUrl);
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}attachment=1&q=${encodeURIComponent(quality || "hd")}`;
}

async function fetchMp4BlobWithRanges(
  targetUrl: string,
  isTa: boolean
): Promise<{ blob: Blob; status: number; isHtml: boolean }> {
  const firstResp = await fetch(targetUrl, {
    cache: "no-store",
    headers: { Range: `bytes=0-${MP4_CHUNK_BYTES - 1}` },
  });
  const firstCt = (firstResp.headers.get("content-type") || "").toLowerCase();

  if (firstCt.includes("text/html")) {
    return { blob: new Blob(), status: firstResp.status, isHtml: true };
  }

  if (!firstResp.ok && firstResp.status !== 206) {
    let serverErr = "";
    if (firstCt.includes("application/json")) {
      try {
        const json = await firstResp.json();
        serverErr = typeof json?.error === "string" ? json.error : "";
      } catch {
        // ignore parse failure
      }
    }
    throw new Error(
      serverErr ||
        (isTa
          ? `வீடியோ கோப்பைப் பெறுவதில் சிக்கல் ஏற்பட்டது (${firstResp.status}). மீண்டும் உருவாக்கவும்.`
          : `Could not download the generated MP4 binary (${firstResp.status}). Please regenerate and retry.`)
    );
  }

  const firstChunk = await firstResp.blob();
  const totalBytes = parseContentRangeTotal(firstResp.headers.get("content-range"));

  if (firstResp.status !== 206 || !totalBytes || firstChunk.size >= totalBytes) {
    return { blob: firstChunk, status: firstResp.status, isHtml: false };
  }

  // Fetch remaining chunks sequentially so large HD MP4s never trip Cloud Run's 32 MiB cap
  const parts: Blob[] = [firstChunk];
  let offset = firstChunk.size;
  while (offset < totalBytes) {
    const end = Math.min(totalBytes - 1, offset + MP4_CHUNK_BYTES - 1);
    const chunkResp = await fetch(targetUrl, {
      cache: "no-store",
      headers: { Range: `bytes=${offset}-${end}` },
    });
    const chunkCt = (chunkResp.headers.get("content-type") || "").toLowerCase();
    if (chunkCt.includes("text/html")) {
      return { blob: new Blob(), status: chunkResp.status, isHtml: true };
    }
    if (!chunkResp.ok && chunkResp.status !== 206) {
      throw new Error(
        isTa
          ? `வீடியோ பதிவிறக்கம் இடையில் நின்றது (${chunkResp.status}). மீண்டும் முயற்சிக்கவும்.`
          : `Video download interrupted (${chunkResp.status}). Please try again.`
      );
    }
    const part = await chunkResp.blob();
    if (part.size === 0) break;
    parts.push(part);
    offset += part.size;
  }

  return { blob: new Blob(parts, { type: "video/mp4" }), status: 200, isHtml: false };
}

/**
 * Downloads an MP4 via chunked Range fetch(), validates it is NOT HTML and has valid MP4 bytes,
 * and saves a backup in browser IndexedDB for instant offline/proxy-safe downloads.
 */
export async function fetchVerifyAndBackupMp4(
  videoUrl: string,
  jobId: string,
  quality: string,
  uiLang: UiLanguage = "ta"
): Promise<{ blob: Blob; localBlobUrl: string; backupReady: boolean }> {
  const isTa = uiLang === "ta";
  const isRelative = videoUrl.startsWith("/");
  const candidates = isRelative ? getApiBaseCandidates() : [""];
  let sawHtml = false;
  let lastError: unknown = null;

  for (const base of candidates) {
    const targetUrl = isRelative && base ? `${base}${videoUrl}` : videoUrl;
    let res: { blob: Blob; status: number; isHtml: boolean };
    try {
      res = await fetchMp4BlobWithRanges(targetUrl, isTa);
    } catch (err) {
      lastError = err;
      continue;
    }

    if (res.isHtml) {
      sawHtml = true;
      continue;
    }

    const valid = await isValidMp4Blob(res.blob);
    if (!valid) {
      sawHtml = true;
      continue;
    }

    if (base) activeApiBase = base;
    const mp4Blob = new Blob([res.blob], { type: "video/mp4" });
    const backupReady = await saveBackupToIndexedDb(jobId, mp4Blob, quality);
    const localBlobUrl = URL.createObjectURL(mp4Blob);
    return { blob: mp4Blob, localBlobUrl, backupReady };
  }

  if (lastError instanceof Error) {
    throw lastError;
  }

  throw new Error(
    sawHtml
      ? isTa
        ? "பெறப்பட்ட கோப்பு சரியான MP4 வீடியோ அல்ல (HTML பதில் வந்தது). நேரடி இணைப்பைப் பயன்படுத்தவும்."
        : "The server returned an HTML page instead of an MP4 video. Try the direct MP4 link below."
      : isTa
        ? "வீடியோ கோப்பைப் பெறுவதில் சிக்கல் ஏற்பட்டது. மீண்டும் முயற்சிக்கவும்."
        : "Could not download the generated MP4 video. Please try again."
  );
}

/**
 * Guarantees a real MP4 file download with longer blob revoke delay so slower
 * mobile/desktop browsers never cancel downloads mid-save.
 */
export async function downloadVerifiedMp4(
  params: {
    jobId: string;
    quality: string;
    videoUrl: string;
    localBlobUrl?: string;
    fileName?: string;
  },
  uiLang: UiLanguage = "ta"
): Promise<void> {
  const fileName =
    params.fileName ||
    `kuralstudio-voiceover-${params.quality}-${params.jobId.slice(0, 8)}.mp4`;

  // 1. Instant download from verified in-memory Blob URL
  if (params.localBlobUrl) {
    triggerBlobDownload(params.localBlobUrl, fileName);
    return;
  }

  // 2. Fallback to browser IndexedDB backup
  const cachedBlob = await loadBackupFromIndexedDb(params.jobId);
  if (cachedBlob && (await isValidMp4Blob(cachedBlob))) {
    const objUrl = URL.createObjectURL(new Blob([cachedBlob], { type: "video/mp4" }));
    triggerBlobDownload(objUrl, fileName);
    setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
    return;
  }

  // 3. Final fallback: chunked Range binary fetch from server
  const verified = await fetchVerifyAndBackupMp4(
    params.videoUrl,
    params.jobId,
    params.quality,
    uiLang
  );
  triggerBlobDownload(verified.localBlobUrl, fileName);
  setTimeout(() => URL.revokeObjectURL(verified.localBlobUrl), 60_000);
}

/**
 * Safe binary WAV download with candidate origin fallback.
 */
export async function downloadVerifiedWav(
  audioUrl: string,
  jobId: string,
  uiLang: UiLanguage = "ta"
): Promise<void> {
  const isTa = uiLang === "ta";
  const isRelative = audioUrl.startsWith("/");
  const candidates = isRelative ? getApiBaseCandidates() : [""];

  for (const base of candidates) {
    const targetUrl = isRelative && base ? `${base}${audioUrl}` : audioUrl;
    let resp: Response;
    try {
      resp = await fetch(targetUrl, { cache: "no-store" });
    } catch {
      continue;
    }
    const contentType = (resp.headers.get("content-type") || "").toLowerCase();
    if (!resp.ok || contentType.includes("text/html")) {
      continue;
    }
    const blob = await resp.blob();
    const header = new TextDecoder().decode(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
    if (header !== "RIFF") {
      continue;
    }
    if (base) activeApiBase = base;
    const wavUrl = URL.createObjectURL(new Blob([blob], { type: "audio/wav" }));
    triggerBlobDownload(wavUrl, `kuralstudio-voiceover-${jobId.slice(0, 8)}.wav`);
    setTimeout(() => URL.revokeObjectURL(wavUrl), 60_000);
    return;
  }

  throw new Error(
    isTa
      ? "ஆடியோ கோப்பைப் பதிவிறக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்."
      : "Could not download WAV audio file. Please retry."
  );
}

/**
 * Downloads the exact compiled KuralStudio website as one self-contained HTML file
 * connected back to the live backend API.
 */
export async function downloadFullWebsiteHtml(
  uiLang: UiLanguage = "ta"
): Promise<void> {
  const isTa = uiLang === "ta";
  let resp: Response;
  try {
    resp = await fetch(resolveApiUrl("/api/download-website-html"), {
      cache: "no-store",
    });
  } catch {
    throw new Error(
      isTa
        ? "சர்வருடன் இணைக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்."
        : "Could not reach the server to build the HTML file."
    );
  }

  const contentType = (resp.headers.get("content-type") || "").toLowerCase();
  if (!resp.ok || !contentType.includes("text/html")) {
    let message = "";
    if (contentType.includes("application/json")) {
      try {
        const json = await resp.json();
        message = typeof json?.error === "string" ? json.error : "";
      } catch {
        // ignore JSON parse errors
      }
    }
    throw new Error(
      message ||
        (isTa
          ? "HTML கோப்பைத் தயாரிப்பதில் பிழை ஏற்பட்டது. மீண்டும் முயற்சிக்கவும்."
          : "Could not generate the standalone HTML file. Please try again.")
    );
  }

  const htmlText = await resp.text();
  if (!/<!doctype html/i.test(htmlText.slice(0, 80))) {
    throw new Error(
      isTa
        ? "பெறப்பட்ட கோப்பு சரியான HTML கோப்பு அல்ல."
        : "Received response was not a valid HTML document."
    );
  }

  const blobUrl = URL.createObjectURL(
    new Blob([htmlText], { type: "text/html;charset=utf-8" })
  );
  triggerBlobDownload(blobUrl, "kuralstudio-website.html");
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}
