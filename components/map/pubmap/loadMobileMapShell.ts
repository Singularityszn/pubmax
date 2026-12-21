// Import this from PubMap's own modules only. Turbopack packs an `import()` for the modules already loaded where
// it is written, so a call from PubMaxingShell makes the phone download PubMap's modules a second time.
export function loadMobileMapShell() {
  return import("@/components/mobile/MobileMapShell");
}
