# PubMaxx for Business, the desktop app

A small Tauri window on `https://pubmaxxing.com/business` for macOS and Windows. The page is the product, so a
change to the page reaches every pub without a new download.

The app opens with the computer and stays ready when you close the window on macOS.
When the window is in the background, the app alerts staff if the number of waiting [table requests](../README.md#venue-sheet-actions) rises.
It reads the count from the page title, for example `(2) PubMaxx for Business`. The page gets no access to the computer.

## Build

You need Rust. Run these from this folder.

```sh
cargo test
PUBMAXX_BUSINESS_PAGE=http://localhost:3000/business npx @tauri-apps/cli@2.13.1 dev   # a local server, debug builds only
npx @tauri-apps/cli@2.13.1 build --bundles app,dmg                                    # on a Mac
npx @tauri-apps/cli@2.13.1 build --bundles nsis                                       # on Windows
```

## Before a pub can download it

- **macOS:** sign with an Apple Developer ID and notarise. The build signs with no identity, and macOS refused to
  give that copy permission to show alerts. Check the alert and the Dock count on a signed copy.
- **Windows:** build and run it on Windows. Only the type check has been run, from a Mac. An unsigned installer
  shows a SmartScreen warning.
- **Sign-in:** handle and password, or a text code where that is on. An emailed link opens in the browser and signs in
  there, and Google refuses an app window, so the page offers neither here. A new account is made in the browser.
