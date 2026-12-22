package com.xpider;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

/**
 * Tiny persistent key-value preferences store (Android SharedPreferences).
 * Stores eye-comfort theme, warmth %, dimness %, sort order, and onboarding flag.
 */
public class XpiderPrefsModule extends ReactContextBaseJavaModule {
    public static final String MODULE_NAME = "XpiderPrefs";
    private static final String PREFS_NAME = "xpider_prefs";

    private final SharedPreferences prefs;

    public XpiderPrefsModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.prefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @NonNull
    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @ReactMethod
    public void getString(String key, Promise promise) {
        promise.resolve(prefs.getString(key, null));
    }

    @ReactMethod
    public void setString(String key, String value, Promise promise) {
        prefs.edit().putString(key, value).apply();
        promise.resolve(null);
    }

    @ReactMethod
    public void remove(String key, Promise promise) {
        prefs.edit().remove(key).apply();
        promise.resolve(null);
    }
}
