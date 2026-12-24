import { requireOptionalNativeModule } from "expo-modules-core";

const ScreenTimeModule = requireOptionalNativeModule("ScreenTimeModule");

const unavailable = { ok: false, error: "ScreenTimeModule not available" };

export async function requestAuthorization(): Promise<{ ok: boolean; status?: string; error?: string }> {
  if (!ScreenTimeModule) return unavailable;
  return ScreenTimeModule.requestAuthorization();
}

export async function getAuthorizationStatus(): Promise<{ ok: boolean; status: string }> {
  if (!ScreenTimeModule) return { ok: false, status: "unknown" };
  return ScreenTimeModule.getAuthorizationStatus();
}

export async function presentAppPicker(): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  if (!ScreenTimeModule) return unavailable;
  return ScreenTimeModule.presentAppPicker();
}

export async function hasSelection(): Promise<{ ok: boolean; hasSelection: boolean }> {
  if (!ScreenTimeModule) return { ok: false, hasSelection: false };
  return ScreenTimeModule.hasSelection();
}

export async function getShieldStatus(): Promise<{ ok: boolean; isShielded: boolean }> {
  if (!ScreenTimeModule) return { ok: false, isShielded: false };
  return ScreenTimeModule.getShieldStatus();
}

export async function applyShield(): Promise<{ ok: boolean }> {
  if (!ScreenTimeModule) return unavailable;
  return ScreenTimeModule.applyShield();
}

/**
 * For automatic re-applies (app launch / foreground). Unlike applyShield(), this
 * does nothing when the user has turned blocking off — applyShield() flips the
 * "blocking enabled" flag back on, so calling it automatically re-enabled blocking.
 */
export async function reapplyShieldIfEnabled(): Promise<{ ok: boolean; skipped?: boolean }> {
  if (!ScreenTimeModule) return unavailable;
  try {
    if (ScreenTimeModule.isBlockingEnabled && !(await ScreenTimeModule.isBlockingEnabled())) {
      return { ok: true, skipped: true };
    }
  } catch {}
  return ScreenTimeModule.applyShield();
}

export async function clearShield(): Promise<{ ok: boolean }> {
  if (!ScreenTimeModule) return unavailable;
  return ScreenTimeModule.clearShield();
}

export async function unlockForMinutes(minutes: number): Promise<{ ok: boolean; expiresAt?: number }> {
  if (!ScreenTimeModule) return unavailable;
  return ScreenTimeModule.unlockForMinutes(minutes);
}

export async function syncSettings(
  cardsRequired: number,
  unlockMinutes: number,
  focusMode: string
): Promise<{ ok: boolean }> {
  if (!ScreenTimeModule) return unavailable;
  return ScreenTimeModule.syncSettings(cardsRequired, unlockMinutes, focusMode);
}

export async function checkAndClearPendingSession(): Promise<{ ok: boolean; pending: boolean }> {
  if (!ScreenTimeModule) return { ok: false, pending: false };
  return ScreenTimeModule.checkAndClearPendingSession();
}

export async function startMonitoringBlockedApps(overrideLimitMinutes = 0): Promise<{ ok: boolean; error?: string }> {
  if (!ScreenTimeModule) return { ok: false, error: "ScreenTimeModule not available" };
  return ScreenTimeModule.startMonitoringBlockedApps(overrideLimitMinutes);
}

export async function setDailyLimit(minutes: number): Promise<{ ok: boolean }> {
  if (!ScreenTimeModule) return { ok: false };
  return ScreenTimeModule.setDailyLimit(minutes);
}

export async function stopMonitoring(): Promise<{ ok: boolean }> {
  if (!ScreenTimeModule) return { ok: false };
  return ScreenTimeModule.stopMonitoring();
}
