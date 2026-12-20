import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import { LucidTheme } from "../constants/lucidTheme";
import { getRangeCards } from "../services/immersiveNotificationService";
import {
  DEFAULT_READ_ALOUD,
  DeckReaderCard,
  DeckReaderProgress,
  ReadAloudSettings,
  loadReadAloudSettings,
  playDeck,
  saveReadAloudSettings,
  stopDeckPlayback,
} from "../services/readAloudService";

function parseSeconds(text: string): number | null {
  const n = parseFloat(text.replace(",", "."));
  return isNaN(n) || n < 0 || n > 120 ? null : n;
}

/**
 * Deck reader: reads every card in the chosen range/sub-deck back to back, like
 * a presentation, with configurable pauses. No notifications involved.
 * Uses the same mode / language / field / filter choices as the Read Aloud card.
 */
export default function CramDeckReader({
  deckId,
  rangeStart,
  rangeEnd,
  subDeckCardIds,
  retiredCardIds,
  frontIdx,
  backIdx,
}: {
  deckId: string | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  subDeckCardIds: string[];
  retiredCardIds: string[];
  frontIdx: number;
  backIdx: number;
}) {
  const [s, setS] = useState<ReadAloudSettings>(DEFAULT_READ_ALOUD);
  const [loaded, setLoaded] = useState(false);
  const [sideText, setSideText] = useState(String(DEFAULT_READ_ALOUD.pauseSideSec));
  const [cardText, setCardText] = useState(String(DEFAULT_READ_ALOUD.pauseCardSec));
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState<DeckReaderProgress | null>(null);
  const cardsRef = useRef<DeckReaderCard[]>([]);
  const indexRef = useRef(0);
  const runToken = useRef(0);

  useEffect(() => {
    loadReadAloudSettings().then((v) => {
      setS(v);
      setSideText(String(v.pauseSideSec));
      setCardText(String(v.pauseCardSec));
      setLoaded(true);
    });
    return () => stopDeckPlayback();
  }, []);

  async function update(patch: Partial<ReadAloudSettings>) {
    setS(await saveReadAloudSettings(patch));
  }

  function commitPause(key: "pauseSideSec" | "pauseCardSec", text: string) {
    const n = parseSeconds(text);
    if (n == null) {
      // revert the box to the last good value
      setSideText(String(s.pauseSideSec));
      setCardText(String(s.pauseCardSec));
      Alert.alert("Invalid pause", "Enter a number of seconds between 0 and 120.");
      return;
    }
    update({ [key]: n } as Partial<ReadAloudSettings>);
  }

  async function fetchCards(): Promise<DeckReaderCard[]> {
    if (!deckId) return [];
    const { cards } = await getRangeCards(deckId, rangeStart, rangeEnd);
    const subSet = new Set(subDeckCardIds.map(String));
    const retired = new Set(retiredCardIds.map(String));
    return cards
      .filter((c) => !retired.has(String(c._id)))
      .filter((c) => subSet.size === 0 || subSet.has(String(c._id)))
      .map((c) => ({
        id: String(c._id),
        fields: c.fields && c.fields.length ? c.fields : [c.front ?? "", c.back ?? ""],
      }));
  }

  async function run(startAt: number) {
    const token = ++runToken.current;
    setPlaying(true);
    try {
      await playDeck(cardsRef.current, {
        frontIdx,
        backIdx,
        startAt,
        onProgress: (p) => {
          indexRef.current = p.index;
          setProgress(p);
        },
      });
    } finally {
      // A newer run (previous/next) takes over; only the latest run clears `playing`.
      if (token === runToken.current) setPlaying(false);
    }
  }

  async function start() {
    if (!deckId) {
      Alert.alert("No deck selected", "Pick a deck first.");
      return;
    }
    setLoading(true);
    try {
      const cards = await fetchCards();
      if (!cards.length) {
        Alert.alert("Nothing to read", "No cards match the current range / sub-deck.");
        return;
      }
      cardsRef.current = cards;
      indexRef.current = 0;
      setProgress(null);
      setLoading(false);
      await run(0);
    } catch (err: any) {
      Alert.alert("Error", err?.response?.data?.error ?? err?.message ?? "Could not load cards.");
    } finally {
      setLoading(false);
    }
  }

  function stop() {
    runToken.current++;
    stopDeckPlayback();
    setPlaying(false);
  }

  function jump(delta: number) {
    const total = cardsRef.current.length;
    if (!total) return;
    const next = Math.min(total - 1, Math.max(0, indexRef.current + delta));
    indexRef.current = next;
    run(next); // playDeck stops the current run first
  }

  if (!loaded) return null;

  const rangeLabel =
    rangeStart != null || rangeEnd != null ? `cards ${rangeStart ?? 1}–${rangeEnd ?? "end"}` : "all cards";
  const subCount = subDeckCardIds.length;

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>Deck Reader</Text>
      <Text style={styles.hint}>
        Read the whole deck aloud back to back — no notifications or flashcards. It uses the front/back,
        language, field and filter choices from Read Aloud above, and the Card Range
        {subCount > 0 ? " and sub-deck filter" : ""} below ({rangeLabel}
        {subCount > 0 ? `, ${subCount} sub-deck card${subCount === 1 ? "" : "s"}` : ""}).
      </Text>

      <View style={styles.pauseRow}>
        <View style={styles.pauseField}>
          <Text style={styles.pauseLabel}>Pause front → back (sec)</Text>
          <TextInput
            style={styles.pauseInput}
            value={sideText}
            onChangeText={setSideText}
            onEndEditing={() => commitPause("pauseSideSec", sideText)}
            keyboardType="decimal-pad"
            returnKeyType="done"
            placeholderTextColor="#4a5a7a"
          />
        </View>
        <View style={styles.pauseField}>
          <Text style={styles.pauseLabel}>Pause between cards (sec)</Text>
          <TextInput
            style={styles.pauseInput}
            value={cardText}
            onChangeText={setCardText}
            onEndEditing={() => commitPause("pauseCardSec", cardText)}
            keyboardType="decimal-pad"
            returnKeyType="done"
            placeholderTextColor="#4a5a7a"
          />
        </View>
      </View>
      <Text style={styles.hint}>Pause changes apply the next time you press Play.</Text>

      <View style={styles.row}>
        <Text style={styles.label}>Repeat when finished</Text>
        <Switch
          value={s.loop}
          onValueChange={(v) => update({ loop: v })}
          trackColor={{ true: LucidTheme.accent, false: "#2A2E36" }}
        />
      </View>

      {playing && progress ? (
        <View style={styles.nowBox}>
          <Text style={styles.nowMeta}>
            Card {progress.index + 1} of {progress.total}
            {progress.side ? ` · ${progress.side}` : ""}
            {progress.pass > 1 ? ` · round ${progress.pass}` : ""}
          </Text>
          <Text style={styles.nowText} numberOfLines={4}>
            {progress.text}
          </Text>
        </View>
      ) : null}

      <View style={styles.btnRow}>
        {playing ? (
          <>
            <Pressable style={[styles.btn, styles.btnSmall]} onPress={() => jump(-1)}>
              <Text style={styles.btnText}>⏮</Text>
            </Pressable>
            <Pressable style={[styles.btn, styles.btnStop]} onPress={stop}>
              <Text style={styles.btnText}>⏹ Stop</Text>
            </Pressable>
            <Pressable style={[styles.btn, styles.btnSmall]} onPress={() => jump(1)}>
              <Text style={styles.btnText}>⏭</Text>
            </Pressable>
          </>
        ) : (
          <Pressable style={[styles.btn, styles.btnPlay]} onPress={start} disabled={loading}>
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.btnText}>▶ Read deck aloud</Text>
            )}
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: LucidTheme.card, borderRadius: 16, padding: 16, marginBottom: 20 },
  sectionTitle: { color: LucidTheme.accent, fontSize: 16, fontWeight: "800", marginBottom: 8 },
  hint: { color: LucidTheme.sub, fontSize: 12, marginBottom: 8, lineHeight: 18 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 6 },
  label: { color: "#fff", fontWeight: "600" },
  pauseRow: { flexDirection: "row", gap: 12, marginTop: 4 },
  pauseField: { flex: 1 },
  pauseLabel: { color: "#F8C373", fontWeight: "700", fontSize: 12, marginBottom: 6 },
  pauseInput: {
    backgroundColor: "#0e1424",
    color: "#fff",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 16,
    textAlign: "center",
  },
  nowBox: { backgroundColor: "#151820", borderRadius: 12, padding: 12, marginTop: 12 },
  nowMeta: { color: LucidTheme.sub, fontSize: 12, marginBottom: 4 },
  nowText: { color: "#fff", fontSize: 16, lineHeight: 22 },
  btnRow: { flexDirection: "row", gap: 10, marginTop: 14 },
  btn: { padding: 14, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  btnPlay: { flex: 1, backgroundColor: LucidTheme.accent },
  btnStop: { flex: 1, backgroundColor: "#7a2a2a" },
  btnSmall: { width: 56, backgroundColor: "#1b2540" },
  btnText: { color: "#fff", fontWeight: "800", textAlign: "center" },
});
