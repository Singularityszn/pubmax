// @vitest-environment jsdom

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import capacitorConfig, { nativeServerUrl } from "../capacitor.config";
import { plistRoot } from "@/__tests__/helpers/plist";
import { pbxprojRoot, type PbxDict, type PbxValue } from "@/__tests__/helpers/pbxproj";
import {
  NATIVE_DEEP_LINK_EXACT_PATHS,
  NATIVE_DEEP_LINK_PATH_PREFIXES,
} from "@/lib/nativeDeepLinks";

const rootFile = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const javaFilesUnder = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return javaFilesUnder(path);
    return entry.isFile() && entry.name.endsWith(".java") ? [path] : [];
  });

const xmlDocument = (path: string) =>
  new DOMParser().parseFromString(rootFile(path), "application/xml");

describe("Capacitor wrapped-build contract", () => {
  it("starts at app-entry while keeping sibling routes inside the app origin", () => {
    expect(capacitorConfig.server?.url).toBe("https://pubmaxxing.com/");
    expect(capacitorConfig.server?.appStartPath).toBe("app-entry");
    expect(capacitorConfig.server?.allowNavigation).toBeUndefined();
    // iOS requires the start path in webDir even when it loads a remote URL.
    expect(existsSync(join(process.cwd(), capacitorConfig.webDir!, capacitorConfig.server!.appStartPath!))).toBe(true);
  });

  it("loads production remotely and has a bundled, truthful outage fallback", () => {
    expect(capacitorConfig.webDir).toBe("native/web-stub");
    expect(capacitorConfig.server?.url).toBe("https://pubmaxxing.com/");
    expect(capacitorConfig.server?.cleartext).not.toBe(true);
    expect(capacitorConfig.server?.errorPath).toBe("offline.html");

    const offline = rootFile("native/web-stub/offline.html");
    expect(offline).toContain("Nothing stale is being shown.");
    expect(offline).toContain("prefers-color-scheme: dark");
    expect(offline).toContain("env(safe-area-inset-top, 0px)");
    expect(offline).toContain("https://pubmaxxing.com");
  });

  it("takes a local origin only from the review variable, and never ships one", () => {
    // The unset case above is what every CI and store build sees. A rig
    // reviewing a checkout sets PUBMAX_NATIVE_SERVER_URL at sync time, and
    // cleartext follows the scheme rather than being a second switch.
    expect(nativeServerUrl({})).toBe("https://pubmaxxing.com/");
    expect(nativeServerUrl({ PUBMAX_NATIVE_SERVER_URL: "   " })).toBe("https://pubmaxxing.com/");
    expect(nativeServerUrl({ PUBMAX_NATIVE_SERVER_URL: "http://10.0.2.2:3811" })).toBe(
      "http://10.0.2.2:3811/",
    );
    expect(nativeServerUrl({ PUBMAX_NATIVE_SERVER_URL: "http://localhost:3811/" })).toBe(
      "http://localhost:3811/",
    );
    // The committed config must be the production one: the generated
    // capacitor.config.json files are untracked, so this is the only copy a
    // reviewer can read.
    const source = rootFile("capacitor.config.ts");
    expect(source).toContain('PRODUCTION_SERVER_URL = "https://pubmaxxing.com/"');
    expect(source).toContain('serverUrl.startsWith("http://") ? { cleartext: true }');
  });

  it("preserves iOS camera permissions, APNs forwarding, and the App plugin", () => {
    const info = plistRoot("ios/App/App/Info.plist");
    for (const key of ["NSCameraUsageDescription", "NSPhotoLibraryUsageDescription", "NSPhotoLibraryAddUsageDescription"]) {
      expect(info[key]).toEqual(expect.any(String));
      expect(String(info[key]).trim().length).toBeGreaterThan(0);
    }

    const delegate = rootFile("ios/App/App/AppDelegate.swift");
    expect(delegate).toContain("capacitorDidRegisterForRemoteNotifications");
    expect(delegate).toContain("capacitorDidFailToRegisterForRemoteNotifications");

    expect(rootFile("ios/App/CapApp-SPM/Package.swift")).toContain("CapacitorApp");
    expect(rootFile("android/app/capacitor.build.gradle")).toContain(
      "implementation project(':capacitor-app')",
    );
  });

  it("adopts the UIScene lifecycle that iOS 27 requires", () => {
    // SwiftUI owns the window. A storyboard here would start a second bridge.
    const info = plistRoot("ios/App/App/Info.plist");
    expect(info.UIApplicationSceneManifest).toEqual({ UIApplicationSupportsMultipleScenes: false });
    expect(info.UIMainStoryboardFile).toBeUndefined();

    const objects = pbxprojRoot("ios/App/App.xcodeproj/project.pbxproj").objects as PbxDict;
    const object = (id: PbxValue | undefined) => objects[id as string] as PbxDict;
    const app = Object.values(objects).find(
      (entry) => (entry as PbxDict).isa === "PBXNativeTarget" && (entry as PbxDict).name === "App",
    ) as PbxDict;
    const sources = (app.buildPhases as PbxValue[])
      .map(object)
      .find((phase) => phase.isa === "PBXSourcesBuildPhase");
    const compiled = (sources?.files as PbxValue[]).map(
      (buildFile) => object(object(buildFile).fileRef).path,
    );
    expect(compiled).toContain("App.swift");
    expect(compiled).toContain("CapacitorView.swift");
    expect(compiled).toContain("SceneDelegate.swift");
    expect(compiled).toContain("ShellBridgeViewController.swift");
    expect(compiled).toContain("OfflineNavigation.swift");
  });

  it("declares the camera on BOTH platforms, not just the one that says it in words", () => {
    // iOS states the camera in a sentence a person reads; Android states it in
    // a manifest line the operating system reads. They are ONE promise kept in
    // two files, and for a while only one of them was written down: an Android
    // build with no CAMERA line answers every capture with a silent refusal -
    // the Capacitor seam (lib/nativeCamera.ts), the `capture` inputs the
    // WebView chooser opens, and the media read a chosen photo needs, all at
    // once, with nothing on screen saying why.
    const info = plistRoot("ios/App/App/Info.plist");
    for (const key of ["NSCameraUsageDescription", "NSPhotoLibraryAddUsageDescription"]) {
      expect(info[key]).toEqual(expect.any(String));
      expect(String(info[key]).trim().length).toBeGreaterThan(0);
    }

    const manifest = xmlDocument("android/app/src/main/AndroidManifest.xml");
    expect(manifest.querySelector("parsererror")).toBeNull();
    const permissions = [...manifest.documentElement.children]
      .filter((node) => node.tagName === "uses-permission")
      .map((node) => ({
        name: node.getAttributeNS("http://schemas.android.com/apk/res/android", "name"),
        maxSdk: node.getAttributeNS("http://schemas.android.com/apk/res/android", "maxSdkVersion"),
      }));
    expect(permissions.filter((permission) => permission.name === "android.permission.CAMERA"))
      .toEqual([{ name: "android.permission.CAMERA", maxSdk: null }]);
    expect(permissions.filter((permission) => permission.name === "android.permission.READ_EXTERNAL_STORAGE"))
      .toEqual([{ name: "android.permission.READ_EXTERNAL_STORAGE", maxSdk: "32" }]);
    expect(permissions.map((permission) => permission.name)).not.toContain("android.permission.READ_MEDIA_IMAGES");
    expect(permissions.map((permission) => permission.name)).not.toContain("android.permission.WRITE_EXTERNAL_STORAGE");
  });

  it("declares foreground location access for native nearby and walk-time flows", () => {
    const info = rootFile("ios/App/App/Info.plist");
    expect(info).toContain("NSLocationWhenInUseUsageDescription");
    expect(info).not.toContain("NSLocationAlwaysAndWhenInUseUsageDescription");

    const manifest = rootFile("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain(
      'android.permission.ACCESS_COARSE_LOCATION',
    );
    expect(manifest).toContain(
      'android.permission.ACCESS_FINE_LOCATION',
    );
    expect(manifest).not.toContain(
      'android.permission.ACCESS_BACKGROUND_LOCATION',
    );
  });

  it("declares the same supported paths for iOS and Android deep links", () => {
    // THREE declarations, one list. lib/nativeDeepLinks.ts is the app's fence,
    // the AASA is what iOS reads and the manifest is what Android reads. A
    // family added to one alone either keeps opening the browser or hands the
    // shell a URL the app then refuses, and neither failure says anything.
    const aasa = JSON.parse(
      rootFile("public/.well-known/apple-app-site-association"),
    ) as { applinks: { details: Array<{ appIDs: string[]; components: Array<{ "/": string }> }> } };
    const detail = aasa.applinks.details[0];
    expect(detail?.appIDs).toEqual(["TEAMID.com.pubmaxx.app"]);

    const declared = new Set(detail?.components.map((component) => component["/"]) ?? []);
    for (const prefix of NATIVE_DEEP_LINK_PATH_PREFIXES) {
      expect(declared, prefix).toContain(`${prefix}*`);
    }
    for (const path of NATIVE_DEEP_LINK_EXACT_PATHS) {
      expect(declared, path).toContain(path);
    }
    // Nothing iOS admits that the app would then refuse.
    expect(declared.size).toBe(
      NATIVE_DEEP_LINK_PATH_PREFIXES.length + NATIVE_DEEP_LINK_EXACT_PATHS.length,
    );

    const manifest = rootFile("android/app/src/main/AndroidManifest.xml");
    const verifiedFilters = [
      ...manifest.matchAll(
        /<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/g,
      ),
    ].map((match) => match[1] ?? "");
    expect(verifiedFilters).toHaveLength(
      NATIVE_DEEP_LINK_PATH_PREFIXES.length + NATIVE_DEEP_LINK_EXACT_PATHS.length,
    );
    for (const prefix of NATIVE_DEEP_LINK_PATH_PREFIXES) {
      expect(
        verifiedFilters.some((filter) =>
          filter.includes(`android:pathPrefix="${prefix}"`),
        ),
        prefix,
      ).toBe(true);
    }
    for (const path of NATIVE_DEEP_LINK_EXACT_PATHS) {
      expect(
        verifiedFilters.some((filter) => filter.includes(`android:path="${path}"`)),
        path,
      ).toBe(true);
    }
    for (const filter of verifiedFilters) {
      expect(filter).toContain('android:name="android.intent.action.VIEW"');
      expect(filter).toContain('android:name="android.intent.category.BROWSABLE"');
      expect(filter).toContain('android:scheme="https"');
      expect(filter).toContain('android:host="pubmaxxing.com"');
    }
    expect(manifest).toContain('android:launchMode="singleTask"');
  });

  it("publishes an Android App Links statement naming this exact binary", () => {
    // The AASA above is what iOS reads; this is what Android's verifier reads,
    // and it is the ONLY thing standing between a verified App Link and a link
    // that quietly keeps opening the browser. It is not path-scoped - the
    // relation hands the whole host to the app - so the paths stay the intent
    // filters' business and what this file has to get right is the IDENTITY.
    const statements = JSON.parse(
      rootFile("public/.well-known/assetlinks.json"),
    ) as Array<{
      relation: string[];
      target: {
        namespace: string;
        package_name: string;
        sha256_cert_fingerprints: string[];
      };
    }>;
    expect(statements).toHaveLength(1);
    const statement = statements[0];
    expect(statement?.relation).toEqual(["delegate_permission/common.handle_all_urls"]);
    expect(statement?.target.namespace).toBe("android_app");

    // One binary, named the same way in all three places it is named.
    expect(statement?.target.package_name).toBe(capacitorConfig.appId);
    expect(rootFile("android/app/build.gradle")).toContain(
      `applicationId "${capacitorConfig.appId}"`,
    );

    // The fingerprint is Google's app-signing certificate, which does not exist
    // until the account does. It stays an obvious placeholder rather than a
    // plausible-looking hex string somebody could mistake for live.
    const fingerprints = statement?.target.sha256_cert_fingerprints ?? [];
    expect(fingerprints).toHaveLength(1);
    expect(fingerprints[0]).toBe("REPLACE_WITH_PLAY_APP_SIGNING_SHA256");
    expect(fingerprints[0]).not.toMatch(/^[0-9A-F]{2}(:[0-9A-F]{2})+$/);
  });

  it("keeps the WebView's auth storage out of the person's Google Drive", () => {
    // Android Auto Backup is ON by default and copies WebView localStorage to
    // Drive. This app keeps the browser session there (lib/authSessionResume.ts)
    // and a refresh token per account beside it (lib/deviceAccountSessions.ts),
    // so the Capacitor default backed up live credentials to a third-party
    // cloud that neither app/privacy/page.tsx nor the Play Data safety form
    // describes. The same attribute governs Android 12+ device-to-device
    // transfer, which is why no extraction-rules file is needed: refusing is
    // one line and it closes both doors.
    const manifest = rootFile("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).not.toContain('android:allowBackup="true"');
    // A rules file would mean backup was KEPT in some form, and then the
    // privacy notice and the Data safety answers would have to say so in the
    // same commit. Neither exists, and neither should appear without that.
    expect(manifest).not.toContain("android:dataExtractionRules");
    expect(manifest).not.toContain("android:fullBackupContent");
  });

  it("declares the runtime notification permission Android 13 made mandatory", () => {
    // Undeclared, the request lib/nativePush.ts makes cannot be granted: no
    // dialog, no token, no error anybody would ever see. Declaring it asks for
    // nothing on its own - the contextual explainer is still the only thing
    // that raises the OS dialog, and only after a kept action.
    const manifest = rootFile("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
  });
});
