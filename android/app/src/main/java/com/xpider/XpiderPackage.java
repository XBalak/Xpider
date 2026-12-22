package com.xpider;

import androidx.annotation.NonNull;

import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Registers Xpider's lightweight offline native modules for CBR comic reading:
 * - XpiderStorage (legacy runtime popup on Android <= 10, SAF folder/file picker on 11+, ACTION_VIEW)
 * - XpiderArchive (UnRAR C++ + ZIP fallback for .cbr archives + LRU disk cache)
 * - XpiderPrefs (SharedPreferences for themes, folders, and reading progress)
 * - XpiderZoomPage (native tiled BitmapRegionDecoder zoom/pan/fling comic page view)
 */
public class XpiderPackage implements ReactPackage {
    @NonNull
    @Override
    public List<NativeModule> createNativeModules(@NonNull ReactApplicationContext reactContext) {
        return Arrays.asList(
            new XpiderStorageModule(reactContext),
            new XpiderArchiveModule(reactContext),
            new XpiderPrefsModule(reactContext)
        );
    }

    @NonNull
    @Override
    public List<ViewManager> createViewManagers(@NonNull ReactApplicationContext reactContext) {
        return Collections.singletonList(new XpiderZoomPageManager());
    }
}
