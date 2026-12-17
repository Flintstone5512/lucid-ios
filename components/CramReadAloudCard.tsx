import * as Notifications from "expo-notifications";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from "react-native";

import { LucidTheme } from "../constants/lucidTheme";
import {
  AUTO_LANG,
  DEFAULT_READ_ALOUD,
  READ_ALOUD_LANGUAGES,
  ReadAloudSettings,
  ReadMode,
  loadReadAloudSettings,
  saveReadAloudSettings,
  speakText,
  stopSpeaking,
} from "../services/readAloudService";
import { registerPushToken } from "../services/api";

const MODES: { value: ReadMode; label: string }[] = [
  { value: "front", label: "Front only" },
  { value: "back", label: "Back only" },
  { value: "both", label: "Front + Back" },
];

function LanguageRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (code: string) => void;
}) {
  return (
    <View style={styles.chipRow}>
      <Pressable
        onPress={() => onChange(AUTO_LANG)}
        style={[styles.chip, value === AUTO_LANG && styles.chipActive]}
      >
        <Text style={[styles.chipText, value === AUTO_LANG && styles.chipTextActive]}>Auto</Text>
      </Pressable>
      {READ_ALOUD_LANGUAGES.map((l) => (
        <Pressable
          key={l.code}
          onPress={() => onChange(l.code)}
          style={[styles.chip, value === l.code && styles.chipActive]}
        >
          <Text style={[styles.chipText, value === l.code && styles.chipTextActive]}>{l.short}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * "Read Aloud" card for the Immersive Cram Session screen.
 * Everything here is stored on THIS device only.
 * Front = the notification's title field, Back = its body field.
 */
export default function CramReadAloudCard({
  deckFields,
  frontIdx,
  backIdx,
}: {
  deckFields: string[];
  frontIdx: number;
  backIdx: number;
}) {
  const [s, setS] = useState<ReadAloudSettings>(DEFAULT_READ_ALOUD);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadReadAloudSettings().then((v) => {
      setS(v);
      setLoaded(true);
    });
    return () => stopSpeaking();
  }, []);

  async function update(patch: Partial<ReadAloudSettings>) {
    setS(await saveReadAloudSettings(patch));
  }

  async function toggleEnabled(value: boolean) {
    setBusy(true);
    try {
      await update({ enabled: value });
      // Tell the backend whether THIS device wants read-aloud pushes.
      const token = (
        await Notifications.getExpoPushTokenAsync({
          projectId: "ffef0193-896d-42c0-a995-5cec0cc5e73b",
        })
      ).data;
      if (token) await registerPushToken(token);
    } catch {
      // registration is retried on next app start
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return null;

  const showFront = s.mode === "front" || s.mode === "both";
  const showBack = s.mode === "back" || s.mode === "both";
  const frontText = deckFields[frontIdx] ?? "";
  const backText = deckFields[backIdx] ?? "";

  function side(
    title: string,
    text: string,
    lang: string,
    onLang: (c: string) => void
  ) {
    return (
      <View style={styles.sideBox}>
        <Text style={styles.label}>{title}</Text>
        <Text style={styles.sample} numberOfLines={2}>
          {text || "(select a deck to preview)"}
        </Text>
        <Text style={styles.hint}>Read in (pick a language, or Auto to detect it from the text)</Text>
        <LanguageRow value={lang} onChange={onLang} />
        <Pressable style={styles.playBtn} onPress={() => speakText(text, lang, s.rate)}>
          <Text style={styles.playText}>🔊 Read this now</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>Read Aloud</Text>
      <Text style={styles.hint}>
        Speak each cram card out loud when its notification arrives. This only
        applies to this device — your other devices keep their own setting.
      </Text>

      <View style={styles.row}>
        <Text style={styles.label}>Read cards aloud on this device</Text>
        {busy ? (
          <ActivityIndicator color={LucidTheme.accent} />
        ) : (
          <Switch
            value={s.enabled}
            onValueChange={toggleEnabled}
            trackColor={{ true: LucidTheme.accent, false: "#2A2E36" }}
          />
        )}
      </View>

      {s.enabled && (
        <>
          <Text style={styles.subLabel}>What to read</Text>
          <View style={styles.chipRow}>
            {MODES.map((m) => (
              <Pressable
                key={m.value}
                onPress={() => update({ mode: m.value })}
                style={[styles.chip, s.mode === m.value && styles.chipActive]}
              >
                <Text style={[styles.chipText, s.mode === m.value && styles.chipTextActive]}>
                  {m.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {showFront && side("Front", frontText, s.frontLang, (c) => update({ frontLang: c }))}
          {showBack && side("Back", backText, s.backLang, (c) => update({ backLang: c }))}

          <Text style={styles.subLabel}>Speed</Text>
          <View style={styles.chipRow}>
            {[0.75, 1, 1.25].map((r) => (
              <Pressable
                key={r}
                onPress={() => update({ rate: r })}
                style={[styles.chip, s.rate === r && styles.chipActive]}
              >
                <Text style={[styles.chipText, s.rate === r && styles.chipTextActive]}>{r}x</Text>
              </Pressable>
            ))}
          </View>

          <Text style={[styles.hint, { marginTop: 14 }]}>
            Front and back use the title and body fields chosen in Notification
            Content above. Android reads cards even when the app is closed.
            iPhone reads them while the app is open or recently active — iOS
            doesn't let apps speak on their own from a fully closed state.
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: LucidTheme.card, borderRadius: 16, padding: 16, marginBottom: 20 },
  sectionTitle: { color: LucidTheme.accent, fontSize: 16, fontWeight: "800", marginBottom: 8 },
  hint: { color: LucidTheme.sub, fontSize: 12, marginBottom: 8, lineHeight: 18 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  label: { color: "#fff", fontWeight: "600" },
  subLabel: { color: "#F8C373", marginTop: 16, marginBottom: 8, fontWeight: "700" },
  sample: { color: LucidTheme.sub, fontSize: 12, marginTop: 2, marginBottom: 6 },
  sideBox: { backgroundColor: "#151820", borderRadius: 12, padding: 12, marginTop: 12 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#0e1424" },
  chipActive: { backgroundColor: LucidTheme.accent },
  chipText: { color: "#A9BDDB", fontWeight: "700" },
  chipTextActive: { color: "#fff" },
  playBtn: { backgroundColor: "#1b2540", padding: 12, borderRadius: 10, marginTop: 10 },
  playText: { color: "#fff", textAlign: "center", fontWeight: "700" },
});
