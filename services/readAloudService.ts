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
  /**
   * Which note fields make up each side (indexes). Empty = use the field chosen
   * in Notification Content (title = front, body = back).
   */
  frontFields: number[];
  backFields: number[];
  /** What part of the selected text to read, per side. */
  frontFilter: TextFilter;
  backFilter: TextFilter;
  /** Deck reader: seconds between front and back of one card / between cards. */
  pauseSideSec: number;
  pauseCardSec: number;
  /** Deck reader: start over when the last card has been read. */
  loop: boolean;
};

/**
 * all    — read everything
 * native — skip Latin letters (pinyin, romaji, English); keep Hanzi/kana/Hangul/Cyrillic.
 *          Text with no such characters is read as-is.
 * latin  — skip non-Latin script; keep only Latin text (e.g. just the pinyin / English)
 */
export type TextFilter = "all" | "native" | "latin";

export const DEFAULT_READ_ALOUD: ReadAloudSettings = {
  enabled: false,
  mode: "front",
  frontLang: "en-US",
  backLang: "en-US",
  rate: 1,
  frontFields: [],
  backFields: [],
  frontFilter: "all",
  backFilter: "all",
  pauseSideSec: 1.5,
  pauseCardSec: 3,
  loop: false,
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

// Latin letters incl. accented/tone-marked forms (pinyin ā á ǎ à ü …) + combining marks.
const LATIN_RUN = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF\u0300-\u036F]+/g;
// Scripts that identify a language: Han, kana, Hangul, Cyrillic (+ CJK punctuation).
const NATIVE_CHARS = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff]/;
const NON_LATIN_RUN = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\uff00-\uffef]+/g;

export function applyTextFilter(text: string, filter: TextFilter): string {
  if (filter === "native") {
    if (!NATIVE_CHARS.test(text)) return text; // nothing to isolate — don't go silent
    return text
      .replace(LATIN_RUN, " ")
      .replace(/\s+([，。！？、,.!?])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }
  if (filter === "latin") {
    return text.replace(NON_LATIN_RUN, " ").replace(/\s+/g, " ").trim();
  }
  return text;
}

/**
 * Chinese/Japanese/Korean voices read ASCII "." as "dot" (点 / diǎn) and dashes
 * as "gàng". For text in those scripts, turn them into proper pause marks.
 * Periods between digits (3.5) are kept.
 */
export function normalizeForNativeSpeech(text: string): string {
  if (!NATIVE_CHARS.test(text)) return text;
  return text
    .replace(/(\d)?\.(\d)?/g, (m, a, b) => (a && b ? m : `${a ?? ""}。${b ?? ""}`))
    .replace(/\s*[-\u2010-\u2015~]+\s*/g, "，")
    .replace(/\s*([。，！？、])\s*/g, "$1")
    .replace(/[，、]*([。！？])[。，、]*/g, "$1")
    .replace(/[，、]{2,}/g, "，")
    .replace(/^[。，！？、]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Build the text for one side of a card: the chosen fields (or the default
 * notification field), cleaned, joined, then filtered.
 */
export function buildSideText(
  fields: string[],
  chosen: number[] | undefined,
  defaultIdx: number,
  filter: TextFilter
): string {
  const idxs = chosen && chosen.length ? chosen : [defaultIdx];
  const parts = idxs
    .map((i) => applyTextFilter(cleanForSpeech(fields[i] ?? ""), filter))
    .filter(Boolean);
  return normalizeForNativeSpeech(parts.join(". "));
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
  if (deckPlaybackActive) return false; // the deck reader owns the speaker

  const segments: { text: string; lang: string }[] = [];
  if (s.mode === "front" || s.mode === "both") {
    segments.push({
      text: buildSideText(fields, s.frontFields, frontIdx, s.frontFilter),
      lang: s.frontLang,
    });
  }
  if (s.mode === "back" || s.mode === "both") {
    segments.push({
      text: buildSideText(fields, s.backFields, backIdx, s.backFilter),
      lang: s.backLang,
    });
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

/* =========================
   DECK READER (presentation mode)
========================= */

let deckPlaybackActive = false;
let deckRunId = 0;
let cancelWaiters: (() => void)[] = [];

export type DeckReaderCard = { id: string; fields: string[] };

export type DeckReaderProgress = {
  index: number; // 0-based position in the list
  total: number;
  side: "front" | "back" | null;
  text: string;
  pass: number;
};

function wait(ms: number, runId: number): Promise<void> {
  return new Promise((resolve) => {
    if (runId !== deckRunId) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      cancelWaiters = cancelWaiters.filter((w) => w !== done);
      resolve();
    }
    cancelWaiters.push(done);
  });
}

function speakAndWait(text: string, language: string, rate: number, runId: number): Promise<void> {
  return new Promise((resolve) => {
    if (runId !== deckRunId) return resolve();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(safety);
      cancelWaiters = cancelWaiters.filter((w) => w !== finish);
      resolve();
    };
    // Safety net: if the engine never reports back, don't hang the whole deck.
    const safety = setTimeout(finish, 15000 + (text.length * 400) / Math.max(rate, 0.25));
    cancelWaiters.push(finish);
    Speech.speak(text, {
      language,
      rate,
      onDone: finish,
      onStopped: finish,
      onError: finish,
    });
  });
}

export function isDeckPlaybackActive() {
  return deckPlaybackActive;
}

export function stopDeckPlayback() {
  deckRunId++;
  deckPlaybackActive = false;
  const waiters = cancelWaiters;
  cancelWaiters = [];
  waiters.forEach((w) => w());
  Speech.stop();
}

/**
 * Read a list of cards back to back, with pauses, using this device's saved
 * mode / languages / field choices / filters. Resolves when finished or stopped.
 * `startAt` starts from a given card index (used for previous/next).
 */
export async function playDeck(
  cards: DeckReaderCard[],
  opts: {
    frontIdx: number;
    backIdx: number;
    startAt?: number;
    onProgress?: (p: DeckReaderProgress) => void;
  }
): Promise<void> {
  stopDeckPlayback();
  const s = await loadReadAloudSettings();
  const runId = ++deckRunId;
  deckPlaybackActive = true;
  const alive = () => runId === deckRunId;
  const pauseSide = Math.max(0, s.pauseSideSec) * 1000;
  const pauseCard = Math.max(0, s.pauseCardSec) * 1000;
  const wantFront = s.mode === "front" || s.mode === "both";
  const wantBack = s.mode === "back" || s.mode === "both";

  try {
    let pass = 1;
    let start = opts.startAt ?? 0;
    while (alive()) {
      let spokeAnything = false;
      for (let i = start; i < cards.length && alive(); i++) {
        const fields = cards[i].fields;
        const sides: { side: "front" | "back"; text: string; lang: string }[] = [];
        if (wantFront) {
          sides.push({
            side: "front",
            text: buildSideText(fields, s.frontFields, opts.frontIdx, s.frontFilter),
            lang: s.frontLang,
          });
        }
        if (wantBack) {
          sides.push({
            side: "back",
            text: buildSideText(fields, s.backFields, opts.backIdx, s.backFilter),
            lang: s.backLang,
          });
        }
        const usable = sides.filter((x) => x.text);
        for (let k = 0; k < usable.length && alive(); k++) {
          const seg = usable[k];
          spokeAnything = true;
          opts.onProgress?.({ index: i, total: cards.length, side: seg.side, text: seg.text, pass });
          await speakAndWait(seg.text, resolveLang(seg.lang, seg.text), s.rate, runId);
          if (k < usable.length - 1) await wait(pauseSide, runId);
        }
        if (alive() && i < cards.length - 1) await wait(pauseCard, runId);
      }
      if (!alive() || !s.loop || !spokeAnything) break;
      pass++;
      start = 0;
      await wait(pauseCard, runId);
    }
  } finally {
    if (runId === deckRunId) deckPlaybackActive = false;
  }
}
