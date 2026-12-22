package com.xpider;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.facebook.react.bridge.ActivityEventListener;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.facebook.react.modules.core.PermissionAwareActivity;
import com.facebook.react.modules.core.PermissionListener;

import java.io.File;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Simple Android storage module strictly for `.cbr` comic files.
 * - Android 10 and below (API 24-29): traditional READ_EXTERNAL_STORAGE runtime popup + local scan.
 * - Android 11+ (API 30+): built-in folder picker (ACTION_OPEN_DOCUMENT_TREE) and file picker
 *   (ACTION_OPEN_DOCUMENT) with persistable read grants — never redirects to Settings.
 * - Handles ACTION_VIEW ("Open With Xpider") cold and warm launches strictly for `.cbr` files.
 */
public class XpiderStorageModule extends ReactContextBaseJavaModule implements ActivityEventListener {
    public static final String MODULE_NAME = "XpiderStorage";
    private static final int REQUEST_CODE_PICK_FOLDER = 9104;
    private static final int REQUEST_CODE_STORAGE_PERMISSION = 9105;
    private static final int REQUEST_CODE_PICK_CBR_FILE = 9106;
    private static final String EVENT_EXTERNAL_FILE = "XpiderExternalFileOpened";
    private static final int MAX_SCAN_FILES = 10000;

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private Promise pendingFolderPromise = null;
    private Promise pendingFilePromise = null;
    private WritableMap pendingInitialFile = null;
    private String lastConsumedIntentKey = null;

    public XpiderStorageModule(ReactApplicationContext reactContext) {
        super(reactContext);
        reactContext.addActivityEventListener(this);
    }

    @NonNull
    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @ReactMethod
    public void addListener(String eventName) {
        // Required for React Native EventEmitter compatibility
    }

    @ReactMethod
    public void removeListeners(int count) {
        // Required for React Native EventEmitter compatibility
    }

    @ReactMethod
    public void getStorageMode(Promise promise) {
        promise.resolve(isLegacyStorageSdk() ? "LEGACY_PERMISSION" : "SCOPED_PICKER");
    }

    @ReactMethod
    public void hasStoragePermission(Promise promise) {
        promise.resolve(isLegacyPermissionGranted());
    }

    @ReactMethod
    public void requestStoragePermission(Promise promise) {
        if (!isLegacyStorageSdk()) {
            // Android 11+ does not allow a classic runtime popup for non-media `.cbr` files.
            // Return false cleanly instead of redirecting the user to Settings.
            promise.resolve(false);
            return;
        }
        if (isLegacyPermissionGranted()) {
            promise.resolve(true);
            return;
        }
        Activity activity = getReactApplicationContext().getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Cannot request storage permission without an active Activity.");
            return;
        }
        if (activity instanceof PermissionAwareActivity) {
            PermissionAwareActivity permActivity = (PermissionAwareActivity) activity;
            try {
                permActivity.requestPermissions(
                    new String[]{Manifest.permission.READ_EXTERNAL_STORAGE},
                    REQUEST_CODE_STORAGE_PERMISSION,
                    new PermissionListener() {
                        @Override
                        public boolean onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
                            if (requestCode != REQUEST_CODE_STORAGE_PERMISSION) {
                                return false;
                            }
                            boolean granted = grantResults.length > 0
                                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
                            promise.resolve(granted);
                            return true;
                        }
                    }
                );
            } catch (Exception e) {
                promise.reject("PERMISSION_ERROR", "Unable to show permission dialog: " + e.getMessage(), e);
            }
            return;
        }
        promise.resolve(false);
    }

    @ReactMethod
    public void scanDeviceStorage(Promise promise) {
        ioExecutor.execute(() -> {
            if (!isLegacyStorageSdk() || !isLegacyPermissionGranted()) {
                promise.resolve(Arguments.createArray());
                return;
            }
            try {
                File root = Environment.getExternalStorageDirectory();
                WritableArray results = Arguments.createArray();
                if (root == null || !root.exists() || !root.isDirectory()) {
                    promise.resolve(results);
                    return;
                }

                String rootPath = root.getAbsolutePath();
                Set<String> visitedDirs = new HashSet<>();
                Deque<File> stack = new ArrayDeque<>();
                stack.push(root);
                int foundCount = 0;

                while (!stack.isEmpty() && foundCount < MAX_SCAN_FILES) {
                    File dir = stack.pop();
                    String canonical;
                    try {
                        canonical = dir.getCanonicalPath();
                    } catch (Exception ignored) {
                        continue;
                    }
                    if (!visitedDirs.add(canonical)) {
                        continue;
                    }

                    File[] children = dir.listFiles();
                    if (children == null || children.length == 0) {
                        continue;
                    }

                    boolean hasNoMedia = false;
                    for (File child : children) {
                        if (child != null && ".nomedia".equalsIgnoreCase(child.getName())) {
                            hasNoMedia = true;
                            break;
                        }
                    }
                    if (hasNoMedia) {
                        continue;
                    }

                    for (File child : children) {
                        if (child == null || foundCount >= MAX_SCAN_FILES) {
                            continue;
                        }
                        String name = child.getName();
                        if (name.startsWith(".")) {
                            continue;
                        }
                        if (child.isDirectory()) {
                            String abs = child.getAbsolutePath();
                            if (abs.equals(rootPath + "/Android/data") || abs.equals(rootPath + "/Android/obb")) {
                                continue;
                            }
                            stack.push(child);
                            continue;
                        }
                        if (!child.isFile() || child.length() <= 0L || !isCbrFilename(name)) {
                            continue;
                        }
                        String parentName = dir.getAbsolutePath().equals(rootPath)
                            ? "Device Storage"
                            : dir.getName();
                        WritableMap map = Arguments.createMap();
                        map.putString("uri", Uri.fromFile(child).toString());
                        map.putString("name", name);
                        map.putDouble("sizeBytes", (double) child.length());
                        map.putDouble("lastModified", (double) child.lastModified());
                        map.putString("folderName", parentName);
                        results.pushMap(map);
                        foundCount++;
                    }
                }

                promise.resolve(results);
            } catch (SecurityException se) {
                promise.reject("PERMISSION_DENIED", "Storage access was denied by Android.", se);
            } catch (Exception e) {
                promise.reject("SCAN_ERROR", "Unable to scan device storage: " + e.getMessage(), e);
            }
        });
    }

    @ReactMethod
    public void pickFolder(Promise promise) {
        Activity activity = getReactApplicationContext().getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Cannot open folder picker without an active Activity.");
            return;
        }
        if (pendingFolderPromise != null) {
            pendingFolderPromise.resolve(null);
            pendingFolderPromise = null;
        }
        pendingFolderPromise = promise;

        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION |
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        try {
            activity.startActivityForResult(intent, REQUEST_CODE_PICK_FOLDER);
        } catch (Exception e) {
            pendingFolderPromise = null;
            promise.reject("PICKER_ERROR", "Unable to open folder picker: " + e.getMessage(), e);
        }
    }

    @ReactMethod
    public void pickCbrFile(Promise promise) {
        Activity activity = getReactApplicationContext().getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Cannot open file picker without an active Activity.");
            return;
        }
        if (pendingFilePromise != null) {
            pendingFilePromise.resolve(null);
            pendingFilePromise = null;
        }
        pendingFilePromise = promise;

        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Use */* because Android file managers inconsistently classify .cbr MIME types
        intent.setType("*/*");
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        try {
            activity.startActivityForResult(intent, REQUEST_CODE_PICK_CBR_FILE);
        } catch (Exception e) {
            pendingFilePromise = null;
            promise.reject("PICKER_ERROR", "Unable to open file picker: " + e.getMessage(), e);
        }
    }

    @ReactMethod
    public void listEntries(String treeUriString, boolean recursive, Promise promise) {
        ioExecutor.execute(() -> {
            try {
                ContentResolver resolver = getReactApplicationContext().getContentResolver();
                Uri treeUri = Uri.parse(treeUriString);
                String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                String rootName = resolveDisplayName(
                    resolver,
                    DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId)
                );

                WritableArray results = Arguments.createArray();
                Deque<FolderNode> stack = new ArrayDeque<>();
                Set<String> visitedDocIds = new HashSet<>();
                stack.push(new FolderNode(rootDocId, rootName != null && !rootName.isEmpty() ? rootName : "Comics"));

                String[] projection = new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED
                };

                int foundCount = 0;
                while (!stack.isEmpty() && foundCount < MAX_SCAN_FILES) {
                    FolderNode node = stack.pop();
                    if (!visitedDocIds.add(node.docId)) {
                        continue;
                    }
                    Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, node.docId);

                    Set<String> childDirs = new HashSet<>();
                    WritableArray folderFiles = Arguments.createArray();
                    boolean hasNoMedia = false;

                    try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
                        if (cursor == null) {
                            continue;
                        }
                        int idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                        int nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                        int mimeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
                        int sizeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE);
                        int modIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);

                        while (cursor.moveToNext()) {
                            String docId = idIdx >= 0 ? cursor.getString(idIdx) : null;
                            String name = nameIdx >= 0 ? cursor.getString(nameIdx) : null;
                            String mime = mimeIdx >= 0 ? cursor.getString(mimeIdx) : "";
                            long size = sizeIdx >= 0 && !cursor.isNull(sizeIdx) ? cursor.getLong(sizeIdx) : 0L;
                            long lastMod = modIdx >= 0 && !cursor.isNull(modIdx) ? cursor.getLong(modIdx) : 0L;

                            if (docId == null || name == null) {
                                continue;
                            }
                            if (".nomedia".equalsIgnoreCase(name)) {
                                hasNoMedia = true;
                                break;
                            }
                            if (name.startsWith(".")) {
                                continue;
                            }

                            boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                            if (isDir) {
                                if (recursive) {
                                    childDirs.add(docId + "\0" + name);
                                }
                            } else if (isCbrFilename(name) && size > 0L) {
                                Uri fileUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                                WritableMap map = Arguments.createMap();
                                map.putString("uri", fileUri.toString());
                                map.putString("name", name);
                                map.putDouble("sizeBytes", (double) size);
                                map.putDouble("lastModified", (double) lastMod);
                                map.putString("folderName", node.folderName);
                                folderFiles.pushMap(map);
                            }
                        }
                    } catch (SecurityException se) {
                        throw se;
                    } catch (Exception ignored) {
                        // Skip unreadable subdirectory cleanly
                        continue;
                    }

                    if (hasNoMedia) {
                        continue;
                    }
                    for (int i = 0; i < folderFiles.size() && foundCount < MAX_SCAN_FILES; i++) {
                        com.facebook.react.bridge.ReadableMap item = folderFiles.getMap(i);
                        if (item != null) {
                            WritableMap copy = Arguments.createMap();
                            copy.merge(item);
                            results.pushMap(copy);
                            foundCount++;
                        }
                    }
                    for (String encoded : childDirs) {
                        int sep = encoded.indexOf('\0');
                        String childId = encoded.substring(0, sep);
                        String childName = encoded.substring(sep + 1);
                        stack.push(new FolderNode(childId, childName));
                    }
                }

                promise.resolve(results);
            } catch (SecurityException se) {
                promise.reject("PERMISSION_REVOKED", "Folder permission was removed. Re-select the folder to continue.", se);
            } catch (Exception e) {
                promise.reject("LIST_ERROR", "Failed to scan folder: " + e.getMessage(), e);
            }
        });
    }

    @ReactMethod
    public void releaseFolderPermission(String treeUriString, Promise promise) {
        try {
            if (treeUriString != null && treeUriString.startsWith("content://")) {
                ContentResolver resolver = getReactApplicationContext().getContentResolver();
                Uri uri = Uri.parse(treeUriString);
                resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            promise.resolve(null);
        } catch (Exception e) {
            promise.resolve(null);
        }
    }

    @ReactMethod
    public void getInitialOpenedFile(Promise promise) {
        if (pendingInitialFile != null) {
            WritableMap initial = pendingInitialFile;
            pendingInitialFile = null;
            promise.resolve(initial);
            return;
        }
        Activity activity = getReactApplicationContext().getCurrentActivity();
        if (activity != null) {
            WritableMap fromIntent = extractCbrFromIntent(activity.getIntent(), true);
            if (fromIntent != null) {
                promise.resolve(fromIntent);
                return;
            }
        }
        promise.resolve(null);
    }

    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, @Nullable Intent data) {
        if (requestCode == REQUEST_CODE_PICK_FOLDER) {
            Promise promise = pendingFolderPromise;
            pendingFolderPromise = null;
            if (promise == null) {
                return;
            }
            if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
                promise.resolve(null);
                return;
            }

            Uri treeUri = data.getData();
            ContentResolver resolver = getReactApplicationContext().getContentResolver();
            takePersistableReadPermission(resolver, treeUri, data.getFlags());

            String displayName = extractFolderDisplayName(resolver, treeUri);
            WritableMap folder = Arguments.createMap();
            folder.putString("id", "saf-" + UUID.randomUUID().toString());
            folder.putString("uri", treeUri.toString());
            folder.putString("displayName", displayName);
            folder.putDouble("lastScannedAt", (double) System.currentTimeMillis());
            folder.putInt("fileCount", 0);
            promise.resolve(folder);
            return;
        }

        if (requestCode == REQUEST_CODE_PICK_CBR_FILE) {
            Promise promise = pendingFilePromise;
            pendingFilePromise = null;
            if (promise == null) {
                return;
            }
            if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
                promise.resolve(null);
                return;
            }

            Uri fileUri = data.getData();
            ContentResolver resolver = getReactApplicationContext().getContentResolver();
            String name = resolveDisplayName(resolver, fileUri);
            if (name == null || name.isEmpty()) {
                name = fileUri.getLastPathSegment();
            }
            if (!isCbrFilename(name)) {
                promise.reject("NOT_CBR_FILE", "Please select a .cbr comic file.");
                return;
            }

            takePersistableReadPermission(resolver, fileUri, data.getFlags());
            long size = resolveFileSize(resolver, fileUri);
            long lastMod = resolveLastModified(resolver, fileUri);

            WritableMap fileMap = Arguments.createMap();
            fileMap.putString("uri", fileUri.toString());
            fileMap.putString("name", name);
            fileMap.putDouble("sizeBytes", (double) size);
            fileMap.putDouble("lastModified", (double) lastMod);
            fileMap.putString("folderName", "Opened Files");
            promise.resolve(fileMap);
        }
    }

    @Override
    public void onNewIntent(Intent intent) {
        WritableMap fileMap = extractCbrFromIntent(intent, false);
        if (fileMap == null) {
            return;
        }
        try {
            if (getReactApplicationContext().hasActiveReactInstance()) {
                getReactApplicationContext()
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit(EVENT_EXTERNAL_FILE, fileMap);
            } else {
                pendingInitialFile = fileMap;
            }
        } catch (Exception ignored) {
            pendingInitialFile = fileMap;
        }
    }

    @Nullable
    private WritableMap extractCbrFromIntent(@Nullable Intent intent, boolean deduplicate) {
        if (intent == null) {
            return null;
        }
        String action = intent.getAction();
        Uri data = intent.getData();
        if (!Intent.ACTION_VIEW.equals(action) || data == null) {
            return null;
        }

        String intentKey = action + "|" + data.toString();
        if (deduplicate && intentKey.equals(lastConsumedIntentKey)) {
            return null;
        }

        ContentResolver resolver = getReactApplicationContext().getContentResolver();
        String name = resolveDisplayName(resolver, data);
        if (name == null || name.isEmpty()) {
            name = data.getLastPathSegment();
        }
        if (!isCbrFilename(name)) {
            return null;
        }

        lastConsumedIntentKey = intentKey;
        long size = resolveFileSize(resolver, data);
        long lastMod = resolveLastModified(resolver, data);

        WritableMap fileMap = Arguments.createMap();
        fileMap.putString("uri", data.toString());
        fileMap.putString("name", name);
        fileMap.putDouble("sizeBytes", (double) size);
        fileMap.putDouble("lastModified", (double) lastMod);
        fileMap.putString("folderName", "Opened Files");
        return fileMap;
    }

    private void takePersistableReadPermission(ContentResolver resolver, Uri uri, int intentFlags) {
        int takeFlags = intentFlags & Intent.FLAG_GRANT_READ_URI_PERMISSION;
        if (takeFlags == 0) {
            takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
        }
        try {
            resolver.takePersistableUriPermission(uri, takeFlags);
        } catch (SecurityException ignored) {
            // Virtual document providers may only allow temporary session grants.
        }
    }

    private boolean isLegacyStorageSdk() {
        return Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q;
    }

    private boolean isLegacyPermissionGranted() {
        if (!isLegacyStorageSdk()) {
            return false;
        }
        return ContextCompat.checkSelfPermission(
            getReactApplicationContext(),
            Manifest.permission.READ_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean isCbrFilename(@Nullable String filename) {
        if (filename == null || filename.isEmpty()) {
            return false;
        }
        String lower = filename.toLowerCase(Locale.ROOT);
        return lower.endsWith(".cbr");
    }

    @Nullable
    private String resolveDisplayName(ContentResolver resolver, Uri uri) {
        if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
            return new File(uri.getPath()).getName();
        }
        String[] projection = { OpenableColumns.DISPLAY_NAME };
        try (Cursor cursor = resolver.query(uri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0 && !cursor.isNull(idx)) {
                    return cursor.getString(idx);
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private long resolveFileSize(ContentResolver resolver, Uri uri) {
        if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
            return new File(uri.getPath()).length();
        }
        String[] projection = { OpenableColumns.SIZE };
        try (Cursor cursor = resolver.query(uri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (idx >= 0 && !cursor.isNull(idx)) {
                    return cursor.getLong(idx);
                }
            }
        } catch (Exception ignored) {
        }
        return 0L;
    }

    private long resolveLastModified(ContentResolver resolver, Uri uri) {
        if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
            long mod = new File(uri.getPath()).lastModified();
            if (mod > 0L) {
                return mod;
            }
        }
        String[] projection = { DocumentsContract.Document.COLUMN_LAST_MODIFIED };
        try (Cursor cursor = resolver.query(uri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                if (idx >= 0 && !cursor.isNull(idx)) {
                    return cursor.getLong(idx);
                }
            }
        } catch (Exception ignored) {
        }
        return System.currentTimeMillis();
    }

    private String extractFolderDisplayName(ContentResolver resolver, Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            String name = resolveDisplayName(resolver, docUri);
            if (name != null && !name.isEmpty()) {
                return name;
            }
            if (docId != null && docId.contains(":")) {
                String tail = docId.substring(docId.indexOf(':') + 1);
                if (!tail.isEmpty()) {
                    int slash = tail.lastIndexOf('/');
                    return slash >= 0 ? tail.substring(slash + 1) : tail;
                }
            }
        } catch (Exception ignored) {
        }
        String last = treeUri.getLastPathSegment();
        return (last != null && !last.isEmpty()) ? last : "Comics Folder";
    }

    private static final class FolderNode {
        final String docId;
        final String folderName;

        FolderNode(String docId, String folderName) {
            this.docId = docId;
            this.folderName = folderName;
        }
    }
}
