import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Speech from "expo-speech";

/**
 * Read-aloud for Immersive Cram Session notifications.
 *
 * Settings live ONLY in this device's AsyncStorage — never in the account's
 * immersive settings — so an iPhone and an Android signed into the same
 * account each keep their own toggle.
 */

export type ReadAloudLanguage = { code: string; label: string; short: string };

export const READ_ALOUD_LANGUAGES: ReadAloudLanguage[] = [
  { code: "en-US", label: "English", short: "EN" },
  { code: "zh-CN", label: "Chinese (Mandarin)", short: "中文" },
  { code: "es-ES", label: "Spanish", short: "ES" },
  { code: "fr-FR", label: "French", short: "FR" },
  { code: "de-DE", label: "German", short: "DE" },
  { code: "it-IT", label: "Italian", short: "IT" },
  { code: "pt-BR", label: "Portuguese", short: "PT" },
  { code: "ru-RU", label: "Russian", short: "RU" },
  { code: "ja-JP", label: "Japanese", short: "JA" },
  { code: "ko-KR", label: "Korean", short: "KO" },
];

export type ReadMode = "front" | "back" | "both";

export type ReadAloudSettings = {
  /** Master toggle for THIS device. */
  enabled: boolean;
  /** Front only, back only, or front then back. */
  mode: ReadMode;
  /** Language per side (a code, or "auto"). Chosen by the user. */
  frontLang: string;
  backLang: string;
  /** Speech rate (1 = normal). */
  rate: number;
};

export const DEFAULT_READ_ALOUD: ReadAloudSettings = {
  enabled: false,
  mode: "front",
  frontLang: "en-US",
  backLang: "en-US",
  rate: 1,
};

export const DEFAULT_LANG = "en-US";

/** Special language value: pick the voice from the text's script. Opt-in only. */
export const AUTO_LANG = "auto";

/**
 * Detect a language from the text itself. Reliable for scripts that identify a
 * language (Chinese, Japanese, Korean, Russian). Latin-script text can't be
 * told apart reliably (Spanish vs French vs English), so it uses `fallback`.
 */
export function detectLanguage(text: string, fallback = DEFAULT_LANG): string {
  const t = String(text ?? "");
  if (/[\u3040-\u30ff]/.test(t)) return "ja-JP"; // kana (checked before han)
  if (/[\uac00-\ud7af]/.test(t)) return "ko-KR";
  if (/[\u4e00-\u9fff]/.test(t)) return "zh-CN";
  if (/[\u0400-\u04ff]/.test(t)) return "ru-RU";
  return fallback;
}

function resolveLang(lang: string, text: string) {
  return lang === AUTO_LANG ? detectLanguage(text) : lang;
}

const KEY = "readAloudSettings.v3";

let cache: ReadAloudSettings | null = null;

export async function loadReadAloudSettings(): Promise<ReadAloudSettings> {
  if (cache) return cache;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    cache = { ...DEFAULT_READ_ALOUD, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    cache = { ...DEFAULT_READ_ALOUD };
  }
  return cache!;
}

export async function saveReadAloudSettings(
  patch: Partial<ReadAloudSettings>
): Promise<ReadAloudSettings> {
  const next = { ...(await loadReadAloudSettings()), ...patch };
  cache = next;
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

/* =========================
   SPEECH
========================= */

/** Strip HTML / cloze / sound markup so the engine doesn't read tags aloud. */
export function cleanForSpeech(text: string): string {
  return String(text ?? "")
    .replace(/\[sound:[^\]]*\]/gi, " ")
    .replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, "$1")
    .replace(/<br\s*\/?>/gi, ". ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function stopSpeaking() {
  Speech.stop();
}

/** Speak one piece of text in an explicitly chosen language (manual buttons). */
export function speakText(text: string, language: string, rate = 1) {
  const clean = cleanForSpeech(text);
  if (!clean) return;
  Speech.stop();
  Speech.speak(clean, { language: resolveLang(language, clean), rate });
}

/**
 * Speak a card using this device's saved mode + per-side languages.
 * `fields` = the note's fields; frontIdx/backIdx = which fields are the front
 * (notification title) and back (notification body).
 * Does nothing (returns false) when read-aloud is off on this device.
 */
export async function speakCardFromSettings(
  fields: string[],
  frontIdx = 0,
  backIdx = 1
): Promise<boolean> {
  const s = await loadReadAloudSettings();
  if (!s.enabled || !Array.isArray(fields)) return false;

  const segments: { text: string; lang: string }[] = [];
  if (s.mode === "front" || s.mode === "both") {
    segments.push({ text: cleanForSpeech(fields[frontIdx] ?? ""), lang: s.frontLang });
  }
  if (s.mode === "back" || s.mode === "both") {
    segments.push({ text: cleanForSpeech(fields[backIdx] ?? ""), lang: s.backLang });
  }
  const usable = segments.filter((seg) => seg.text);
  if (!usable.length) return false;

  Speech.stop(); // a newer card replaces one still being read
  for (const seg of usable) {
    Speech.speak(seg.text, { language: resolveLang(seg.lang, seg.text), rate: s.rate });
  }
  return true;
}

/**
 * Speak a word-by-word breakdown: each word in the studied language's voice,
 * then "means", then its gloss in the known language's voice. Runs on an
 * explicit user tap, so it speaks regardless of the read-aloud toggle.
 */
export async function speakExplanation(exp: {
  sourceLanguage: string;
  meaningLanguage: string;
  words: { text: string; meaning: string }[];
}) {
  const { rate } = await loadReadAloudSettings();
  Speech.stop();
  for (const w of exp.words) {
    const word = cleanForSpeech(w.text);
    const meaning = cleanForSpeech(w.meaning);
    if (!word || !meaning) continue;
    Speech.speak(word, { language: exp.sourceLanguage, rate });
    Speech.speak("means", { language: "en-US", rate });
    Speech.speak(meaning, { language: exp.meaningLanguage, rate });
  }
}
