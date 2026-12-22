# Xpider — Simple Offline Android `.cbr` Comic Reader

Personal, lightweight, ad-free Android APK for reading `.cbr` comic files offline.

## What's Inside
- **`.cbr` only**: Scans and opens strictly `.cbr` files (RAR4/RAR5 via native C++ UnRAR, plus ZIP fallback for misnamed `.cbr` comics).
- **Android only**: All iOS files, CocoaPods, ML Kit OCR, PDF engine, and SQLite dependencies have been removed.
- **No Settings redirect / no `MANAGE_EXTERNAL_STORAGE`**:
  - On **Android 10 and below (API 24–29)**: uses the traditional `READ_EXTERNAL_STORAGE` runtime permission popup to scan local storage for `.cbr` files.
  - On **Android 11+ (API 30+)**: uses Android's built-in folder picker ("Use this folder → Allow") and single-file picker (`Open .cbr File`) with zero redirect to Settings.
- **Smooth reading**: Single-threaded serialized UnRAR decoding, cover & page disk caching, adjacent-page prefetching, swipe/tap page turning, LTR/RTL manga toggle, jump-to-page, page pinning, and eye-comfort themes (Daylight, Sepia, Soft Slate, OLED) with warmth/dimness edge swipes.
- **Zero `INTERNET` permission** in release builds.

## Build Release APK
```bash
npm test
cd android && ./gradlew assembleRelease
```

APK output: `android/app/build/outputs/apk/release/app-release.apk`
