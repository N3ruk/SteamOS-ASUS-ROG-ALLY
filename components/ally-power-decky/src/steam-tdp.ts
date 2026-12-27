import { findModuleChild } from "@decky/ui";
type Setter = (key: string, value: boolean) => Promise<unknown> | unknown;
let setter: Setter | undefined;
// Steam's performance UI now uses a private, unexported protobuf helper.
// Only enable this fallback after verifying the field and bridge on the running client.
const tdpKey = "steamos_tdp_limit_enabled";
const steamChunk = "/chunk~5ad53110ba.js";
type Native = { Settings?: { SetSetting?: (encoded: string) => unknown } };
let checkedBridge: Setter | undefined;
let checkingBridge: Promise<void> | undefined;
function prepareBridge(): Promise<void> {
  if (checkingBridge) return checkingBridge;
  if (typeof location === "undefined" || location.origin !== "https://steamloopback.host")
    return Promise.resolve();
  const resource = performance.getEntriesByType("resource").find(entry => {
    const url = new URL(entry.name);
    return url.origin === location.origin && url.pathname === steamChunk;
  });
  if (!resource) return Promise.resolve();
  const url = resource.name;
  const settings = (globalThis as unknown as {SteamClient?: Native}).SteamClient?.Settings;
  if (typeof settings?.SetSetting !== "function") return Promise.resolve();
  const send = settings.SetSetting.bind(settings);
  checkingBridge = (async () => {
    const response = await fetch(url, {redirect:"error", cache:"force-cache"});
    if (!response.ok) return;
    const source = await response.text();
    if (!/steamos_tdp_limit_enabled:\{n:22001,br:\w+\.readBool,bw:\w+\.writeBool\}/.test(source) ||
        !/serializeBinaryToWriter\([^;]+;let \w+=\w+\.getResultBase64String\(\);return SteamClient\.Settings\.SetSetting\(\w+\)/.test(source)) return;
    checkedBridge = (key, value) => {
      if (key !== tdpKey || typeof value !== "boolean") throw new Error("Ajuste de Steam no admitido.");
      let tag = 22001 * 8;
      const bytes: number[] = [];
      while (tag > 127) { bytes.push((tag & 127) | 128); tag >>>= 7; }
      bytes.push(tag, Number(value));
      return send(btoa(String.fromCharCode(...bytes)));
    };
  })().catch(() => { /* An unknown client must keep native TDP control. */ });
  return checkingBridge;
}

function store(): { clientSettings?: Record<string, unknown> } | undefined {
  return (globalThis as unknown as { settingsStore?: { clientSettings?: Record<string, unknown> } }).settingsStore;
}
/** Reuse the exact settings setter used by Steam's native performance UI. */
function resolveSetter(): Setter | undefined {
  if (setter) return setter;
  const settings = store();
  if (!settings) return undefined;
  setter = findModuleChild((module: unknown) => {
    if (!module || typeof module !== "object") return;
    const values = Object.values(module);
    if (!values.includes(settings)) return;
    return values.find(value => typeof value === "function" &&
      Function.prototype.toString.call(value).includes("SteamClient.Settings.SetSetting"));
  }) as Setter | undefined;
  return setter;
}
export function nativeTdpEnabled(): boolean | null {
  const value = store()?.clientSettings?.steamos_tdp_limit_enabled;
  return typeof value === "boolean" ? value : null;
}
export function nativeTdpAvailable(): boolean {
  if (nativeTdpEnabled() === null) return false;
  if (resolveSetter() || checkedBridge) return true;
  void prepareBridge();
  return false;
}
export function nativeTdpKey(): string {
  return JSON.stringify({enabled:nativeTdpEnabled(),limit:store()?.clientSettings?.steamos_tdp_limit ?? null});
}
export async function setNativeTdp(enabled: boolean, allowed: () => boolean = () => true): Promise<void> {
  if (!allowed()) throw new Error("Sesión en transición; no se cambia el TDP nativo.");
  const legacy = resolveSetter();
  if (!legacy && !checkedBridge) await prepareBridge();
  if (!allowed()) throw new Error("Sesión en transición; no se cambia el TDP nativo.");
  const update = legacy || checkedBridge;
  if (!update || nativeTdpEnabled() === null) throw new Error("Esta versión de Steam no expone su control TDP. Los controles de CPU siguen disponibles.");
  if (nativeTdpEnabled() === enabled) return;
  await update("steamos_tdp_limit_enabled", enabled);
  for (let i = 0; i < 50; i++) {
    if (!allowed()) throw new Error("Sesión en transición; no se cambia el TDP nativo.");
    if (nativeTdpEnabled() === enabled) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error("Steam no confirmó el cambio de su control TDP.");
}
