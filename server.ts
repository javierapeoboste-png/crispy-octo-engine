// server.ts
import "dotenv/config";
import crypto3 from "node:crypto";
import fs6 from "node:fs";
import os2 from "node:os";
import path6 from "node:path";
import express from "express";

// server/authMiddleware.ts
import fs2 from "node:fs";
import path2 from "node:path";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// server/store.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
var STORAGE_ROOT = path.resolve(process.cwd(), "storage");
var FULL_AUDIO_DIR = path.join(STORAGE_ROOT, "full");
var PREVIEW_AUDIO_DIR = path.join(STORAGE_ROOT, "previews");
var LEDGER_PATH = path.join(STORAGE_ROOT, "ledger.json");
var EPHEMERAL_SECRET = crypto.randomBytes(32).toString("hex");
function getSigningSecret() {
  return process.env.RECEIPT_SIGNING_SECRET || EPHEMERAL_SECRET;
}
var DEFAULT_SETTINGS = {
  priceClp: 19900,
  salesEnabled: true,
  discountPercent: 0,
  previewDurationSeconds: 50,
  unlockHeadline: "\xA1Tu jingle est\xE1 listo!",
  unlockDescription: "Ya puedes escuchar una parte de tu canci\xF3n. Desbloquea la versi\xF3n completa y haz que tu marca suene en todas partes.",
  musicProvider: "Kie.ai ai-music-api/generate (V6)",
  webpayEnvironment: process.env.WEBPAY_ENV === "production" ? "production" : "integration",
  updatedAt: (/* @__PURE__ */ new Date()).toISOString()
};
function ensureStorageDirs() {
  fs.mkdirSync(FULL_AUDIO_DIR, { recursive: true });
  fs.mkdirSync(PREVIEW_AUDIO_DIR, { recursive: true });
}
function readLedger() {
  ensureStorageDirs();
  if (!fs.existsSync(LEDGER_PATH)) {
    const initial = {
      songs: {},
      orders: {},
      settings: { ...DEFAULT_SETTINGS },
      promotions: {},
      adminEmails: [
        (process.env.ADMIN_EMAIL || "javierapeoboste@gmail.com").toLowerCase()
      ]
    };
    fs.writeFileSync(LEDGER_PATH, JSON.stringify(initial, null, 2), "utf8");
    return initial;
  }
  const raw = fs.readFileSync(LEDGER_PATH, "utf8");
  const parsed = JSON.parse(raw);
  const mergedSettings = { ...DEFAULT_SETTINGS, ...parsed.settings ?? {} };
  if (mergedSettings.musicProvider === "Kie.ai Music API (V4_5)") {
    mergedSettings.musicProvider = DEFAULT_SETTINGS.musicProvider;
  }
  return {
    songs: parsed.songs ?? {},
    orders: parsed.orders ?? {},
    settings: mergedSettings,
    promotions: parsed.promotions ?? {},
    adminEmails: parsed.adminEmails ?? [
      (process.env.ADMIN_EMAIL || "javierapeoboste@gmail.com").toLowerCase()
    ]
  };
}
function writeLedger(state) {
  ensureStorageDirs();
  const tempPath = `${LEDGER_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tempPath, LEDGER_PATH);
}
function sanitizeId(id) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    throw new Error("Identificador inv\xE1lido");
  }
  return id;
}
function resolveSafeAudioPath(baseDir, filename) {
  const safeName = path.basename(filename);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error("Ruta de archivo no permitida");
  }
  return resolved;
}
function getSettings() {
  return readLedger().settings;
}
function updateSettings(partial) {
  const state = readLedger();
  const next = {
    ...state.settings,
    ...partial,
    priceClp: typeof partial.priceClp === "number" && Number.isFinite(partial.priceClp) ? Math.max(50, Math.min(1e7, Math.round(partial.priceClp))) : state.settings.priceClp,
    discountPercent: typeof partial.discountPercent === "number" && Number.isFinite(partial.discountPercent) ? Math.max(0, Math.min(95, Math.round(partial.discountPercent))) : state.settings.discountPercent,
    previewDurationSeconds: typeof partial.previewDurationSeconds === "number" && Number.isFinite(partial.previewDurationSeconds) ? Math.max(10, Math.min(180, Math.round(partial.previewDurationSeconds))) : state.settings.previewDurationSeconds,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  state.settings = next;
  writeLedger(state);
  return next;
}
function syncPromotions(promos) {
  const state = readLedger();
  const map = {};
  for (const p of promos) {
    if (p.id && p.code) {
      map[p.id] = p;
    }
  }
  state.promotions = map;
  writeLedger(state);
}
function findActivePromotion(code) {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  const state = readLedger();
  for (const promo of Object.values(state.promotions)) {
    if (promo.active && promo.code.trim().toUpperCase() === normalized) {
      return promo;
    }
  }
  return null;
}
function saveSongRecord(record) {
  const state = readLedger();
  state.songs[record.id] = record;
  writeLedger(state);
}
function getSongRecord(songId) {
  const safeId = sanitizeId(songId);
  return readLedger().songs[safeId] ?? null;
}
function listSongs() {
  return Object.values(readLedger().songs).sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt)
  );
}
function saveOrderRecord(order) {
  const state = readLedger();
  state.orders[order.id] = order;
  writeLedger(state);
}
function getOrderRecord(orderId) {
  const safeId = sanitizeId(orderId);
  return readLedger().orders[safeId] ?? null;
}
function findOrderByToken(token) {
  const state = readLedger();
  return Object.values(state.orders).find((o) => o.webpayToken === token) ?? null;
}
function findOrderByBuyOrder(buyOrder) {
  const state = readLedger();
  return Object.values(state.orders).find((o) => o.buyOrder === buyOrder) ?? null;
}
function listOrders() {
  return Object.values(readLedger().orders).sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt)
  );
}
function signPaymentReceipt(payload) {
  const serialized = `${payload.orderId}|${payload.songId}|${payload.userId}|${payload.buyOrder}|${payload.amount}|${payload.authorizationCode}`;
  return crypto.createHmac("sha256", getSigningSecret()).update(serialized).digest("hex");
}
function markOrderPaidAndUnlockSong(params) {
  const state = readLedger();
  const order = state.orders[params.orderId];
  if (!order) {
    throw new Error("Orden no encontrada en el servidor");
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const receiptSignature = signPaymentReceipt({
    orderId: order.id,
    songId: order.songId,
    userId: order.userId,
    buyOrder: order.buyOrder,
    amount: order.amount,
    authorizationCode: params.authorizationCode
  });
  order.status = "paid";
  order.authorizationCode = params.authorizationCode;
  order.cardLast4 = params.cardLast4;
  order.paymentTypeCode = params.paymentTypeCode;
  order.receiptSignature = receiptSignature;
  order.updatedAt = now;
  const song = state.songs[order.songId] ?? null;
  if (song) {
    song.isUnlocked = true;
    song.unlockedOrderId = order.id;
    song.unlockedAt = now;
  }
  writeLedger(state);
  return { order, song };
}
function markOrderStatus(orderId, status) {
  const state = readLedger();
  const order = state.orders[orderId];
  if (!order) return null;
  if (order.status === "paid") return order;
  order.status = status;
  order.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLedger(state);
  return order;
}
function getAdminEmails() {
  return readLedger().adminEmails;
}
function addAdminEmail(email) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  const state = readLedger();
  if (!state.adminEmails.includes(normalized)) {
    state.adminEmails.push(normalized);
    writeLedger(state);
  }
}
function removeAdminEmail(email) {
  const primary = (process.env.ADMIN_EMAIL || "javierapeoboste@gmail.com").toLowerCase();
  const normalized = email.trim().toLowerCase();
  if (normalized === primary) return;
  const state = readLedger();
  state.adminEmails = state.adminEmails.filter((e) => e !== normalized);
  writeLedger(state);
}

// server/authMiddleware.ts
var cachedProjectId = null;
function getFirebaseProjectId() {
  if (cachedProjectId) return cachedProjectId;
  const envId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (envId) {
    cachedProjectId = envId;
    return envId;
  }
  const configPath = path2.resolve(process.cwd(), "firebase-applet-config.json");
  if (fs2.existsSync(configPath)) {
    const raw = fs2.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.projectId && parsed.projectId !== "remixed-project-id") {
      cachedProjectId = parsed.projectId;
      return parsed.projectId;
    }
  }
  cachedProjectId = "gen-lang-client-0728010948";
  return cachedProjectId;
}
function getAdminAuth() {
  const projectId = getFirebaseProjectId();
  const app = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}
function isVerifiedAdmin(user) {
  if (!user || !user.email || user.email_verified !== true) {
    return false;
  }
  const email = user.email.toLowerCase();
  const primary = (process.env.ADMIN_EMAIL || "javierapeoboste@gmail.com").toLowerCase();
  if (email === primary) return true;
  return getAdminEmails().includes(email);
}
async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({ error: "Debes iniciar sesi\xF3n con tu cuenta de Google para continuar." });
      return;
    }
    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      res.status(401).json({ error: "Token de autenticaci\xF3n vac\xEDo." });
      return;
    }
    const decoded = await getAdminAuth().verifyIdToken(idToken);
    req.authUser = decoded;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Sesi\xF3n expirada o inv\xE1lida";
    res.status(401).json({ error: `Autenticaci\xF3n inv\xE1lida: ${message}` });
  }
}
async function requireAdmin(req, res, next) {
  await requireAuth(req, res, () => {
    if (!isVerifiedAdmin(req.authUser)) {
      res.status(403).json({
        error: "Acceso denegado: se requieren permisos exclusivos de administrador."
      });
      return;
    }
    next();
  });
}

// server/audioProcessor.ts
import { execFile } from "node:child_process";
import fs3 from "node:fs";
import { createRequire } from "node:module";
import path3 from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
var nodeRequire = createRequire(import.meta.url);
var cachedFfmpegBin = null;
var cachedFfprobeBin = null;
function resolveFfmpegBin() {
  if (cachedFfmpegBin) return cachedFfmpegBin;
  const envBin = process.env.FFMPEG_PATH?.trim();
  if (envBin && fs3.existsSync(envBin)) {
    cachedFfmpegBin = envBin;
    return cachedFfmpegBin;
  }
  for (const sysPath of ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"]) {
    if (fs3.existsSync(sysPath)) {
      cachedFfmpegBin = sysPath;
      return cachedFfmpegBin;
    }
  }
  try {
    const pkgName = "ffmpeg-static";
    const staticPath = nodeRequire(pkgName);
    if (staticPath && fs3.existsSync(staticPath)) {
      cachedFfmpegBin = staticPath;
      return cachedFfmpegBin;
    }
  } catch {
  }
  cachedFfmpegBin = "ffmpeg";
  return cachedFfmpegBin;
}
function resolveFfprobeBin() {
  if (cachedFfprobeBin) return cachedFfprobeBin;
  const envBin = process.env.FFPROBE_PATH?.trim();
  if (envBin && fs3.existsSync(envBin)) {
    cachedFfprobeBin = envBin;
    return cachedFfprobeBin;
  }
  for (const sysPath of ["/usr/bin/ffprobe", "/usr/local/bin/ffprobe"]) {
    if (fs3.existsSync(sysPath)) {
      cachedFfprobeBin = sysPath;
      return cachedFfprobeBin;
    }
  }
  try {
    const pkgName = "@ffprobe-installer/ffprobe";
    const mod = nodeRequire(pkgName);
    if (mod?.path && fs3.existsSync(mod.path)) {
      cachedFfprobeBin = mod.path;
      return cachedFfprobeBin;
    }
  } catch {
  }
  cachedFfprobeBin = "ffprobe";
  return cachedFfprobeBin;
}
async function getAudioDurationSeconds(filePath) {
  try {
    const { stdout } = await execFileAsync(resolveFfprobeBin(), [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath
    ]);
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 10) / 10 : 0;
  } catch {
    return 0;
  }
}
async function convertAudioBufferToMp3(inputBuffer, inputExt, outputMp3Path) {
  if (inputExt === "mp3") {
    fs3.writeFileSync(outputMp3Path, inputBuffer);
    return getAudioDurationSeconds(outputMp3Path);
  }
  const tempInput = `${outputMp3Path}.src.${inputExt}`;
  fs3.writeFileSync(tempInput, inputBuffer);
  try {
    await execFileAsync(resolveFfmpegBin(), [
      "-y",
      "-i",
      tempInput,
      "-vn",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "192k",
      "-ar",
      "44100",
      outputMp3Path
    ]);
  } finally {
    if (fs3.existsSync(tempInput)) {
      fs3.unlinkSync(tempInput);
    }
  }
  return getAudioDurationSeconds(outputMp3Path);
}
async function createTruncatedPreviewMp3(fullMp3Path, previewMp3Path, maxSeconds) {
  const clampedMax = Math.max(10, Math.min(180, Math.round(maxSeconds)));
  const fullDuration = await getAudioDurationSeconds(fullMp3Path);
  const effectiveDuration = fullDuration > 0 ? Math.min(clampedMax, fullDuration) : clampedMax;
  const fadeStart = Math.max(0, effectiveDuration - 1.8).toFixed(2);
  await execFileAsync(resolveFfmpegBin(), [
    "-y",
    "-i",
    fullMp3Path,
    "-t",
    String(clampedMax),
    "-af",
    `afade=t=out:st=${fadeStart}:d=1.8`,
    "-c:a",
    "libmp3lame",
    "-b:a",
    "192k",
    previewMp3Path
  ]);
  const previewDuration = await getAudioDurationSeconds(previewMp3Path);
  return {
    fullDuration: fullDuration || previewDuration,
    previewDuration: previewDuration || effectiveDuration
  };
}
async function ensureShowcaseSampleFiles() {
  const rootAssetsSamples = path3.resolve(process.cwd(), "assets", "samples");
  const samplesDir = fs3.existsSync(rootAssetsSamples) ? rootAssetsSamples : path3.resolve(process.cwd(), "public", "assets", "samples");
  fs3.mkdirSync(samplesDir, { recursive: true });
  const specs = [
    {
      filename: "cafe-aurora-pop.mp3",
      filter: "sine=f=261.63:d=18[a];sine=f=329.63:d=18[b];sine=f=392.00:d=18[c];sine=f=523.25:d=18[d];[a][b][c][d]amix=inputs=4:duration=longest,tremolo=f=4:d=0.45,afade=t=in:st=0:d=0.6,afade=t=out:st=16.5:d=1.5,volume=0.35"
    },
    {
      filename: "fitpulse-electro.mp3",
      filter: "sine=f=220.00:d=18[a];sine=f=277.18:d=18[b];sine=f=329.63:d=18[c];sine=f=440.00:d=18[d];[a][b][c][d]amix=inputs=4:duration=longest,tremolo=f=6.5:d=0.6,afade=t=in:st=0:d=0.4,afade=t=out:st=16.5:d=1.5,volume=0.35"
    },
    {
      filename: "mercado-sol-cumbia.mp3",
      filter: "sine=f=293.66:d=18[a];sine=f=369.99:d=18[b];sine=f=440.00:d=18[c];sine=f=587.33:d=18[d];[a][b][c][d]amix=inputs=4:duration=longest,tremolo=f=5.2:d=0.5,afade=t=in:st=0:d=0.5,afade=t=out:st=16.5:d=1.5,volume=0.35"
    }
  ];
  for (const spec of specs) {
    const outPath = path3.join(samplesDir, spec.filename);
    if (!fs3.existsSync(outPath)) {
      try {
        await execFileAsync(resolveFfmpegBin(), [
          "-y",
          "-f",
          "lavfi",
          "-i",
          spec.filter,
          "-c:a",
          "libmp3lame",
          "-b:a",
          "128k",
          outPath
        ]);
      } catch {
      }
    }
  }
}

// server/geminiMusic.ts
import { GoogleGenAI, Type } from "@google/genai";
function getGenAIClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error(
      "Falta configurar GEMINI_API_KEY en los secretos del entorno para generar m\xFAsica con IA."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function describeVoiceForPrompt(voiceType) {
  switch (voiceType) {
    case "femenina":
      return "bright, charismatic female lead commercial vocalist singing clearly in Spanish with crisp studio harmonies";
    case "masculina":
      return "warm, confident male lead commercial vocalist singing clearly in Spanish with rich backing harmonies";
    case "duo":
      return "dynamic male and female vocal duet singing catchy call-and-response hooks and harmonies in Spanish";
    default:
      return "expressive, radio-ready lead commercial vocalist singing clearly in Spanish with polished vocal doubles";
  }
}
async function generateOriginalJingleMusic(brief) {
  const ai = getGenAIClient();
  const effectiveStyle = brief.musicStyle === "Otro estilo" && brief.customStyle.trim() ? brief.customStyle.trim() : brief.musicStyle;
  const planResponse = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: `Eres un compositor y productor musical profesional de jingles publicitarios para radio, TV y redes sociales en Latinoam\xE9rica y Chile.

Crea un plan de jingle original y memorable basado en este brief real:
- Tipo de promoci\xF3n: ${brief.promoType}
- Marca o producto: ${brief.brandName}
- Eslogan: ${brief.slogan || "(sin eslogan espec\xEDfico)"}
- Descripci\xF3n del negocio: ${brief.businessDescription}
- Estilo musical: ${effectiveStyle}
- Sensaci\xF3n / Emoci\xF3n a transmitir: ${brief.mood}
- Informaci\xF3n, beneficios o frases obligatorias: ${brief.keyPhrases || "(ninguna adicional)"}
- Tipo de voz: ${brief.voiceType}

Instrucciones estrictas:
1. "title": T\xEDtulo comercial breve y atractivo del jingle (m\xE1x. 80 caracteres).
2. "lyrics": Letra publicitaria 100% original en espa\xF1ol, estructurada para durar ~60\u201390 segundos al cantarse ([Intro], [Verso 1], [Coro], [Verso 2], [Coro Final], [Outro]). Debe incluir de forma natural y r\xEDtmica el nombre "${brief.brandName}", integrar el eslogan o frases clave solicitadas y reflejar exactamente el estilo ${effectiveStyle} y emoci\xF3n ${brief.mood}.
3. "musicalPrompt": Prompt detallado en ingl\xE9s para el modelo de generaci\xF3n musical Lyria Pro que incluya:
   - G\xE9nero musical exacto (${effectiveStyle}), tempo BPM apropiado, instrumentaci\xF3n rica (bater\xEDa, bajo, guitarras/sintetizadores/metales seg\xFAn estilo), mezcla profesional tipo estudio publicitario.
   - Arreglo vocal: ${describeVoiceForPrompt(brief.voiceType)}.
   - La letra completa en espa\xF1ol entre comillas para que sea cantada con melod\xEDa pegadiza y coro memorable.`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          lyrics: { type: Type.STRING },
          musicalPrompt: { type: Type.STRING }
        },
        required: ["title", "lyrics", "musicalPrompt"]
      }
    }
  });
  const planJson = (planResponse.text ?? "").trim();
  if (!planJson) {
    throw new Error("No se pudo generar la letra del jingle desde el modelo de texto.");
  }
  const plan = JSON.parse(planJson);
  const musicStream = await ai.models.generateContentStream({
    model: "lyria-3-pro-preview",
    contents: `${plan.musicalPrompt}

Sung Spanish Lyrics:
${plan.lyrics}`
  });
  const audioChunks = [];
  let lyriaText = "";
  let mimeType = "audio/mpeg";
  for await (const chunk of musicStream) {
    const parts = chunk.candidates?.[0]?.content?.parts;
    if (!parts) continue;
    for (const part of parts) {
      if (part.inlineData?.data) {
        if (audioChunks.length === 0 && part.inlineData.mimeType) {
          mimeType = part.inlineData.mimeType;
        }
        audioChunks.push(Buffer.from(part.inlineData.data, "base64"));
      }
      if (part.text) {
        lyriaText += part.text;
      }
    }
  }
  if (audioChunks.length === 0) {
    throw new Error(
      "El proveedor musical Lyria no devolvi\xF3 datos de audio. Verifica que tu clave API tenga acceso de pago habilitado para lyria-3-pro-preview."
    );
  }
  const audioBuffer = Buffer.concat(audioChunks);
  let ext = "mp3";
  if (mimeType.includes("wav")) ext = "wav";
  else if (mimeType.includes("ogg")) ext = "ogg";
  else if (mimeType.includes("aac") || mimeType.includes("mp4")) ext = "m4a";
  return {
    title: plan.title.slice(0, 150),
    lyrics: (plan.lyrics || lyriaText).slice(0, 3900),
    musicalPrompt: plan.musicalPrompt,
    audioBuffer,
    mimeType,
    ext
  };
}

// server/kieMusic.ts
import { GoogleGenAI as GoogleGenAI2, Type as Type2 } from "@google/genai";
var KIE_JOBS_CREATE_URL = "https://api.kie.ai/api/v1/jobs/createTask";
var KIE_JOBS_RECORD_INFO_URL = "https://api.kie.ai/api/v1/jobs/recordInfo";
var KIE_SERVICE_MODEL = "ai-music-api/generate";
var KIE_INTERNAL_MUSIC_MODEL = "V6";
var MINIMAL_KIE_TEST_PAYLOAD = {
  model: KIE_SERVICE_MODEL,
  input: {
    custom_mode: false,
    instrumental: false,
    model: KIE_INTERNAL_MUSIC_MODEL,
    prompt: "Create a catchy Spanish advertising jingle for Pasteler\xEDa Dulce Sur, upbeat commercial pop, cheerful vocals, memorable chorus."
  }
};
var KieApiError = class extends Error {
  constructor(message, httpStatus, responseBody) {
    super(message);
    this.name = "KieApiError";
    this.httpStatus = httpStatus;
    this.responseBody = responseBody;
  }
};
var callbackResults = /* @__PURE__ */ new Map();
function extractAudioResultFromResultJson(resultJson) {
  if (!resultJson) return null;
  let parsed;
  if (typeof resultJson === "string") {
    const trimmed = resultJson.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  } else {
    parsed = resultJson;
  }
  const candidateArrays = [
    parsed.data,
    parsed.sunoData,
    parsed.tracks,
    parsed.songs,
    parsed.results
  ];
  for (const arr of candidateArrays) {
    if (Array.isArray(arr)) {
      for (const entry of arr) {
        if (entry && typeof entry === "object") {
          const rec = entry;
          const url = rec.audioUrl || rec.audio_url || rec.url || rec.streamAudioUrl || rec.stream_audio_url;
          if (typeof url === "string" && url.startsWith("https://")) {
            const rawId = rec.audioId || rec.audio_id || rec.id;
            return {
              audioUrl: url,
              audioId: typeof rawId === "string" && rawId.trim() ? rawId.trim() : null
            };
          }
        }
      }
    }
  }
  if (Array.isArray(parsed.resultUrls)) {
    for (const item of parsed.resultUrls) {
      if (typeof item === "string" && item.startsWith("https://")) {
        return { audioUrl: item, audioId: null };
      }
    }
  }
  const directUrl = parsed.audioUrl || parsed.audio_url || parsed.url;
  if (typeof directUrl === "string" && directUrl.startsWith("https://")) {
    const rawId = parsed.audioId || parsed.audio_id || parsed.id;
    return {
      audioUrl: directUrl,
      audioId: typeof rawId === "string" && rawId.trim() ? rawId.trim() : null
    };
  }
  return null;
}
function recordKieCallback(payload) {
  const data = payload.data;
  if (!data) return;
  const taskId = data.taskId || data.task_id;
  if (!taskId) return;
  const state = String(data.state || "").toLowerCase();
  if (state === "success" || state === "succeeded") {
    const extracted = extractAudioResultFromResultJson(data.resultJson);
    if (extracted) {
      callbackResults.set(taskId, {
        state: "success",
        audioUrl: extracted.audioUrl,
        audioId: extracted.audioId
      });
    }
  } else if (state === "fail" || state === "failed") {
    callbackResults.set(taskId, {
      state: "fail",
      failMsg: data.failMsg || payload.msg || "La tarea de generaci\xF3n fall\xF3 en Kie.ai."
    });
  }
}
function isKieConfigured() {
  const key = process.env.KIE_API_KEY;
  return Boolean(key && key.trim() && key !== "MY_KIE_API_KEY");
}
function getKieApiKey() {
  const key = process.env.KIE_API_KEY;
  if (!key || !key.trim() || key === "MY_KIE_API_KEY") {
    throw new Error(
      "Falta configurar KIE_API_KEY en Settings > Secrets del entorno para generar m\xFAsica con Kie.ai."
    );
  }
  return key.trim();
}
var MAX_STYLE_LENGTH = 200;
function getGenreStyleTag(brief) {
  const rawStyle = brief.musicStyle === "Otro estilo" && brief.customStyle.trim() ? brief.customStyle.trim() : brief.musicStyle;
  const styleMap = {
    "Pop comercial": "Upbeat commercial pop",
    Rock: "Energetic pop rock",
    Reggaet\u00F3n: "Modern commercial reggaeton",
    Cumbia: "Festive modern cumbia",
    Electr\u00F3nica: "Upbeat electro pop",
    "Funk / Disco": "Groovy funk disco",
    "Balada pop": "Warm modern pop ballad"
  };
  const mapped = styleMap[rawStyle] || rawStyle;
  return mapped.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}
function getMoodStyleTag(mood) {
  const moodMap = {
    "Confianza y profesionalismo": "warm confident tone",
    "Alegr\xEDa y diversi\xF3n": "cheerful catchy melody",
    "Calidad y exclusividad": "polished premium sound",
    "Ofertas y precios econ\xF3micos": "punchy bright hook",
    "Innovaci\xF3n y modernidad": "modern bright synths",
    "Cercan\xEDa y familiaridad": "warm friendly groove",
    "Energ\xEDa y entusiasmo": "energetic driving rhythm"
  };
  return moodMap[mood] || "catchy melody";
}
function getVoiceStyleTag(voiceType) {
  switch (voiceType) {
    case "femenina":
      return "female Spanish vocals";
    case "masculina":
      return "male Spanish vocals";
    case "duo":
      return "male and female Spanish duet";
    default:
      return "expressive Spanish vocals";
  }
}
function truncateCleanly(text, maxLen) {
  const clean = text.replace(/\s+/g, " ").replace(/[,;\s]+$/g, "").trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(" ");
  const lastComma = sliced.lastIndexOf(",");
  const cutAt = Math.max(lastSpace, lastComma);
  const candidate = cutAt > Math.floor(maxLen * 0.6) ? sliced.slice(0, cutAt) : sliced;
  return candidate.replace(/[,;\s]+$/g, "").trim();
}
function normalizeStyleTags(rawTags, genreTag, brandName) {
  if (!rawTags) return [];
  const lowerGenre = genreTag.toLowerCase();
  const lowerBrand = brandName.trim().toLowerCase();
  return rawTags.replace(/[\r\n]+/g, ",").split(",").map((part) => part.replace(/\s+/g, " ").trim()).filter((part) => {
    const lower = part.toLowerCase();
    if (part.length <= 1 || part.length > 40) return false;
    if (lower.includes(lowerGenre)) return false;
    if (lowerBrand.length >= 3 && lower.includes(lowerBrand)) return false;
    if (lower.includes("spanish") || lower.includes("jingle")) return false;
    return true;
  }).slice(0, 3);
}
function buildEnglishStylePrompt(brief, customTags) {
  const genreTag = truncateCleanly(getGenreStyleTag(brief), 90);
  const moodTag = getMoodStyleTag(brief.mood);
  const voiceTag = getVoiceStyleTag(brief.voiceType);
  const geminiTags = normalizeStyleTags(customTags, genreTag, brief.brandName);
  const candidates = [
    [genreTag, ...geminiTags, voiceTag, "advertising jingle"].join(", "),
    [genreTag, moodTag, voiceTag, "advertising jingle"].join(", "),
    [genreTag, voiceTag, "advertising jingle"].join(", "),
    [genreTag, "Spanish vocals", "advertising jingle"].join(", "),
    [genreTag, "Spanish vocals"].join(", "),
    genreTag
  ];
  for (const candidate of candidates) {
    const clean = candidate.replace(/\s+/g, " ").trim();
    if (clean.length > 0 && clean.length <= MAX_STYLE_LENGTH) {
      return clean;
    }
  }
  return truncateCleanly(genreTag, MAX_STYLE_LENGTH) || "Commercial pop, Spanish vocals";
}
function validateAndClampStyle(style, brief) {
  const clean = style.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length > 0 && clean.length <= MAX_STYLE_LENGTH) {
    return clean;
  }
  const rebuilt = buildEnglishStylePrompt(brief);
  if (rebuilt.length <= MAX_STYLE_LENGTH) {
    return rebuilt;
  }
  return truncateCleanly(rebuilt, MAX_STYLE_LENGTH);
}
function buildFallbackSpanishLyrics(brief) {
  const brand = brief.brandName.trim();
  const slogan = brief.slogan.trim();
  const description = brief.businessDescription.trim().slice(0, 140);
  const phrases = brief.keyPhrases.trim();
  const lines = [
    "[Verse 1]",
    `Hoy comienza algo especial junto a ${brand},`,
    description ? `${description}, pensado para ti.` : `pensado para ti con calidad real.`,
    slogan ? `${slogan}, siempre cerca de tu hogar,` : `Con ${brand} cada d\xEDa es mucho m\xE1s.`,
    "",
    "[Chorus]",
    `\xA1${brand}, ${brand}, tu mejor elecci\xF3n!`,
    `Lleva lo mejor con ritmo y emoci\xF3n.`,
    phrases ? `${phrases}, solo en ${brand}.` : `Conf\xEDa en ${brand}, \xA1suena en tu coraz\xF3n!`,
    "",
    "[Outro]",
    `${brand}${slogan ? `, ${slogan}` : ""}.`
  ];
  return lines.join("\n").slice(0, 4800);
}
async function composeSpanishLyricsPlan(brief) {
  const fallbackTitle = brief.brandName.trim().slice(0, 80);
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey || geminiKey === "MY_GEMINI_API_KEY") {
    return {
      title: fallbackTitle,
      lyrics: buildFallbackSpanishLyrics(brief),
      style: buildEnglishStylePrompt(brief)
    };
  }
  try {
    const ai = new GoogleGenAI2({
      apiKey: geminiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const effectiveStyle = brief.musicStyle === "Otro estilo" && brief.customStyle.trim() ? brief.customStyle.trim() : brief.musicStyle;
    const res = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Eres un compositor profesional de jingles publicitarios en espa\xF1ol.
Brief del cliente:
- Tipo de promoci\xF3n: ${brief.promoType}
- Marca o producto: ${brief.brandName}
- Eslogan: ${brief.slogan || "(ninguno)"}
- Descripci\xF3n del negocio o producto: ${brief.businessDescription}
- Estilo musical elegido: ${effectiveStyle}
- Emoci\xF3n a transmitir: ${brief.mood}
- Frases o beneficios obligatorios: ${brief.keyPhrases || "(ninguno)"}
- Tipo de voz: ${brief.voiceType}

Devuelve un JSON con:
1. "title": T\xEDtulo corto del jingle con el nombre de la marca (m\xE1x. 75 caracteres).
2. "lyrics": Letra publicitaria 100% original en espa\xF1ol estructurada con [Verse 1], [Chorus], [Verse 2], [Chorus], [Outro] lista para cantarse (~60-90 segundos). Incluye aqu\xED toda la informaci\xF3n clave del negocio, beneficios, promociones, eslogan y menciona de forma natural "${brief.brandName}".
3. "styleTags": M\xE1ximo 3 descriptores musicales MUY BREVES en ingl\xE9s sobre instrumentaci\xF3n o ritmo para el g\xE9nero ${effectiveStyle} (m\xE1x. 75 caracteres en total, ej: "catchy melody, bright synths, punchy drums"). PROHIBIDO incluir descripci\xF3n del negocio, marca, producto o texto promocional en styleTags.`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type2.OBJECT,
          properties: {
            title: { type: Type2.STRING },
            lyrics: { type: Type2.STRING },
            styleTags: { type: Type2.STRING }
          },
          required: ["title", "lyrics", "styleTags"]
        }
      }
    });
    const raw = (res.text ?? "").trim();
    if (!raw) {
      throw new Error("Respuesta vac\xEDa al componer letra.");
    }
    const parsed = JSON.parse(raw);
    return {
      title: (parsed.title || fallbackTitle).slice(0, 80),
      lyrics: (parsed.lyrics || buildFallbackSpanishLyrics(brief)).slice(0, 4800),
      style: buildEnglishStylePrompt(brief, parsed.styleTags)
    };
  } catch {
    return {
      title: fallbackTitle,
      lyrics: buildFallbackSpanishLyrics(brief),
      style: buildEnglishStylePrompt(brief)
    };
  }
}
async function downloadAudioFromTrustedHttps(urlStr) {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== "https:") {
    throw new Error("La URL de audio devuelta por Kie.ai debe usar HTTPS.");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname.startsWith("10.") || hostname.startsWith("192.168.") || hostname === "169.254.169.254") {
    throw new Error("Destino de descarga de audio no permitido.");
  }
  const audioRes = await fetch(parsed.toString());
  if (!audioRes.ok) {
    throw new Error(
      `No se pudo descargar el audio generado desde Kie.ai (HTTP ${audioRes.status}).`
    );
  }
  const arr = await audioRes.arrayBuffer();
  if (arr.byteLength === 0) {
    throw new Error("Kie.ai devolvi\xF3 un archivo de audio vac\xEDo.");
  }
  return Buffer.from(arr);
}
function buildDetailedKieErrorMessage(action, httpStatus, rawText, parsedJson) {
  if (parsedJson) {
    const payload = {
      code: parsedJson.code ?? null,
      msg: parsedJson.msg ?? parsedJson.message ?? null,
      data: parsedJson.data ?? null
    };
    return `Kie.ai ${action} \u2014 HTTP ${httpStatus} \u2014 JSON: ${JSON.stringify(payload)}`;
  }
  return `Kie.ai ${action} \u2014 HTTP ${httpStatus} \u2014 Respuesta: ${rawText.slice(0, 600)}`;
}
async function submitKieCreateTask(createBody, apiKey) {
  const createRes = await fetch(KIE_JOBS_CREATE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(createBody)
  });
  const rawText = await createRes.text();
  let parsedJson = null;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    parsedJson = null;
  }
  const taskId = parsedJson && parsedJson.data && typeof parsedJson.data === "object" && typeof parsedJson.data.taskId === "string" && parsedJson.data.taskId.trim() ? parsedJson.data.taskId.trim() : null;
  return {
    httpStatus: createRes.status,
    rawText,
    parsedJson,
    taskId
  };
}
async function runKieMinimalTest() {
  const apiKey = getKieApiKey();
  const payload = {
    model: KIE_SERVICE_MODEL,
    input: {
      custom_mode: false,
      instrumental: false,
      model: KIE_INTERNAL_MUSIC_MODEL,
      prompt: MINIMAL_KIE_TEST_PAYLOAD.input.prompt
    }
  };
  const result = await submitKieCreateTask(payload, apiKey);
  const ok = result.httpStatus >= 200 && result.httpStatus < 300 && (result.parsedJson?.code === void 0 || result.parsedJson.code === 200) && Boolean(result.taskId);
  return {
    endpoint: KIE_JOBS_CREATE_URL,
    payload,
    httpStatus: result.httpStatus,
    ok,
    taskId: result.taskId,
    response: result.parsedJson ?? result.rawText
  };
}
function buildCustomModeCreateBody(params) {
  const inputPayload = {
    custom_mode: true,
    instrumental: false,
    model: KIE_INTERNAL_MUSIC_MODEL,
    title: params.title,
    style: params.style,
    lyrics: params.lyrics
  };
  if (params.voiceType === "femenina") {
    inputPayload.vocal_gender = "f";
  } else if (params.voiceType === "masculina") {
    inputPayload.vocal_gender = "m";
  }
  const body = {
    model: KIE_SERVICE_MODEL,
    input: inputPayload
  };
  if (params.callBackUrl && params.callBackUrl.startsWith("https://")) {
    body.callBackUrl = params.callBackUrl;
  }
  return body;
}
async function generateJingleWithKieAi(brief, callBackUrl) {
  const apiKey = getKieApiKey();
  const plan = await composeSpanishLyricsPlan(brief);
  let validatedStyle = validateAndClampStyle(plan.style, brief);
  if (!validatedStyle || validatedStyle.length > MAX_STYLE_LENGTH) {
    validatedStyle = truncateCleanly(validatedStyle || getGenreStyleTag(brief), MAX_STYLE_LENGTH);
  }
  const createBody = buildCustomModeCreateBody({
    title: plan.title,
    style: validatedStyle,
    lyrics: plan.lyrics,
    voiceType: brief.voiceType,
    callBackUrl
  });
  const submitResult = await submitKieCreateTask(createBody, apiKey);
  if (!submitResult.parsedJson || submitResult.httpStatus < 200 || submitResult.httpStatus >= 300 || submitResult.parsedJson.code !== void 0 && submitResult.parsedJson.code !== 200 || !submitResult.taskId) {
    const errMsg = buildDetailedKieErrorMessage(
      "createTask",
      submitResult.httpStatus,
      submitResult.rawText,
      submitResult.parsedJson
    );
    throw new KieApiError(
      errMsg,
      submitResult.httpStatus,
      submitResult.parsedJson ?? submitResult.rawText
    );
  }
  const taskId = submitResult.taskId;
  const maxAttempts = 60;
  let finalAudioUrl = null;
  let finalAudioId = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const cb = callbackResults.get(taskId);
    if (cb) {
      callbackResults.delete(taskId);
      if (cb.state === "fail") {
        throw new KieApiError(
          `Kie.ai callback fall\xF3 para taskId=${taskId}: ${JSON.stringify(cb)}`,
          500,
          cb
        );
      }
      if (cb.state === "success" && cb.audioUrl) {
        finalAudioUrl = cb.audioUrl;
        finalAudioId = cb.audioId ?? null;
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 4e3));
    const pollRes = await fetch(
      `${KIE_JOBS_RECORD_INFO_URL}?taskId=${encodeURIComponent(taskId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`
        }
      }
    );
    const rawPollText = await pollRes.text();
    let pollJson = null;
    try {
      pollJson = JSON.parse(rawPollText);
    } catch {
      if (!pollRes.ok) {
        throw new KieApiError(
          buildDetailedKieErrorMessage("recordInfo", pollRes.status, rawPollText, null),
          pollRes.status,
          rawPollText
        );
      }
      continue;
    }
    if (!pollRes.ok || pollJson.code !== void 0 && pollJson.code !== 200) {
      throw new KieApiError(
        buildDetailedKieErrorMessage(
          "recordInfo",
          pollRes.status,
          rawPollText,
          pollJson
        ),
        pollRes.status,
        pollJson
      );
    }
    const state = String(pollJson.data?.state || "").toLowerCase();
    if (state === "fail" || state === "failed") {
      throw new KieApiError(
        buildDetailedKieErrorMessage(
          "recordInfo",
          pollRes.status,
          rawPollText,
          pollJson
        ),
        pollRes.status,
        pollJson
      );
    }
    if (state === "success" || state === "succeeded") {
      const extracted = extractAudioResultFromResultJson(pollJson.data?.resultJson);
      if (!extracted) {
        throw new KieApiError(
          `Kie.ai recordInfo complet\xF3 la tarea (${taskId}) sin URL de audio \u2014 HTTP ${pollRes.status} \u2014 JSON: ${JSON.stringify({ code: pollJson.code ?? null, msg: pollJson.msg ?? null, data: pollJson.data ?? null })}`,
          pollRes.status,
          pollJson
        );
      }
      finalAudioUrl = extracted.audioUrl;
      finalAudioId = extracted.audioId;
      break;
    }
  }
  if (!finalAudioUrl) {
    throw new Error(
      `Kie.ai excedi\xF3 el tiempo de espera consultando recordInfo para la tarea ${taskId}.`
    );
  }
  const audioBuffer = await downloadAudioFromTrustedHttps(finalAudioUrl);
  const ext = finalAudioUrl.toLowerCase().includes(".wav") ? "wav" : "mp3";
  return {
    title: plan.title.slice(0, 150),
    lyrics: plan.lyrics.slice(0, 3900),
    audioBuffer,
    ext,
    taskId,
    audioId: finalAudioId
  };
}
async function tryGenerateKieMusicVideo(params) {
  if (!params.audioId || !isKieConfigured()) return null;
  const apiKey = getKieApiKey();
  try {
    const res = await fetch("https://api.kie.ai/api/v1/mp4/generate", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        taskId: params.taskId,
        audioId: params.audioId,
        author: params.brandName.slice(0, 50),
        domainName: "Jingle Studio AI"
      })
    });
    if (!res.ok) return null;
    const json = await res.json();
    const videoTaskId = json.data?.taskId;
    if (!videoTaskId || json.code !== void 0 && json.code !== 200) return null;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 4e3));
      const statusRes = await fetch(
        `https://api.kie.ai/api/v1/mp4/record-info?taskId=${encodeURIComponent(videoTaskId)}`,
        {
          headers: { Authorization: `Bearer ${apiKey}` }
        }
      );
      if (!statusRes.ok) continue;
      const statusJson = await statusRes.json();
      const flag = String(statusJson.data?.successFlag || "").toUpperCase();
      if (flag === "GENERATE_MP4_FAILED" || flag === "CREATE_TASK_FAILED") {
        return null;
      }
      const videoUrl = statusJson.data?.response?.videoUrl;
      if (flag === "SUCCESS" && typeof videoUrl === "string" && videoUrl.startsWith("https://")) {
        return await downloadAudioFromTrustedHttps(videoUrl);
      }
    }
    return null;
  } catch {
    return null;
  }
}

// server/openrouterVideo.ts
import { GoogleGenAI as GoogleGenAI3 } from "@google/genai";
var OPENROUTER_VIDEOS_URL = "https://openrouter.ai/api/v1/videos";
var DEFAULT_OPENROUTER_VIDEO_MODEL = "alibaba/happywan";
var OpenRouterVideoError = class extends Error {
  constructor(message, httpStatus, responseBody) {
    super(message);
    this.name = "OpenRouterVideoError";
    this.httpStatus = httpStatus;
    this.responseBody = responseBody;
  }
};
function isOpenRouterConfigured() {
  const key = process.env.OPENROUTER_API_KEY;
  return Boolean(key && key.trim() && key !== "MY_OPENROUTER_API_KEY");
}
function getOpenRouterVideoModel() {
  const configured = process.env.OPENROUTER_VIDEO_MODEL?.trim();
  return configured || DEFAULT_OPENROUTER_VIDEO_MODEL;
}
function getOpenRouterApiKey() {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key || !key.trim() || key === "MY_OPENROUTER_API_KEY") {
    throw new Error(
      "Falta configurar OPENROUTER_API_KEY en el archivo .env para generar videos con OpenRouter."
    );
  }
  return key.trim();
}
function assertSafeHttpsUrl(rawUrl, allowedHosts) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("La URL de OpenRouter debe usar HTTPS.");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname.startsWith("10.") || hostname.startsWith("192.168.") || hostname.startsWith("172.16.") || hostname === "169.254.169.254") {
    throw new Error("Host no permitido para descarga de video.");
  }
  if (allowedHosts && allowedHosts.length > 0) {
    const ok = allowedHosts.some(
      (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`)
    );
    if (!ok) {
      throw new Error(`Host inesperado en polling_url de OpenRouter: ${hostname}`);
    }
  }
  return parsed.toString();
}
function buildFallbackStoryboardPrompts(brief) {
  const moodVisualMap = {
    "Confianza y profesionalismo": "clean modern architectural lighting, confident smiling team, polished commercial look",
    "Alegr\xEDa y diversi\xF3n": "vibrant golden sunlight, joyful smiling customers, lively energetic camera movement",
    "Calidad y exclusividad": "luxury studio rim lighting, slow motion macro details, refined cinematic textures",
    "Ofertas y precios econ\xF3micos": "bright inviting retail space, colorful vibrant display, enthusiastic upbeat mood",
    "Innovaci\xF3n y modernidad": "sleek contemporary space with soft indigo and violet accent lighting, smooth gimbal shot",
    "Cercan\xEDa y familiaridad": "warm golden hour glow, welcoming friendly people, authentic candid smiles",
    "Energ\xEDa y entusiasmo": "dynamic rhythmic tracking shot, crisp high-contrast highlights, high commercial energy"
  };
  const visualMood = moodVisualMap[brief.mood] || "warm cinematic advertising lighting, smooth camera tracking";
  const desc = brief.businessDescription.slice(0, 180);
  return [
    {
      sceneId: "intro",
      titleEs: "Presentaci\xF3n impactante",
      timeWindow: "0-5 seg",
      prompt: `Dramatic opening commercial hook for ${brief.promoType} "${brief.brandName}". ${desc}. ${visualMood}, sweeping cinematic push-in shot, 4k photorealistic, no text, no logos, no watermarks.`
    },
    {
      sceneId: "showcase",
      titleEs: "Productos, servicios e identidad",
      timeWindow: "5-15 seg",
      prompt: `Detailed close-up showcase of signature products and services of ${brief.brandName} (${brief.promoType}). ${desc}. Rich tactile textures, happy customers experiencing the service, ${visualMood}, no overlaid text.`
    },
    {
      sceneId: "dynamic",
      titleEs: "Im\xE1genes din\xE1micas y ritmo",
      timeWindow: "15-30 seg",
      prompt: `Dynamic upbeat commercial montage scenes matching ${brief.musicStyle} music for ${brief.brandName}. Fast smooth camera orbit, vibrant lifestyle action, joyful atmosphere, ${visualMood}, 4k b-roll, no text.`
    },
    {
      sceneId: "closing",
      titleEs: "Cierre memorable de marca",
      timeWindow: "30-60 seg",
      prompt: `Aspirational wide closing commercial shot for ${brief.brandName}, warm glowing background with clean open center framing ideal for a final brand reveal, ${visualMood}, smooth pull-back, 4k, no text or logos.`
    }
  ];
}
async function composeStoryboardVideoPrompts(brief) {
  const fallback = buildFallbackStoryboardPrompts(brief);
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey || geminiKey === "MY_GEMINI_API_KEY") {
    return fallback;
  }
  try {
    const ai = new GoogleGenAI3({
      apiKey: geminiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const res = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      config: { responseMimeType: "application/json" },
      contents: `Design a 4-fragment commercial video storyboard in English for an AI text-to-video generator, tailored to this business:
- Type: ${brief.promoType}
- Brand: ${brief.brandName}
- Description: ${brief.businessDescription}
- Mood: ${brief.mood}
- Music Style: ${brief.musicStyle}

Return a JSON object with this exact shape:
{
  "intro": "Fragment 1 (0-5s impactful opening hook introducing the brand atmosphere, max 320 chars)",
  "showcase": "Fragment 2 (5-15s close-up products/services/craftsmanship & brand identity in action, max 320 chars)",
  "dynamic": "Fragment 3 (15-30s energetic dynamic lifestyle & rhythm shots matching the upbeat jingle, max 320 chars)",
  "closing": "Fragment 4 (30-60s warm aspirational closing scene with clean open center framing for logo & brand reveal, max 320 chars)"
}

Strict rules for ALL 4 prompts:
- Photorealistic 4k commercial b-roll with vivid lighting and camera movement.
- NEVER include text, words, letters, typography, logos, or watermarks inside the generated video scenes.`
    });
    const parsed = JSON.parse(res.text ?? "{}");
    const clean = (val, fb) => {
      if (typeof val !== "string") return fb;
      const trimmed = val.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
      return trimmed.length >= 25 ? trimmed.slice(0, 420) : fb;
    };
    return [
      { ...fallback[0], prompt: clean(parsed.intro, fallback[0].prompt) },
      { ...fallback[1], prompt: clean(parsed.showcase, fallback[1].prompt) },
      { ...fallback[2], prompt: clean(parsed.dynamic, fallback[2].prompt) },
      { ...fallback[3], prompt: clean(parsed.closing, fallback[3].prompt) }
    ];
  } catch {
    return fallback;
  }
}
async function submitOpenRouterVideoJob(params) {
  const headers = {
    Authorization: `Bearer ${params.apiKey}`,
    "Content-Type": "application/json",
    "X-Title": "Jingle Studio AI"
  };
  if (params.appUrl && params.appUrl.startsWith("http")) {
    headers["HTTP-Referer"] = params.appUrl;
  }
  const isHappyWan = params.model.toLowerCase().includes("happywan");
  const payloads = [
    {
      reason: "schema",
      body: {
        model: params.model,
        prompt: params.prompt,
        duration: params.duration ?? (isHappyWan ? 5 : 8),
        aspect_ratio: "16:9",
        resolution: "720p",
        generate_audio: false
      }
    },
    {
      reason: "budget",
      body: {
        model: params.model,
        prompt: params.prompt,
        duration: 4,
        aspect_ratio: "16:9",
        resolution: "480p",
        generate_audio: false
      }
    },
    {
      reason: "schema",
      body: {
        model: params.model,
        prompt: params.prompt,
        aspect_ratio: "16:9"
      }
    },
    {
      reason: "schema",
      body: {
        model: params.model,
        prompt: params.prompt
      }
    }
  ];
  let lastStatus = 500;
  let lastBody = null;
  for (let i = 0; i < payloads.length; i++) {
    const res = await fetch(OPENROUTER_VIDEOS_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(payloads[i].body)
    });
    lastStatus = res.status;
    const rawText = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
    lastBody = parsed ?? rawText;
    if (res.ok && parsed?.id) {
      const pollingUrl = parsed.polling_url ? assertSafeHttpsUrl(parsed.polling_url, ["openrouter.ai"]) : `${OPENROUTER_VIDEOS_URL}/${encodeURIComponent(parsed.id)}`;
      return {
        id: parsed.id,
        pollingUrl,
        httpStatus: res.status,
        rawJson: parsed
      };
    }
    if (res.status === 402 && i === 0) {
      continue;
    }
    if ((res.status === 400 || res.status === 422) && i < payloads.length - 1) {
      continue;
    }
    break;
  }
  throw new OpenRouterVideoError(
    `OpenRouter /api/v1/videos devolvi\xF3 HTTP ${lastStatus}: ${JSON.stringify(lastBody)}`,
    lastStatus,
    lastBody
  );
}
async function generateSingleOpenRouterScene(params) {
  const isHappyWanModel = params.model.toLowerCase().includes("happywan");
  const submitted = await submitOpenRouterVideoJob({
    apiKey: params.apiKey,
    model: params.model,
    prompt: params.scene.prompt,
    duration: isHappyWanModel ? 5 : 8,
    appUrl: params.appUrl
  });
  const maxAttempts = 48;
  let completedData = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise((r) => setTimeout(r, 5e3));
    const pollRes = await fetch(submitted.pollingUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${params.apiKey}`
      }
    });
    const rawPoll = await pollRes.text();
    let pollJson = null;
    try {
      pollJson = JSON.parse(rawPoll);
    } catch {
      if (!pollRes.ok) {
        throw new OpenRouterVideoError(
          `OpenRouter polling HTTP ${pollRes.status}: ${rawPoll.slice(0, 400)}`,
          pollRes.status,
          rawPoll
        );
      }
      continue;
    }
    if (!pollRes.ok) {
      throw new OpenRouterVideoError(
        `OpenRouter polling HTTP ${pollRes.status}: ${JSON.stringify(pollJson)}`,
        pollRes.status,
        pollJson
      );
    }
    const status = String(pollJson.status || "").toLowerCase();
    if (status === "completed" || status === "succeeded" || status === "success") {
      completedData = pollJson;
      break;
    }
    if (status === "failed" || status === "cancelled" || status === "expired") {
      throw new OpenRouterVideoError(
        `La generaci\xF3n de video en OpenRouter termin\xF3 con estado "${status}": ${JSON.stringify(pollJson)}`,
        502,
        pollJson
      );
    }
  }
  if (!completedData) {
    throw new OpenRouterVideoError(
      `OpenRouter excedi\xF3 el tiempo de espera generando el fragmento ${params.scene.sceneId} (jobId=${submitted.id}).`,
      504,
      { jobId: submitted.id }
    );
  }
  const contentUrl = `${OPENROUTER_VIDEOS_URL}/${encodeURIComponent(submitted.id)}/content?index=0`;
  let videoRes = await fetch(contentUrl, {
    headers: { Authorization: `Bearer ${params.apiKey}` }
  });
  const fallbackMediaUrl = Array.isArray(completedData.unsigned_urls) && completedData.unsigned_urls[0] || completedData.video_url || completedData.url || Array.isArray(completedData.output) && completedData.output[0]?.url || "";
  if (!videoRes.ok && fallbackMediaUrl) {
    const safeUnsigned = assertSafeHttpsUrl(fallbackMediaUrl);
    videoRes = await fetch(safeUnsigned, {
      headers: { Authorization: `Bearer ${params.apiKey}` }
    });
  }
  if (!videoRes.ok) {
    throw new OpenRouterVideoError(
      `No se pudo descargar el MP4 del fragmento ${params.scene.sceneId} desde OpenRouter (HTTP ${videoRes.status}).`,
      videoRes.status,
      completedData
    );
  }
  const arr = await videoRes.arrayBuffer();
  if (arr.byteLength === 0) {
    throw new OpenRouterVideoError(
      `OpenRouter devolvi\xF3 un archivo vac\xEDo para el fragmento ${params.scene.sceneId}.`,
      502,
      completedData
    );
  }
  return {
    sceneId: params.scene.sceneId,
    titleEs: params.scene.titleEs,
    videoBuffer: Buffer.from(arr),
    model: params.model,
    jobId: submitted.id
  };
}
async function generateStoryboardClipsWithOpenRouter(brief, appUrl) {
  const apiKey = getOpenRouterApiKey();
  const model = getOpenRouterVideoModel();
  const storyboard = await composeStoryboardVideoPrompts(brief);
  const clips = [];
  const warnings = [];
  const startedAt = Date.now();
  const SOFT_TIME_BUDGET_MS = 14e4;
  for (let i = 0; i < storyboard.length; i++) {
    if (clips.length >= 1 && Date.now() - startedAt > SOFT_TIME_BUDGET_MS) {
      break;
    }
    const scene = storyboard[i];
    try {
      const clip = await generateSingleOpenRouterScene({
        apiKey,
        model,
        scene,
        appUrl
      });
      clips.push(clip);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`${scene.sceneId}: ${msg}`);
      if (err instanceof OpenRouterVideoError && err.httpStatus === 402) {
        break;
      }
    }
  }
  if (clips.length === 0) {
    throw new OpenRouterVideoError(
      warnings[0] || "No se pudo generar ning\xFAn fragmento de video con OpenRouter.",
      502,
      { warnings }
    );
  }
  return { clips, model, warnings };
}
async function runOpenRouterVideoConnectionTest(appUrl) {
  const model = getOpenRouterVideoModel();
  if (!isOpenRouterConfigured()) {
    return {
      ok: false,
      configured: false,
      model,
      error: "Falta configurar OPENROUTER_API_KEY en el archivo .env."
    };
  }
  const apiKey = getOpenRouterApiKey();
  try {
    const submitted = await submitOpenRouterVideoJob({
      apiKey,
      model,
      prompt: "Warm golden morning sunlight over freshly baked artisan croissants in a cozy boutique bakery, cinematic slow motion commercial shot, no text",
      appUrl
    });
    return {
      ok: true,
      configured: true,
      model,
      httpStatus: submitted.httpStatus,
      jobId: submitted.id,
      pollingUrl: submitted.pollingUrl,
      response: submitted.rawJson
    };
  } catch (err) {
    if (err instanceof OpenRouterVideoError) {
      return {
        ok: false,
        configured: true,
        model,
        httpStatus: err.httpStatus,
        response: err.responseBody,
        error: err.message
      };
    }
    return {
      ok: false,
      configured: true,
      model,
      error: err instanceof Error ? err.message : "Error conectando con OpenRouter."
    };
  }
}

// server/videoProcessor.ts
import { execFile as execFile2 } from "node:child_process";
import fs4 from "node:fs";
import path4 from "node:path";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile2);
var VIDEO_PREVIEW_MAX_SECONDS = 40;
function resolveFontArg() {
  const candidates = [
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
  ];
  for (const p of candidates) {
    if (fs4.existsSync(p)) {
      return `fontfile=${p}:`;
    }
  }
  return "";
}
function resolveAssetPath(...segments) {
  const candidates = [
    path4.resolve(process.cwd(), "public", "assets", ...segments),
    path4.resolve(process.cwd(), "assets", ...segments),
    path4.resolve(process.cwd(), "dist", "assets", ...segments)
  ];
  for (const candidate of candidates) {
    if (fs4.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}
function escapeDrawtext(value) {
  return value.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/%/g, "\\%").replace(/[\r\n]+/g, " ").trim();
}
function buildStoryboardSlots(aiClipPaths, targetTotalSeconds) {
  const valid = aiClipPaths.filter((p) => fs4.existsSync(p));
  if (valid.length === 0) {
    throw new Error("No hay fragmentos de video disponibles para componer.");
  }
  const pick = (idx) => valid[Math.min(idx, valid.length - 1)];
  const intro = pick(0);
  const showcase = pick(1);
  const dynamic = pick(2);
  const closing = pick(valid.length - 1);
  const safeTarget = Math.max(20, targetTotalSeconds);
  const xfadeDur = 0.5;
  const rawPlan = [
    { clipPath: intro, weight: 0.13, variant: "normal", transition: "smoothleft" },
    { clipPath: showcase, weight: 0.16, variant: "normal", transition: "dissolve" },
    { clipPath: dynamic, weight: 0.16, variant: "normal", transition: "wipeleft" },
    { clipPath: showcase, weight: 0.14, variant: "closeup", transition: "slideright" },
    { clipPath: intro, weight: 0.12, variant: "mirror", transition: "dissolve" },
    { clipPath: dynamic, weight: 0.13, variant: "closeup", transition: "smoothleft" },
    { clipPath: closing, weight: 0.16, variant: "normal", transition: "fade" }
  ];
  const totalNeededWithoutOverlap = safeTarget + 1.5 + (rawPlan.length - 1) * xfadeDur;
  return rawPlan.map((item) => ({
    clipPath: item.clipPath,
    durationSec: Math.max(3.5, Math.round(totalNeededWithoutOverlap * item.weight * 10) / 10),
    variant: item.variant,
    transition: item.transition
  }));
}
async function composeCommercialVideoWithAiFragments(params) {
  const fullAudioDur = await getAudioDurationSeconds(params.fullMp3Path) || 45;
  const slots = buildStoryboardSlots(params.aiClipPaths, fullAudioDur);
  const outroDuration = Math.min(9.5, Math.max(6.5, fullAudioDur * 0.2));
  const outroStart = Math.max(6, Math.round((fullAudioDur - outroDuration) * 10) / 10);
  const outroExpr = outroStart.toFixed(1);
  const safeBrand = escapeDrawtext(params.brandName.slice(0, 40) || "Tu Marca");
  const safeSub = escapeDrawtext(
    (params.slogan || params.title || params.styleLabel).slice(0, 62)
  );
  const safeTagline = escapeDrawtext(
    (params.slogan || `${params.title} \xB7 ${params.styleLabel}`).slice(0, 66)
  );
  const logoPath = resolveAssetPath("aistudio", "file_0000000037d8820eb7d332a905a96370_f3653883.png");
  const hasLogo = fs4.existsSync(logoPath);
  const fontArg = resolveFontArg();
  const inputs = [];
  for (const slot of slots) {
    inputs.push("-stream_loop", "-1", "-t", String(slot.durationSec), "-i", slot.clipPath);
  }
  const audioIdx = slots.length;
  inputs.push("-i", params.fullMp3Path);
  let logoIdx = -1;
  if (hasLogo) {
    logoIdx = slots.length + 1;
    inputs.push("-i", logoPath);
  }
  const filterParts = [];
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const baseScale = "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720";
    let variantFilter = "";
    if (slot.variant === "closeup") {
      variantFilter = ",crop=iw*0.84:ih*0.84,scale=1280:720";
    } else if (slot.variant === "mirror") {
      variantFilter = ",hflip";
    }
    filterParts.push(
      `[${i}:v]${baseScale}${variantFilter},fps=24,format=yuv420p,setsar=1,setpts=PTS-STARTPTS[frag${i}]`
    );
  }
  const xfadeDur = 0.5;
  let currentStream = "[frag0]";
  let cumulativeDur = slots[0].durationSec;
  for (let i = 1; i < slots.length; i++) {
    const offset = Math.max(0.5, Math.round((cumulativeDur - xfadeDur) * 100) / 100);
    const outLabel = i === slots.length - 1 ? "[stitched]" : `[xf${i}]`;
    filterParts.push(
      `${currentStream}[frag${i}]xfade=transition=${slots[i].transition}:duration=${xfadeDur}:offset=${offset}${outLabel}`
    );
    currentStream = outLabel;
    cumulativeDur = cumulativeDur + slots[i].durationSec - xfadeDur;
  }
  filterParts.push(
    `[stitched]drawbox=enable='lt(t,${outroExpr})':x=0:y=ih-130:w=iw:h=130:color=#0B0D1F@0.72:t=fill,drawbox=enable='gte(t,${outroExpr})':x=0:y=0:w=iw:h=ih:color=#0B0D1F@0.62:t=fill[basebg]`
  );
  filterParts.push(
    `[${audioIdx}:a]showwaves=s=420x64:mode=cline:colors=#6366F1|#8B5CF6|#F8FAFF:rate=24,format=yuva420p[waves]`
  );
  filterParts.push(
    `[basebg][waves]overlay=W-w-36:H-96:enable='lt(t,${outroExpr})'[withwaves]`
  );
  let videoLabel = "[withwaves]";
  if (hasLogo && logoIdx >= 0) {
    filterParts.push(`[${logoIdx}:v]split=2[logoSmallSrc][logoBigSrc]`);
    filterParts.push("[logoSmallSrc]scale=135:-1[logoSmall]");
    filterParts.push("[logoBigSrc]scale=320:-1[logoBig]");
    filterParts.push(
      `${videoLabel}[logoSmall]overlay=32:26:enable='lt(t,${outroExpr})'[withLogoSmall]`
    );
    filterParts.push(
      `[withLogoSmall][logoBig]overlay=(W-w)/2:H*0.18:enable='gte(t,${outroExpr})'[withLogo]`
    );
    videoLabel = "[withLogo]";
  }
  const drawCommands = [
    // Acts 1-3 lower-third brand + subtitle
    `drawtext=${fontArg}enable='lt(t,${outroExpr})':text='${safeBrand}':fontcolor=#F8FAFF:fontsize=34:shadowcolor=#090B1A@0.9:shadowx=1:shadowy=2:x=38:y=h-100`,
    `drawtext=${fontArg}enable='lt(t,${outroExpr})':text='${safeSub}':fontcolor=#C4B5FD:fontsize=20:shadowcolor=#090B1A@0.9:shadowx=1:shadowy=1:x=38:y=h-54`,
    // Act 4 centered brand name & memorable closing tagline
    `drawtext=${fontArg}enable='gte(t,${outroExpr})':text='${safeBrand}':fontcolor=#F8FAFF:fontsize=56:shadowcolor=#090B1A@0.95:shadowx=2:shadowy=3:x=(w-text_w)/2:y=h*0.54`,
    `drawtext=${fontArg}enable='gte(t,${outroExpr})':text='${safeTagline}':fontcolor=#C4B5FD:fontsize=24:shadowcolor=#090B1A@0.9:shadowx=1:shadowy=2:x=(w-text_w)/2:y=h*0.66`
  ];
  filterParts.push(`${videoLabel}${drawCommands.join(",")}[v]`);
  await execFileAsync2(
    resolveFfmpegBin(),
    [
      "-y",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
      ...inputs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[v]",
      "-map",
      `${audioIdx}:a`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "44100",
      "-movflags",
      "+faststart",
      "-shortest",
      params.outputFullMp4Path
    ],
    { maxBuffer: 32 * 1024 * 1024 }
  );
  return getAudioDurationSeconds(params.outputFullMp4Path);
}
async function renderStudioCommercialVideo(params) {
  const fullAudioDur = await getAudioDurationSeconds(params.fullMp3Path) || 45;
  const outroDuration = Math.min(9.5, Math.max(6.5, fullAudioDur * 0.2));
  const outroStart = Math.max(6, Math.round((fullAudioDur - outroDuration) * 10) / 10);
  const outroExpr = outroStart.toFixed(1);
  const safeBrand = escapeDrawtext(params.brandName.slice(0, 42) || "Tu Marca");
  const safeTitle = escapeDrawtext(params.title.slice(0, 56) || "Jingle Original");
  const safeStyle = escapeDrawtext(params.styleLabel.slice(0, 38) || "Pop comercial");
  const safeSlogan = escapeDrawtext((params.slogan || params.title).slice(0, 64));
  const bgVideoPath = resolveAssetPath(
    "aistudio",
    "AaJnpYlQxXJ92cLNhMDmcw-AaJnpYlQe9MjRVojXcJQuw_9d4810a4.mp4"
  );
  const logoPath = resolveAssetPath(
    "aistudio",
    "file_0000000037d8820eb7d332a905a96370_f3653883.png"
  );
  const hasBgVideo = fs4.existsSync(bgVideoPath);
  const hasLogo = fs4.existsSync(logoPath);
  const fontArg = resolveFontArg();
  const inputs = [];
  if (hasBgVideo) {
    inputs.push("-stream_loop", "-1", "-i", bgVideoPath);
  } else {
    inputs.push("-f", "lavfi", "-i", "color=c=#111329:s=1280x720:r=24");
  }
  inputs.push("-i", params.fullMp3Path);
  if (hasLogo) {
    inputs.push("-i", logoPath);
  }
  const filterParts = [];
  if (hasBgVideo) {
    filterParts.push(
      `[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=brightness=0.14:contrast=1.18:saturation=1.45,drawbox=enable='gte(t,${outroExpr})':x=0:y=0:w=iw:h=ih:color=#0B0D1F@0.56:t=fill[bg]`
    );
  } else {
    filterParts.push("[0:v]format=yuv420p[bg]");
  }
  filterParts.push(
    "[1:a]showwaves=s=1120x150:mode=cline:colors=#6366F1|#8B5CF6|#F8FAFF:rate=24,format=yuva420p[waves]"
  );
  filterParts.push(
    `[bg][waves]overlay=(W-w)/2:H-205:enable='lt(t,${outroExpr})'[withwaves]`
  );
  let currentLabel = "[withwaves]";
  if (hasLogo) {
    filterParts.push("[2:v]scale=320:-1[logoBig]");
    filterParts.push(
      `${currentLabel}[logoBig]overlay=(W-w)/2:H*0.18:enable='gte(t,${outroExpr})'[withlogo]`
    );
    currentLabel = "[withlogo]";
  }
  const drawCommands = [
    `drawtext=${fontArg}enable='lt(t,${outroExpr})':text='${safeBrand}':fontcolor=#F8FAFF:fontsize=56:shadowcolor=#090B1A@0.9:shadowx=2:shadowy=3:x=(w-text_w)/2:y=160`,
    `drawtext=${fontArg}enable='lt(t,${outroExpr})':text='${safeTitle}':fontcolor=#E0E7FF:fontsize=28:shadowcolor=#090B1A@0.85:shadowx=1:shadowy=2:x=(w-text_w)/2:y=236`,
    `drawtext=${fontArg}enable='lt(t,${outroExpr})':text='${safeStyle}':fontcolor=#A78BFA:fontsize=22:shadowcolor=#090B1A@0.85:shadowx=1:shadowy=2:x=(w-text_w)/2:y=284`,
    `drawtext=${fontArg}enable='gte(t,${outroExpr})':text='${safeBrand}':fontcolor=#F8FAFF:fontsize=56:shadowcolor=#090B1A@0.95:shadowx=2:shadowy=3:x=(w-text_w)/2:y=h*0.54`,
    `drawtext=${fontArg}enable='gte(t,${outroExpr})':text='${safeSlogan}':fontcolor=#C4B5FD:fontsize=24:shadowcolor=#090B1A@0.9:shadowx=1:shadowy=2:x=(w-text_w)/2:y=h*0.66`
  ];
  filterParts.push(`${currentLabel}${drawCommands.join(",")}[v]`);
  await execFileAsync2(
    resolveFfmpegBin(),
    [
      "-y",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
      ...inputs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[v]",
      "-map",
      "1:a",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "44100",
      "-movflags",
      "+faststart",
      "-shortest",
      params.outputFullMp4Path
    ],
    { maxBuffer: 20 * 1024 * 1024 }
  );
  return getAudioDurationSeconds(params.outputFullMp4Path);
}
async function createCommercialDurationCut(params) {
  const fullDuration = await getAudioDurationSeconds(params.fullMp4Path);
  if (fullDuration <= 0 || fullDuration <= params.targetSeconds + 1.5) {
    const fadeStart = Math.max(0, Math.min(params.targetSeconds, fullDuration || params.targetSeconds) - 1.2).toFixed(2);
    await execFileAsync2(
      resolveFfmpegBin(),
      [
        "-y",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
        "-i",
        params.fullMp4Path,
        "-t",
        String(params.targetSeconds),
        "-af",
        `afade=t=out:st=${fadeStart}:d=1.2`,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        params.outputMp4Path
      ],
      { maxBuffer: 20 * 1024 * 1024 }
    );
    return getAudioDurationSeconds(params.outputMp4Path);
  }
  const tailDur = params.targetSeconds === 30 ? 8.5 : 7;
  const xfadeDur = 0.5;
  const headDur = params.targetSeconds - tailDur + xfadeDur;
  const tailStart = Math.max(headDur, fullDuration - tailDur);
  const fadeOutStart = Math.max(0, params.targetSeconds - 1.2).toFixed(2);
  const offset = (headDur - xfadeDur).toFixed(2);
  const filterComplex = [
    `[0:v]trim=0:${headDur.toFixed(2)},setpts=PTS-STARTPTS[vh]`,
    `[0:v]trim=${tailStart.toFixed(2)}:${fullDuration.toFixed(2)},setpts=PTS-STARTPTS[vt]`,
    `[vh][vt]xfade=transition=fade:duration=${xfadeDur}:offset=${offset}[v]`,
    `[0:a]atrim=0:${headDur.toFixed(2)},asetpts=PTS-STARTPTS[ah]`,
    `[0:a]atrim=${tailStart.toFixed(2)}:${fullDuration.toFixed(2)},asetpts=PTS-STARTPTS[at]`,
    `[ah][at]acrossfade=d=${xfadeDur},afade=t=out:st=${fadeOutStart}:d=1.2[a]`
  ].join(";");
  await execFileAsync2(
    resolveFfmpegBin(),
    [
      "-y",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
      "-i",
      params.fullMp4Path,
      "-filter_complex",
      filterComplex,
      "-map",
      "[v]",
      "-map",
      "[a]",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      params.outputMp4Path
    ],
    { maxBuffer: 20 * 1024 * 1024 }
  );
  return getAudioDurationSeconds(params.outputMp4Path);
}
async function createWatermarkedPreviewVideo(params) {
  const clampedMax = Math.max(
    10,
    Math.min(VIDEO_PREVIEW_MAX_SECONDS, Math.round(params.maxSeconds ?? VIDEO_PREVIEW_MAX_SECONDS))
  );
  const fullDuration = await getAudioDurationSeconds(params.fullMp4Path);
  const effectiveDuration = fullDuration > 0 ? Math.min(clampedMax, fullDuration) : clampedMax;
  const fadeStart = Math.max(0, effectiveDuration - 1.5).toFixed(2);
  const logoPath = resolveAssetPath(
    "aistudio",
    "file_0000000037d8820eb7d332a905a96370_f3653883.png"
  );
  const hasLogo = fs4.existsSync(logoPath);
  const fontArg = resolveFontArg();
  if (hasLogo) {
    const tileCoords = [
      { x: "W*0.16", y: "H*0.14" },
      { x: "(W-w)/2", y: "H*0.07" },
      { x: "W-w-W*0.08", y: "H*0.14" },
      { x: "W*0.07", y: "(H-h)/2" },
      { x: "W-w-W*0.07", y: "(H-h)/2" },
      { x: "W*0.12", y: "H-h-H*0.12" },
      { x: "(W-w)/2", y: "H-h-H*0.06" },
      { x: "W-w-W*0.10", y: "H-h-H*0.12" }
    ];
    const filterParts = [
      `[1:v]format=rgba,scale=190:-1,colorchannelmixer=aa=0.34,split=${tileCoords.length}${tileCoords.map((_, idx) => `[wt${idx}]`).join("")}`,
      "[1:v]format=rgba,scale=420:-1,colorchannelmixer=aa=0.45[wmCenter]"
    ];
    let cur = "[0:v]";
    for (let i = 0; i < tileCoords.length; i++) {
      const next = `[step${i}]`;
      filterParts.push(
        `${cur}[wt${i}]overlay=${tileCoords[i].x}:${tileCoords[i].y}:eof_action=repeat${next}`
      );
      cur = next;
    }
    const previewNote = escapeDrawtext("VISTA PREVIA 40S \xB7 SIN LICENCIA COMERCIAL");
    filterParts.push(
      `${cur}[wmCenter]overlay=(W-w)/2:(H-h)/2:eof_action=repeat,drawtext=${fontArg}text='${previewNote}':fontcolor=white@0.82:fontsize=h*0.026:box=1:boxcolor=#111329@0.65:boxborderw=8:x=(w-text_w)/2:y=h*0.64[v]`
    );
    await execFileAsync2(
      resolveFfmpegBin(),
      [
        "-y",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
        "-i",
        params.fullMp4Path,
        "-i",
        logoPath,
        "-t",
        String(clampedMax),
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        "[v]",
        "-map",
        "0:a",
        "-af",
        `afade=t=out:st=${fadeStart}:d=1.5`,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "24",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        params.previewMp4Path
      ],
      { maxBuffer: 20 * 1024 * 1024 }
    );
  } else {
    const wmText = escapeDrawtext("JINGLE STUDIO AI \xB7 VISTA PREVIA");
    const centerBanner = escapeDrawtext("VISTA PREVIA 40S \xB7 SIN LICENCIA COMERCIAL");
    const xPositions = ["w*0.03", "w*0.36", "w*0.69"];
    const yPositions = ["h*0.09", "h*0.31", "h*0.56", "h*0.79"];
    const wmDraws = [];
    for (let row = 0; row < yPositions.length; row++) {
      for (let col = 0; col < xPositions.length; col++) {
        const xExpr = row % 2 === 1 ? `${xPositions[col]}+w*0.02` : xPositions[col];
        wmDraws.push(
          `drawtext=${fontArg}text='${wmText}':fontcolor=white@0.32:fontsize=h*0.026:shadowcolor=black@0.45:shadowx=1:shadowy=1:x=${xExpr}:y=${yPositions[row]}`
        );
      }
    }
    wmDraws.push(
      `drawtext=${fontArg}text='${centerBanner}':fontcolor=white@0.82:fontsize=h*0.032:box=1:boxcolor=#111329@0.68:boxborderw=12:x=(w-text_w)/2:y=h*0.44`
    );
    await execFileAsync2(
      resolveFfmpegBin(),
      [
        "-y",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
        "-i",
        params.fullMp4Path,
        "-t",
        String(clampedMax),
        "-vf",
        wmDraws.join(","),
        "-af",
        `afade=t=out:st=${fadeStart}:d=1.5`,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "24",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        params.previewMp4Path
      ],
      { maxBuffer: 20 * 1024 * 1024 }
    );
  }
  const previewDur = await getAudioDurationSeconds(params.previewMp4Path);
  return previewDur || effectiveDuration;
}

// server/projectZip.ts
import { execFile as execFile3 } from "node:child_process";
import crypto2 from "node:crypto";
import fs5 from "node:fs";
import os from "node:os";
import path5 from "node:path";
import { promisify as promisify3 } from "node:util";
import { build as esbuild } from "esbuild";
var execFileAsync3 = promisify3(execFile3);
var EXPORT_DIR = path5.resolve(process.cwd(), "export");
var PROJECT_ZIP_PATH = path5.join(EXPORT_DIR, "jingle-studio-ai.zip");
var PROJECT_ZIP_TOKEN_PATH = path5.join(EXPORT_DIR, ".zip-token");
var ZIP_README_CONTENT = `JINGLE STUDIO AI \u2014 Proyecto minimalista en 2 HTML + .env (Render / Node)
=========================================================================

Contenido incluido:
- index.html        -> Plataforma completa de clientes en UN solo archivo HTML autocontenido.
- admin.html        -> Panel de administraci\xF3n APARTE en otro archivo HTML autocontenido.
- server.ts         -> Servidor completo autocontenido (NO requiere subcarpeta server/).
- .env              -> Archivo de claves listo para completar (OpenRouter, Kie.ai, Gemini, Webpay).
- assets/           -> Logo, video de fondo y audios de muestra.
- package.json      -> Dependencias (incluye ffmpeg-static y ffprobe para Render).

Despliegue en Render (o cualquier hosting Node):
1. Sube estos archivos a tu repositorio de GitHub.
2. En Render:
   - Build Command: yarn install (o npm install)
   - Start Command: yarn start (o npm start)
   - Environment Variables: pega las variables del archivo ".env" (con APP_URL="https://tu-app.onrender.com").
3. Agrega tu dominio (ej. tu-app.onrender.com) en Firebase Console -> Authentication -> Settings -> Authorized domains.
`;
var PYTHON_MINIMAL_ZIP_SCRIPT = `
import json, os, sys, zipfile

root = os.path.abspath(sys.argv[1])
out_zip = os.path.abspath(sys.argv[2])
readme_text = sys.argv[3]
bundled_server_path = os.path.abspath(sys.argv[4])

dist_index = os.path.join(root, 'dist', 'index.html')
dist_admin = os.path.join(root, 'dist', 'admin.html')
if not (os.path.exists(dist_index) and os.path.exists(dist_admin)):
    dist_index = os.path.join(root, 'index.html')
    dist_admin = os.path.join(root, 'admin.html')

assets_root = os.path.join(root, 'dist', 'assets')
if not os.path.isdir(assets_root):
    assets_root = os.path.join(root, 'public', 'assets')
if not os.path.isdir(assets_root):
    assets_root = os.path.join(root, 'assets')

env_template_path = os.path.join(root, '.env.example')
with open(env_template_path, 'r', encoding='utf-8') as f:
    env_template = f.read()

with open(os.path.join(root, 'package.json'), 'r', encoding='utf-8') as f:
    pkg = json.load(f)

minimal_pkg = {
    'name': 'jingle-studio-ai',
    'private': True,
    'version': '1.0.0',
    'type': 'module',
    'engines': {
        'node': '>=20',
    },
    'scripts': {
        'start': 'tsx server.ts',
        'dev': 'tsx server.ts',
    },
    'dependencies': {
        '@ffprobe-installer/ffprobe': '^2.1.2',
        '@google/genai': pkg['dependencies']['@google/genai'],
        'dotenv': pkg['dependencies']['dotenv'],
        'esbuild': pkg['devDependencies']['esbuild'],
        'express': pkg['dependencies']['express'],
        'ffmpeg-static': '^5.3.0',
        'firebase-admin': pkg['dependencies']['firebase-admin'],
        'transbank-sdk': pkg['dependencies']['transbank-sdk'],
        'tsx': pkg['devDependencies']['tsx'],
    },
}

os.makedirs(os.path.dirname(out_zip), exist_ok=True)
tmp_zip = out_zip + '.tmp'

with zipfile.ZipFile(tmp_zip, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    # 1. Exactamente 2 HTML autocontenidos
    zf.write(dist_index, arcname='jingle-studio-ai/index.html')
    zf.write(dist_admin, arcname='jingle-studio-ai/admin.html')

    # 2. Un archivo .env listo para llenar
    zf.writestr('jingle-studio-ai/.env', env_template)
    zf.writestr('jingle-studio-ai/.env.example', env_template)

    # 3. Assets est\xE1ticos (excluyendo capturas de depuraci\xF3n)
    if os.path.isdir(assets_root):
        for dirpath, _dirnames, filenames in os.walk(assets_root):
            for fname in sorted(filenames):
                if fname.startswith('Screenshot_'):
                    continue
                full = os.path.join(dirpath, fname)
                rel = os.path.relpath(full, assets_root)
                zf.write(full, arcname=os.path.join('jingle-studio-ai', 'assets', rel))

    # 4. Servidor \xFAnico autocontenido (todas las rutas y m\xF3dulos compilados en server.ts)
    zf.write(bundled_server_path, arcname='jingle-studio-ai/server.ts')

    for cfg in ('firebase-applet-config.json', 'firestore.rules', 'netlify.toml'):
        cfg_path = os.path.join(root, cfg)
        if os.path.exists(cfg_path):
            zf.write(cfg_path, arcname=os.path.join('jingle-studio-ai', cfg))

    zf.writestr('jingle-studio-ai/package.json', json.dumps(minimal_pkg, indent=2) + '\\n')
    zf.writestr('jingle-studio-ai/README.txt', readme_text)

os.replace(tmp_zip, out_zip)
`;
function getOrCreateProjectZipToken() {
  fs5.mkdirSync(EXPORT_DIR, { recursive: true });
  if (fs5.existsSync(PROJECT_ZIP_TOKEN_PATH)) {
    const existing = fs5.readFileSync(PROJECT_ZIP_TOKEN_PATH, "utf8").trim();
    if (/^[a-f0-9]{48,128}$/i.test(existing)) {
      return existing;
    }
  }
  const token = crypto2.randomBytes(24).toString("hex");
  fs5.writeFileSync(PROJECT_ZIP_TOKEN_PATH, `${token}
`, { encoding: "utf8", mode: 384 });
  return token;
}
async function buildProjectExportZip() {
  fs5.mkdirSync(EXPORT_DIR, { recursive: true });
  const serverEntry = path5.resolve(process.cwd(), "server.ts");
  const bundledServerTmp = path5.join(
    os.tmpdir(),
    `jingle_bundled_server_${crypto2.randomBytes(6).toString("hex")}.ts`
  );
  try {
    if (fs5.existsSync(path5.resolve(process.cwd(), "server"))) {
      await esbuild({
        entryPoints: [serverEntry],
        outfile: bundledServerTmp,
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node20",
        packages: "external",
        logLevel: "silent"
      });
    } else {
      fs5.copyFileSync(serverEntry, bundledServerTmp);
    }
    await execFileAsync3(
      "python3",
      [
        "-c",
        PYTHON_MINIMAL_ZIP_SCRIPT,
        process.cwd(),
        PROJECT_ZIP_PATH,
        ZIP_README_CONTENT,
        bundledServerTmp
      ],
      { timeout: 6e4 }
    );
  } finally {
    fs5.rmSync(bundledServerTmp, { force: true });
  }
  return PROJECT_ZIP_PATH;
}

// server/webpay.ts
import transbank from "transbank-sdk";
var {
  IntegrationApiKeys,
  IntegrationCommerceCodes,
  WebpayPlus
} = transbank;
function getWebpayTransactionClient() {
  const settings = getSettings();
  const useProd = (process.env.WEBPAY_ENV === "production" || settings.webpayEnvironment === "production") && Boolean(process.env.WEBPAY_COMMERCE_CODE) && Boolean(process.env.WEBPAY_API_KEY);
  if (useProd) {
    return {
      environment: "production",
      tx: WebpayPlus.Transaction.buildForProduction(
        process.env.WEBPAY_COMMERCE_CODE,
        process.env.WEBPAY_API_KEY
      )
    };
  }
  return {
    environment: "integration",
    tx: WebpayPlus.Transaction.buildForIntegration(
      IntegrationCommerceCodes.WEBPAY_PLUS,
      IntegrationApiKeys.WEBPAY
    )
  };
}
async function createWebpayTransaction(params) {
  const { tx, environment } = getWebpayTransactionClient();
  const result = await tx.create(
    params.buyOrder,
    params.sessionId,
    Math.round(params.amount),
    params.returnUrl
  );
  if (!result?.url || !result?.token) {
    throw new Error("Transbank Webpay Plus no devolvi\xF3 URL o token de transacci\xF3n.");
  }
  return {
    url: result.url,
    token: result.token,
    environment
  };
}
async function commitWebpayTransaction(token) {
  const { tx } = getWebpayTransactionClient();
  return await tx.commit(token);
}
async function getWebpayTransactionStatus(token) {
  const { tx } = getWebpayTransactionClient();
  return await tx.status(token);
}

// server.ts
var isProd = process.env.NODE_ENV === "production";
var PORT = process.env.RENDER === "true" || Boolean(process.env.RENDER_EXTERNAL_URL) || Boolean(process.env.RAILWAY_ENVIRONMENT) || isProd ? Number(process.env.PORT) || 3e3 : 3e3;
function getAppBaseUrl(req) {
  if (process.env.APP_URL && process.env.APP_URL !== "MY_APP_URL") {
    return process.env.APP_URL.replace(/\/+$/, "");
  }
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}
function streamMediaWithRanges(req, res, filePath, contentType = "audio/mpeg", downloadFilename) {
  if (!fs6.existsSync(filePath)) {
    console.warn("[jingle] archivo multimedia no encontrado:", filePath);
    res.status(404).json({ error: "Archivo multimedia no encontrado en el servidor." });
    return;
  }
  const stat = fs6.statSync(filePath);
  const fileSize = stat.size;
  if (downloadFilename) {
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${downloadFilename.replace(/[^a-zA-Z0-9._-]/g, "_")}"`
    );
  }
  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = Number.parseInt(parts[0], 10);
    const end = parts[1] ? Number.parseInt(parts[1], 10) : fileSize - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start >= fileSize || end >= fileSize) {
      res.status(416).setHeader("Content-Range", `bytes */${fileSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": contentType,
      "Cache-Control": "no-store"
    });
    fs6.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    "Content-Length": fileSize,
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store"
  });
  fs6.createReadStream(filePath).pipe(res);
}
var pendingVideoBackfills = /* @__PURE__ */ new Map();
async function ensureVideoFilesForSong(song) {
  const existing = pendingVideoBackfills.get(song.id);
  if (existing) return existing;
  const fullVideoFilename = song.fullVideoFilename || `${song.id}_full.mp4`;
  const previewVideoFilename = song.previewVideoFilename || `${song.id}_preview.mp4`;
  const fullAudioPath = resolveSafeAudioPath(FULL_AUDIO_DIR, song.fullFilename);
  const fullVideoPath = resolveSafeAudioPath(FULL_AUDIO_DIR, fullVideoFilename);
  const previewVideoPath = resolveSafeAudioPath(PREVIEW_AUDIO_DIR, previewVideoFilename);
  const hasFull = fs6.existsSync(fullVideoPath);
  const hasPreview = fs6.existsSync(previewVideoPath);
  if (hasFull && hasPreview && song.fullVideoFilename && song.previewVideoFilename) {
    return song;
  }
  if (!fs6.existsSync(fullAudioPath)) {
    throw new Error("Archivo de audio fuente no encontrado para construir el video.");
  }
  const job = (async () => {
    if (!fs6.existsSync(fullVideoPath)) {
      await renderStudioCommercialVideo({
        fullMp3Path: fullAudioPath,
        outputFullMp4Path: fullVideoPath,
        brandName: song.brandName,
        title: song.title,
        styleLabel: song.musicStyle
      });
    }
    let videoPreviewDuration = song.videoPreviewDuration || VIDEO_PREVIEW_MAX_SECONDS;
    if (!fs6.existsSync(previewVideoPath)) {
      videoPreviewDuration = await createWatermarkedPreviewVideo({
        fullMp4Path: fullVideoPath,
        previewMp4Path: previewVideoPath,
        maxSeconds: VIDEO_PREVIEW_MAX_SECONDS
      });
    }
    const updated = {
      ...song,
      fullVideoFilename,
      previewVideoFilename,
      videoPreviewDuration
    };
    saveSongRecord(updated);
    return updated;
  })();
  pendingVideoBackfills.set(song.id, job);
  try {
    return await job;
  } finally {
    pendingVideoBackfills.delete(song.id);
  }
}
process.on("unhandledRejection", (reason) => {
  console.error("[jingle] unhandledRejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[jingle] uncaughtException:", err);
});
async function startServer() {
  await ensureShowcaseSampleFiles();
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true }));
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "jingle-studio-ai",
      openrouterVideoConfigured: isOpenRouterConfigured(),
      openrouterVideoModel: getOpenRouterVideoModel()
    });
  });
  app.get("/api/settings/public", (_req, res) => {
    const s = getSettings();
    res.json({
      priceClp: s.priceClp,
      salesEnabled: s.salesEnabled,
      discountPercent: s.discountPercent,
      previewDurationSeconds: s.previewDurationSeconds,
      unlockHeadline: s.unlockHeadline,
      unlockDescription: s.unlockDescription,
      musicProvider: s.musicProvider,
      webpayEnvironment: s.webpayEnvironment
    });
  });
  const generateJobs = new Map();
  const cleanupGenerateJobs = () => {
    const limit = Date.now() - 60 * 60 * 1e3;
    for (const [id, job] of generateJobs) {
      if (job.createdAt < limit) generateJobs.delete(id);
    }
  };
  const generateJingleHandler = async (req, res) => {
    try {
      const uid = req.authUser?.uid;
      if (!uid) {
        res.status(401).json({ error: "Usuario no autenticado." });
        return;
      }
      const body = req.body;
      const brandName = String(body.brandName || "").trim();
      const businessDescription = String(body.businessDescription || "").trim();
      const promoType = String(body.promoType || "").trim();
      const musicStyle = String(body.musicStyle || "").trim();
      const mood = String(body.mood || "").trim();
      if (!brandName || !businessDescription || !promoType || !musicStyle || !mood) {
        res.status(400).json({
          error: "Completa las 4 preguntas del generador antes de crear tu jingle."
        });
        return;
      }
      const voiceRaw = String(body.voiceType || "automatica");
      const voiceType = voiceRaw === "femenina" || voiceRaw === "masculina" || voiceRaw === "duo" || voiceRaw === "automatica" ? voiceRaw : "automatica";
      const brief = {
        promoType: promoType.slice(0, 80),
        brandName: brandName.slice(0, 120),
        slogan: String(body.slogan || "").trim().slice(0, 180),
        businessDescription: businessDescription.slice(0, 800),
        musicStyle: musicStyle.slice(0, 80),
        customStyle: String(body.customStyle || "").trim().slice(0, 80),
        mood: mood.slice(0, 80),
        keyPhrases: String(body.keyPhrases || "").trim().slice(0, 600),
        voiceType
      };
      const settings = getSettings();
      const useLyria = settings.musicProvider.toLowerCase().includes("lyria");
      const appBaseUrl = getAppBaseUrl(req);
      const musicPromise = useLyria ? generateOriginalJingleMusic(brief) : generateJingleWithKieAi(
        brief,
        `${appBaseUrl}/api/jingles/kie-callback`
      );
      const openrouterConfigured = isOpenRouterConfigured();
      const openrouterVideoPromise = openrouterConfigured ? generateStoryboardClipsWithOpenRouter(brief, appBaseUrl) : Promise.resolve(null);
      const [musicSettled, openrouterSettled] = await Promise.allSettled([
        musicPromise,
        openrouterVideoPromise
      ]);
      if (musicSettled.status === "rejected") {
        throw musicSettled.reason;
      }
      const generated = musicSettled.value;
      const openrouterStoryboard = openrouterSettled.status === "fulfilled" ? openrouterSettled.value : null;
      const openrouterErrorMsg = !openrouterConfigured ? "OPENROUTER_API_KEY no est\xE1 configurada en .env (se us\xF3 video de estudio alternativo)." : openrouterSettled.status === "rejected" ? openrouterSettled.reason instanceof Error ? openrouterSettled.reason.message : "Error generando video con OpenRouter" : openrouterStoryboard && openrouterStoryboard.warnings.length > 0 ? openrouterStoryboard.warnings[0] : null;
      if (openrouterErrorMsg) {
        console.warn("[OpenRouter Video]", openrouterErrorMsg);
      }
      const songId = `jng_${crypto3.randomBytes(10).toString("hex")}`;
      const fullFilename = `${songId}_full.mp3`;
      const previewFilename = `${songId}_preview.mp3`;
      const fullVideoFilename = `${songId}_full.mp4`;
      const previewVideoFilename = `${songId}_preview.mp4`;
      const fullPath = resolveSafeAudioPath(FULL_AUDIO_DIR, fullFilename);
      const previewPath = resolveSafeAudioPath(PREVIEW_AUDIO_DIR, previewFilename);
      const fullVideoPath = resolveSafeAudioPath(FULL_AUDIO_DIR, fullVideoFilename);
      const previewVideoPath = resolveSafeAudioPath(PREVIEW_AUDIO_DIR, previewVideoFilename);
      await convertAudioBufferToMp3(generated.audioBuffer, generated.ext, fullPath);
      const { fullDuration, previewDuration } = await createTruncatedPreviewMp3(
        fullPath,
        previewPath,
        settings.previewDurationSeconds
      );
      const styleDisplay = brief.musicStyle === "Otro estilo" && brief.customStyle ? brief.customStyle : brief.musicStyle;
      let videoSource = "studio-render";
      const videoModel = openrouterStoryboard?.model || getOpenRouterVideoModel();
      const videoFragmentsCount = openrouterStoryboard?.clips.length ?? 0;
      if (openrouterStoryboard && openrouterStoryboard.clips.length > 0) {
        const tmpClipPaths = [];
        try {
          for (const clip of openrouterStoryboard.clips) {
            const tmpClipPath = path6.join(
              os2.tmpdir(),
              `openrouter_${songId}_${clip.sceneId}_${crypto3.randomBytes(4).toString("hex")}.mp4`
            );
            fs6.writeFileSync(tmpClipPath, clip.videoBuffer);
            tmpClipPaths.push(tmpClipPath);
          }
          await composeCommercialVideoWithAiFragments({
            aiClipPaths: tmpClipPaths,
            fullMp3Path: fullPath,
            outputFullMp4Path: fullVideoPath,
            brandName: brief.brandName,
            title: generated.title,
            styleLabel: styleDisplay,
            slogan: brief.slogan
          });
          videoSource = "openrouter";
        } finally {
          for (const p of tmpClipPaths) {
            fs6.rmSync(p, { force: true });
          }
        }
      } else {
        let kieVideoBuffer = null;
        if (!useLyria && "taskId" in generated && "audioId" in generated && generated.audioId) {
          kieVideoBuffer = await tryGenerateKieMusicVideo({
            taskId: generated.taskId,
            audioId: generated.audioId,
            brandName: brief.brandName
          });
        }
        if (kieVideoBuffer && kieVideoBuffer.byteLength > 0) {
          fs6.writeFileSync(fullVideoPath, kieVideoBuffer);
          videoSource = "kie-mp4";
        } else {
          await renderStudioCommercialVideo({
            fullMp3Path: fullPath,
            outputFullMp4Path: fullVideoPath,
            brandName: brief.brandName,
            title: generated.title,
            styleLabel: styleDisplay,
            slogan: brief.slogan
          });
          videoSource = "studio-render";
        }
      }
      const videoPreviewDuration = await createWatermarkedPreviewVideo({
        fullMp4Path: fullVideoPath,
        previewMp4Path: previewVideoPath,
        maxSeconds: VIDEO_PREVIEW_MAX_SECONDS
      });
      const createdAt = (/* @__PURE__ */ new Date()).toISOString();
      saveSongRecord({
        id: songId,
        userId: uid,
        brandName: brief.brandName,
        title: generated.title,
        musicStyle: styleDisplay,
        voiceType: brief.voiceType,
        fullFilename,
        previewFilename,
        fullVideoFilename,
        previewVideoFilename,
        fullDuration,
        previewDuration,
        videoPreviewDuration,
        videoSource,
        videoModel,
        videoFragmentsCount,
        videoWarning: openrouterErrorMsg,
        isUnlocked: false,
        unlockedOrderId: null,
        unlockedAt: null,
        createdAt
      });
      res.json({
        songId,
        title: generated.title,
        lyrics: generated.lyrics,
        previewDuration,
        fullDuration,
        hasVideo: true,
        videoPreviewDuration,
        videoSource,
        videoModel,
        videoFragmentsCount,
        ...openrouterErrorMsg ? { videoWarning: openrouterErrorMsg } : {},
        previewUrl: `/api/audio/preview/${songId}`,
        videoPreviewUrl: `/api/video/preview/${songId}`
      });
    } catch (err) {
      if (err instanceof KieApiError) {
        const status2 = err.httpStatus >= 400 && err.httpStatus < 600 ? err.httpStatus : 502;
        res.status(status2).json({
          error: err.message,
          kieHttpStatus: err.httpStatus,
          kieResponse: err.responseBody
        });
        return;
      }
      const msg = err instanceof Error ? err.message : "Error generando el jingle con IA.";
      const status = msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY") ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  };
  app.post("/api/jingles/generate", requireAuth, (req, res) => {
    cleanupGenerateJobs();
    const uid = req.authUser?.uid;
    if (!uid) {
      res.status(401).json({ error: "Usuario no autenticado." });
      return;
    }
    const jobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const job = { id: jobId, userId: uid, status: "running", createdAt: Date.now(), result: null, error: null, extra: null };
    generateJobs.set(jobId, job);
    res.status(202).json({ jobId, status: "running" });
    const memTimer = setInterval(() => {
      console.log(`[jingle] ${jobId} trabajando... memoria ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
    }, 15e3);
    const shim = {
      code: 200,
      setTimeout() {
      },
      status(code) {
        this.code = code;
        return this;
      },
      json(body) {
        if (this.code >= 200 && this.code < 300) {
          job.status = "done";
          job.result = body;
        } else {
          job.status = "error";
          job.error = body && body.error ? String(body.error) : "Error generando el jingle con IA.";
          job.extra = body;
        }
        return this;
      }
    };
    Promise.resolve(generateJingleHandler(req, shim)).catch((err) => {
      job.status = "error";
      job.error = err instanceof Error ? err.message : "Error generando el jingle con IA.";
    }).finally(() => {
      clearInterval(memTimer);
      console.log(`[jingle] ${jobId} termin\u00f3 con estado ${job.status}${job.error ? ": " + job.error : ""}`);
      if (job.status === "running") {
        job.status = "error";
        job.error = "El proceso terminó sin resultado.";
      }
    });
  });
  app.get("/api/jingles/jobs/:jobId", requireAuth, (req, res) => {
    const job = generateJobs.get(String(req.params.jobId || ""));
    if (!job) {
      res.status(404).json({ error: "El proceso ya no existe (el servidor pudo reiniciarse). Intenta generar de nuevo." });
      return;
    }
    if (job.userId !== req.authUser?.uid) {
      res.status(403).json({ error: "No autorizado." });
      return;
    }
    if (job.status === "done") {
      res.json({ status: "done", result: job.result });
    } else if (job.status === "error") {
      res.json({ status: "error", error: job.error });
    } else {
      res.json({ status: "running" });
    }
  });
  app.post("/api/jingles/kie-callback", (req, res) => {
    try {
      recordKieCallback(req.body);
      res.status(200).json({ received: true });
    } catch {
      res.status(200).json({ received: false });
    }
  });
  app.get("/api/audio/preview/:songId", (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "Vista previa no encontrada." });
        return;
      }
      const previewPath = resolveSafeAudioPath(PREVIEW_AUDIO_DIR, song.previewFilename);
      streamMediaWithRanges(req, res, previewPath, "audio/mpeg");
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.get("/api/video/info/:songId", (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "Jingle no encontrado." });
        return;
      }
      res.json({
        songId: song.id,
        videoSource: song.videoSource || "studio-render",
        videoModel: song.videoModel || getOpenRouterVideoModel(),
        videoFragmentsCount: song.videoFragmentsCount ?? 0,
        videoWarning: song.videoWarning || (!isOpenRouterConfigured() && (song.videoSource || "studio-render") === "studio-render" ? "OPENROUTER_API_KEY no est\xE1 configurada en .env (video generado con escena de estudio alternativa)." : null),
        openrouterVideoConfigured: isOpenRouterConfigured()
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.get("/api/video/preview/:songId", async (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        console.warn("[jingle] vista previa de video: jingle no existe en el servidor:", songId);
        res.status(404).json({ error: "Vista previa de video no encontrada." });
        return;
      }
      const ensured = await ensureVideoFilesForSong(song);
      const previewVideoPath = resolveSafeAudioPath(
        PREVIEW_AUDIO_DIR,
        ensured.previewVideoFilename || `${songId}_preview.mp4`
      );
      streamMediaWithRanges(req, res, previewVideoPath, "video/mp4");
    } catch (err) {
      console.error("[jingle] error en vista previa de video:", err);
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.get("/api/audio/full/:songId", requireAuth, (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "Jingle no encontrado." });
        return;
      }
      const isOwner = song.userId === req.authUser?.uid;
      if (!isOwner && !isVerifiedAdmin(req.authUser)) {
        res.status(403).json({ error: "No tienes permiso para acceder a este audio." });
        return;
      }
      if (!song.isUnlocked && !isVerifiedAdmin(req.authUser)) {
        res.status(402).json({
          error: "Este jingle a\xFAn no ha sido desbloqueado mediante pago verificado en Webpay."
        });
        return;
      }
      const fullPath = resolveSafeAudioPath(FULL_AUDIO_DIR, song.fullFilename);
      streamMediaWithRanges(req, res, fullPath, "audio/mpeg");
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.get("/api/video/full/:songId", requireAuth, async (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "Video completo no encontrado." });
        return;
      }
      const isOwner = song.userId === req.authUser?.uid;
      if (!isOwner && !isVerifiedAdmin(req.authUser)) {
        res.status(403).json({ error: "No tienes permiso para acceder a este video." });
        return;
      }
      if (!song.isUnlocked && !isVerifiedAdmin(req.authUser)) {
        res.status(402).json({
          error: "Este video a\xFAn no ha sido desbloqueado mediante pago verificado en Webpay."
        });
        return;
      }
      const ensured = await ensureVideoFilesForSong(song);
      const fullVideoPath = resolveSafeAudioPath(
        FULL_AUDIO_DIR,
        ensured.fullVideoFilename || `${songId}_full.mp4`
      );
      streamMediaWithRanges(req, res, fullVideoPath, "video/mp4");
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.get("/api/audio/download/:songId", requireAuth, (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "Jingle no encontrado." });
        return;
      }
      const isOwner = song.userId === req.authUser?.uid;
      if (!isOwner && !isVerifiedAdmin(req.authUser)) {
        res.status(403).json({ error: "No tienes permiso para descargar este archivo." });
        return;
      }
      if (!song.isUnlocked && !isVerifiedAdmin(req.authUser)) {
        res.status(402).json({
          error: "Debes completar el pago verificado para descargar el MP3 completo."
        });
        return;
      }
      const fullPath = resolveSafeAudioPath(FULL_AUDIO_DIR, song.fullFilename);
      const filename = `${song.brandName}_${song.title}.mp3`;
      streamMediaWithRanges(req, res, fullPath, "audio/mpeg", filename);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.get("/api/video/download/:songId", requireAuth, async (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "Video completo no encontrado." });
        return;
      }
      const isOwner = song.userId === req.authUser?.uid;
      if (!isOwner && !isVerifiedAdmin(req.authUser)) {
        res.status(403).json({ error: "No tienes permiso para descargar este video." });
        return;
      }
      if (!song.isUnlocked && !isVerifiedAdmin(req.authUser)) {
        res.status(402).json({
          error: "Debes completar el pago verificado para descargar el video MP4 completo sin marca de agua."
        });
        return;
      }
      const ensured = await ensureVideoFilesForSong(song);
      const fullVideoPath = resolveSafeAudioPath(
        FULL_AUDIO_DIR,
        ensured.fullVideoFilename || `${songId}_full.mp4`
      );
      const variantRaw = String(req.query.variant || "full");
      const variant = variantRaw === "commercial30" || variantRaw === "social20" ? variantRaw : "full";
      let targetPath = fullVideoPath;
      let suffix = "completo";
      if (variant === "commercial30") {
        targetPath = resolveSafeAudioPath(FULL_AUDIO_DIR, `${songId}_commercial30.mp4`);
        if (!fs6.existsSync(targetPath)) {
          await createCommercialDurationCut({
            fullMp4Path: fullVideoPath,
            outputMp4Path: targetPath,
            targetSeconds: 30
          });
        }
        suffix = "comercial_30s";
      } else if (variant === "social20") {
        targetPath = resolveSafeAudioPath(FULL_AUDIO_DIR, `${songId}_social20.mp4`);
        if (!fs6.existsSync(targetPath)) {
          await createCommercialDurationCut({
            fullMp4Path: fullVideoPath,
            outputMp4Path: targetPath,
            targetSeconds: 20
          });
        }
        suffix = "redes_20s";
      }
      const filename = `${song.brandName}_${song.title}_${suffix}.mp4`;
      streamMediaWithRanges(req, res, targetPath, "video/mp4", filename);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.post("/api/payments/webpay/create", requireAuth, async (req, res) => {
    try {
      const uid = req.authUser?.uid;
      if (!uid) {
        res.status(401).json({ error: "Debes iniciar sesi\xF3n para comprar." });
        return;
      }
      const settings = getSettings();
      if (!settings.salesEnabled) {
        res.status(403).json({ error: "Las ventas est\xE1n pausadas temporalmente por el administrador." });
        return;
      }
      const songId = sanitizeId(String(req.body?.songId || ""));
      const promoCodeInput = String(req.body?.promotionCode || "").trim().slice(0, 40);
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "El jingle seleccionado no existe en el servidor." });
        return;
      }
      if (song.userId !== uid && !isVerifiedAdmin(req.authUser)) {
        res.status(403).json({ error: "Solo el propietario del jingle puede comprarlo." });
        return;
      }
      if (song.isUnlocked) {
        res.status(400).json({ error: "Este jingle ya se encuentra desbloqueado." });
        return;
      }
      let discountApplied = settings.discountPercent;
      let appliedCode = "";
      if (promoCodeInput) {
        const promo = findActivePromotion(promoCodeInput);
        if (!promo) {
          res.status(400).json({ error: "El c\xF3digo promocional ingresado no es v\xE1lido o est\xE1 inactivo." });
          return;
        }
        discountApplied = Math.max(discountApplied, promo.discountPercent);
        appliedCode = promo.code;
      }
      const finalAmount = Math.max(
        50,
        Math.round(settings.priceClp * (1 - discountApplied / 100))
      );
      const orderId = `ord_${crypto3.randomBytes(8).toString("hex")}`;
      const buyOrder = `JSA-${Date.now().toString(36).toUpperCase()}-${crypto3.randomBytes(2).toString("hex").toUpperCase()}`.slice(0, 26);
      const sessionId = `usr_${uid.slice(0, 20)}`;
      const returnUrl = `${getAppBaseUrl(req)}/api/payments/webpay/return`;
      const webpay = await createWebpayTransaction({
        buyOrder,
        sessionId,
        amount: finalAmount,
        returnUrl
      });
      const now = (/* @__PURE__ */ new Date()).toISOString();
      saveOrderRecord({
        id: orderId,
        buyOrder,
        userId: uid,
        songId: song.id,
        brandName: song.brandName,
        songTitle: song.title,
        amount: finalAmount,
        discountApplied,
        promotionCode: appliedCode,
        status: "pending",
        webpayToken: webpay.token,
        webpayUrl: webpay.url,
        authorizationCode: null,
        cardLast4: null,
        paymentTypeCode: null,
        receiptSignature: null,
        createdAt: now,
        updatedAt: now
      });
      res.json({
        orderId,
        buyOrder,
        amount: finalAmount,
        discountApplied,
        promotionCode: appliedCode,
        webpayUrl: webpay.url,
        webpayToken: webpay.token,
        environment: webpay.environment
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "No se pudo iniciar la transacci\xF3n con Webpay Plus."
      });
    }
  });
  const handleWebpayReturn = async (req, res) => {
    const tokenWs = String(req.body?.token_ws || req.query?.token_ws || "").trim();
    const tbkToken = String(req.body?.TBK_TOKEN || req.query?.TBK_TOKEN || "").trim();
    const tbkOrdenCompra = String(req.body?.TBK_ORDEN_COMPRA || req.query?.TBK_ORDEN_COMPRA || "").trim();
    try {
      if (!tokenWs && tbkToken) {
        const cancelledOrder = findOrderByToken(tbkToken) || (tbkOrdenCompra ? findOrderByBuyOrder(tbkOrdenCompra) : null);
        if (cancelledOrder) {
          markOrderStatus(cancelledOrder.id, "cancelled");
          res.redirect(
            `/?paymentStatus=cancelled&orderId=${encodeURIComponent(cancelledOrder.id)}&songId=${encodeURIComponent(cancelledOrder.songId)}`
          );
          return;
        }
        res.redirect("/?paymentStatus=cancelled");
        return;
      }
      if (!tokenWs) {
        res.redirect("/?paymentStatus=error&reason=missing_token");
        return;
      }
      const existingOrder = findOrderByToken(tokenWs);
      if (!existingOrder) {
        res.redirect("/?paymentStatus=error&reason=order_not_found");
        return;
      }
      if (existingOrder.status === "paid") {
        res.redirect(
          `/?paymentStatus=success&orderId=${encodeURIComponent(existingOrder.id)}&songId=${encodeURIComponent(existingOrder.songId)}`
        );
        return;
      }
      const commitResult = await commitWebpayTransaction(tokenWs);
      const isAuthorized = commitResult.response_code === 0 && commitResult.status === "AUTHORIZED";
      if (isAuthorized) {
        const authCode = commitResult.authorization_code || "AUTH";
        const cardLast4 = commitResult.card_detail?.card_number || "";
        const paymentTypeCode = commitResult.payment_type_code || "";
        const { order } = markOrderPaidAndUnlockSong({
          orderId: existingOrder.id,
          authorizationCode: authCode,
          cardLast4,
          paymentTypeCode
        });
        res.redirect(
          `/?paymentStatus=success&orderId=${encodeURIComponent(order.id)}&songId=${encodeURIComponent(order.songId)}`
        );
        return;
      }
      markOrderStatus(existingOrder.id, "failed");
      res.redirect(
        `/?paymentStatus=rejected&orderId=${encodeURIComponent(existingOrder.id)}&songId=${encodeURIComponent(existingOrder.songId)}`
      );
    } catch {
      res.redirect("/?paymentStatus=error&reason=commit_failed");
    }
  };
  app.post("/api/payments/webpay/return", handleWebpayReturn);
  app.get("/api/payments/webpay/return", handleWebpayReturn);
  app.get("/api/payments/webpay/status/:orderId", requireAuth, async (req, res) => {
    try {
      const orderId = sanitizeId(String(req.params.orderId || ""));
      let order = getOrderRecord(orderId);
      if (!order) {
        res.status(404).json({ error: "Orden no encontrada." });
        return;
      }
      if (order.userId !== req.authUser?.uid && !isVerifiedAdmin(req.authUser)) {
        res.status(403).json({ error: "No autorizado para consultar esta orden." });
        return;
      }
      let liveTransbankStatus = null;
      if (order.webpayToken && order.status === "pending") {
        try {
          const tbkStatus = await getWebpayTransactionStatus(order.webpayToken);
          liveTransbankStatus = tbkStatus;
          if (tbkStatus.response_code === 0 && tbkStatus.status === "AUTHORIZED") {
            const committed = markOrderPaidAndUnlockSong({
              orderId: order.id,
              authorizationCode: tbkStatus.authorization_code || "AUTH",
              cardLast4: tbkStatus.card_detail?.card_number || "",
              paymentTypeCode: tbkStatus.payment_type_code || ""
            });
            order = committed.order;
          }
        } catch {
        }
      }
      const song = getSongRecord(order.songId);
      res.json({
        order,
        songUnlocked: Boolean(song?.isUnlocked),
        liveTransbankStatus
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Error consultando orden" });
    }
  });
  app.get("/api/jingles/:songId/status", requireAuth, (req, res) => {
    try {
      const songId = sanitizeId(String(req.params.songId || ""));
      const song = getSongRecord(songId);
      if (!song) {
        res.status(404).json({ error: "Jingle no encontrado." });
        return;
      }
      if (song.userId !== req.authUser?.uid && !isVerifiedAdmin(req.authUser)) {
        res.status(403).json({ error: "No autorizado." });
        return;
      }
      res.json({
        songId: song.id,
        isUnlocked: song.isUnlocked,
        previewDuration: song.previewDuration,
        fullDuration: song.fullDuration,
        unlockedOrderId: song.unlockedOrderId
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Solicitud inv\xE1lida" });
    }
  });
  app.get("/api/admin/overview", requireAdmin, (_req, res) => {
    const songs = listSongs();
    const orders = listOrders();
    const paidOrders = orders.filter((o) => o.status === "paid");
    const pendingOrders = orders.filter((o) => o.status === "pending");
    const revenueClp = paidOrders.reduce((sum, o) => sum + o.amount, 0);
    const uniqueUsers = /* @__PURE__ */ new Set([...songs.map((s) => s.userId), ...orders.map((o) => o.userId)]);
    res.json({
      metrics: {
        totalSongs: songs.length,
        totalClients: uniqueUsers.size,
        completedSales: paidOrders.length,
        revenueClp,
        pendingOrders: pendingOrders.length
      },
      songs,
      orders,
      settings: getSettings()
    });
  });
  app.post("/api/admin/settings", requireAdmin, (req, res) => {
    const body = req.body;
    const updated = updateSettings({
      priceClp: typeof body.priceClp === "number" ? body.priceClp : void 0,
      salesEnabled: typeof body.salesEnabled === "boolean" ? body.salesEnabled : void 0,
      discountPercent: typeof body.discountPercent === "number" ? body.discountPercent : void 0,
      previewDurationSeconds: typeof body.previewDurationSeconds === "number" ? body.previewDurationSeconds : void 0,
      unlockHeadline: typeof body.unlockHeadline === "string" ? body.unlockHeadline.slice(0, 160) : void 0,
      unlockDescription: typeof body.unlockDescription === "string" ? body.unlockDescription.slice(0, 400) : void 0,
      musicProvider: typeof body.musicProvider === "string" ? body.musicProvider.slice(0, 80) : void 0,
      webpayEnvironment: body.webpayEnvironment === "production" || body.webpayEnvironment === "integration" ? body.webpayEnvironment : void 0
    });
    if (Array.isArray(body.promotions)) {
      syncPromotions(body.promotions);
    }
    res.json({ settings: updated });
  });
  app.post("/api/admin/promotions/sync", requireAdmin, (req, res) => {
    const promos = Array.isArray(req.body?.promotions) ? req.body.promotions : [];
    syncPromotions(promos);
    res.json({ ok: true });
  });
  app.post("/api/admin/admins/sync", requireAdmin, (req, res) => {
    const action = req.body?.action;
    const email = String(req.body?.email || "").trim();
    if (action === "add" && email) addAdminEmail(email);
    if (action === "remove" && email) removeAdminEmail(email);
    res.json({ ok: true });
  });
  app.get("/api/admin/tech-status", requireAdmin, (_req, res) => {
    const settings = getSettings();
    const hasKieKey = isKieConfigured();
    const hasGeminiKey = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"
    );
    const hasWebpayProdCreds = Boolean(
      process.env.WEBPAY_COMMERCE_CODE && process.env.WEBPAY_API_KEY
    );
    let firebaseProjectId = "";
    let firestoreDatabaseId = "";
    try {
      const cfg = JSON.parse(
        fs6.readFileSync(path6.resolve(process.cwd(), "firebase-applet-config.json"), "utf8")
      );
      firebaseProjectId = cfg.projectId || "";
      firestoreDatabaseId = cfg.firestoreDatabaseId || "";
    } catch {
    }
    const useLyria = settings.musicProvider.toLowerCase().includes("lyria");
    res.json({
      musicProvider: {
        name: settings.musicProvider,
        models: useLyria ? ["gemini-4-hydrogen", "lyria-3-pro-preview"] : ["ai-music-api/generate", "internal:V6", "gemini-4-hydrogen"],
        configured: useLyria ? hasGeminiKey : hasKieKey,
        kieConfigured: hasKieKey,
        geminiConfigured: hasGeminiKey
      },
      openrouterVideo: {
        configured: isOpenRouterConfigured(),
        model: getOpenRouterVideoModel(),
        endpoint: "https://openrouter.ai/api/v1/videos"
      },
      webpay: {
        environment: process.env.WEBPAY_ENV === "production" && hasWebpayProdCreds ? "production" : "integration",
        productionCredentialsPresent: hasWebpayProdCreds,
        integrationReady: true
      },
      firebase: {
        projectId: firebaseProjectId,
        firestoreDatabaseId,
        configured: Boolean(firebaseProjectId)
      }
    });
  });
  app.post("/api/admin/kie-minimal-test", requireAdmin, async (_req, res) => {
    try {
      const result = await runKieMinimalTest();
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error ejecutando prueba m\xEDnima de Kie.ai.";
      res.status(500).json({ ok: false, error: msg });
    }
  });
  app.post("/api/admin/openrouter-video-test", requireAdmin, async (req, res) => {
    try {
      const result = await runOpenRouterVideoConnectionTest(getAppBaseUrl(req));
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error ejecutando prueba de OpenRouter Video.";
      res.status(500).json({ ok: false, error: msg });
    }
  });
  app.get("/api/project-download/:token/jingle-studio-ai.zip", async (req, res) => {
    const provided = typeof req.params.token === "string" ? req.params.token.trim() : "";
    const expected = getOrCreateProjectZipToken();
    const providedBuf = Buffer.from(provided, "utf8");
    const expectedBuf = Buffer.from(expected, "utf8");
    if (providedBuf.length !== expectedBuf.length || !crypto3.timingSafeEqual(providedBuf, expectedBuf)) {
      res.status(404).json({ error: "Enlace de descarga inv\xE1lido o no disponible." });
      return;
    }
    try {
      const zipPath = await buildProjectExportZip();
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="jingle-studio-ai.zip"');
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(zipPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo generar el archivo ZIP.";
      res.status(500).json({ error: msg });
    }
  });
  app.use("/storage", (_req, res) => {
    res.status(403).json({ error: "Acceso directo denegado." });
  });
  const hasViteDevSource = !isProd && fs6.existsSync(path6.resolve(process.cwd(), "src", "main.tsx")) && fs6.existsSync(path6.resolve(process.cwd(), "vite.config.ts"));
  if (hasViteDevSource) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom"
    });
    app.use(vite.middlewares);
    const serveDevAdminHtml = async (req, res, next) => {
      try {
        const htmlPath = path6.resolve(process.cwd(), "admin.html");
        const template = fs6.readFileSync(htmlPath, "utf8");
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ "Content-Type": "text/html" }).end(transformed);
      } catch (e) {
        next(e);
      }
    };
    app.get("/admin", (_req, res) => res.redirect("/admin.html"));
    app.get("/admin/", (_req, res) => res.redirect("/admin.html"));
    app.get("/admin/admin.html", (_req, res) => res.redirect("/admin.html"));
    app.get("/admin.html", serveDevAdminHtml);
    app.use(async (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }
      try {
        const htmlPath = path6.resolve(process.cwd(), "index.html");
        const template = fs6.readFileSync(htmlPath, "utf8");
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ "Content-Type": "text/html" }).end(transformed);
      } catch (e) {
        next(e);
      }
    });
  } else {
    const distDir = path6.resolve(process.cwd(), "dist");
    const htmlBaseDir = fs6.existsSync(path6.join(distDir, "index.html")) ? distDir : process.cwd();
    const assetsDir = path6.join(htmlBaseDir, "assets");
    if (fs6.existsSync(assetsDir)) {
      app.use("/assets", express.static(assetsDir));
    }
    app.get("/admin", (_req, res) => res.redirect("/admin.html"));
    app.get("/admin/", (_req, res) => res.redirect("/admin.html"));
    app.get("/admin/admin.html", (_req, res) => res.redirect("/admin.html"));
    app.get("/admin.html", (_req, res) => {
      res.sendFile(path6.join(htmlBaseDir, "admin.html"));
    });
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }
      res.sendFile(path6.join(htmlBaseDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Jingle Studio AI escuchando en http://0.0.0.0:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Error fatal al iniciar servidor:", err);
  process.exit(1);
});
