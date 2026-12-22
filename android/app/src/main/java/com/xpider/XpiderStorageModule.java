package com.xpider;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;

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
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Android storage module strictly for `.cbr` comic files present on the user's device:
 * - Android 7-10 (API 24-29): READ_EXTERNAL_STORAGE runtime popup + multi-volume scan.
 * - Android 11+ (API 30+): MANAGE_EXTERNAL_STORAGE (All Files Access) for automatic phone-wide
 *   discovery, with SAF folder/file pickers kept cleanly as backup.
 * - Never copies or stores original `.cbr` files inside app-private filesDir.
 * - Skips `.nomedia` folders, hidden dot-entries, and Android/data + Android/obb.
 * - Handles ACTION_VIEW / ACTION_SEND cold and warm launches off the main thread, surfacing
 *   clear unsupported-format errors for any non-`.cbr` file.
 */
public class XpiderStorageModule extends ReactContextBaseJavaModule implements ActivityEventListener {
    public static final String MODULE_NAME = "XpiderStorage";
    private static final int REQUEST_CODE_PICK_FOLDER = 9104;
    private static final int REQUEST_CODE_STORAGE_PERMISSION = 9105;
    private static final int REQUEST_CODE_PICK_CBR_FILE = 9106;
    private static final String EVENT_EXTERNAL_FILE = "XpiderExternalFileOpened";
    private static final String EVENT_EXTERNAL_FILE_ERROR = "XpiderExternalFileError";
    private static final String LEGACY_MANAGED_LIBRARY_DIR = "xpider_library";
    private static final String SOURCE_SAF_PERSISTABLE = "SAF_PERSISTABLE";
    private static final String SOURCE_LEGACY_FILE = "LEGACY_FILE";
    private static final String SOURCE_TEMP_SESSION = "TEMP_SESSION";
    private static final int MAX_SCAN_FILES = 10000;

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Object intentLock = new Object();
    private final Set<String> inFlightIntentKeys = new HashSet<>();
    private Promise pendingFolderPromise = null;
    private Promise pendingFilePromise = null;
    private WritableMap pendingInitialFile = null;
    private String pendingInitialError = null;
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
        promise.resolve(isLegacyStorageSdk() ? "LEGACY_PERMISSION" : "ALL_FILES_ACCESS");
    }

    @ReactMethod
    public void hasStoragePermission(Promise promise) {
        promise.resolve(hasFullDeviceStorageAccess());
    }

    @ReactMethod
    public void requestStoragePermission(Promise promise) {
        if (hasFullDeviceStorageAccess()) {
            promise.resolve(true);
            return;
        }
        Activity activity = getReactApplicationContext().getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Cannot request storage permission without an active Activity.");
            return;
        }

        if (!isLegacyStorageSdk()) {
            // Android 11+ has no OS runtime popup for All Files Access; open the app's toggle directly.
            try {
                Intent appIntent = new Intent(
                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + getReactApplicationContext().getPackageName())
                );
                activity.startActivity(appIntent);
                promise.resolve(false);
                return;
            } catch (Exception primaryFailure) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    activity.startActivity(fallback);
                    promise.resolve(false);
                    return;
                } catch (Exception fallbackFailure) {
                    promise.reject(
                        "SETTINGS_ERROR",
                        "Unable to open All Files Access settings. You can still choose a folder manually.",
                        fallbackFailure
                    );
                    return;
                }
            }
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
            if (!hasFullDeviceStorageAccess()) {
                promise.resolve(Arguments.createArray());
                return;
            }
            try {
                List<File> volumeRoots = collectMountedStorageRoots();
                WritableArray results = Arguments.createArray();
                Set<String> visitedDirs = new HashSet<>();
                Set<String> seenFiles = new HashSet<>();
                int foundCount = 0;

                for (File root : volumeRoots) {
                    if (foundCount >= MAX_SCAN_FILES) {
                        break;
                    }
                    String rootPath = root.getAbsolutePath();
                    String restrictedData = rootPath + "/Android/data";
                    String restrictedObb = rootPath + "/Android/obb";
                    Deque<File> stack = new ArrayDeque<>();
                    stack.push(root);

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
                                if (abs.equals(restrictedData) || abs.equals(restrictedObb)) {
                                    continue;
                                }
                                stack.push(child);
                                continue;
                            }
                            if (!child.isFile() || child.length() <= 0L || !isCbrFilename(name)) {
                                continue;
                            }
                            String fileCanonical;
                            try {
                                fileCanonical = child.getCanonicalPath();
                            } catch (Exception ignored) {
                                fileCanonical = child.getAbsolutePath();
                            }
                            if (!seenFiles.add(fileCanonical)) {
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
                            map.putString("sourceType", SOURCE_LEGACY_FILE);
                            results.pushMap(map);
                            foundCount++;
                        }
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
                                Uri rawFileUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                                File canonicalFile = resolveCanonicalFile(rawFileUri);
                                Uri effectiveUri = canonicalFile != null ? Uri.fromFile(canonicalFile) : rawFileUri;
                                long effectiveSize = canonicalFile != null ? canonicalFile.length() : size;
                                long effectiveMod = canonicalFile != null && canonicalFile.lastModified() > 0L
                                    ? canonicalFile.lastModified()
                                    : lastMod;
                                String effectiveSourceType = canonicalFile != null
                                    ? SOURCE_LEGACY_FILE
                                    : SOURCE_SAF_PERSISTABLE;
                                WritableMap map = Arguments.createMap();
                                map.putString("uri", effectiveUri.toString());
                                map.putString("name", name);
                                map.putDouble("sizeBytes", (double) effectiveSize);
                                map.putDouble("lastModified", (double) effectiveMod);
                                map.putString("folderName", node.folderName);
                                map.putString("sourceType", effectiveSourceType);
                                folderFiles.pushMap(map);
                            }
                        }
                    } catch (SecurityException se) {
                        throw se;
                    } catch (Exception ignored) {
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
    public void resolveCanonicalUri(String uriString, Promise promise) {
        ioExecutor.execute(() -> {
            try {
                if (uriString == null || uriString.isEmpty()) {
                    promise.resolve(null);
                    return;
                }
                Uri uri = Uri.parse(uriString);
                if ("file".equals(uri.getScheme())) {
                    String path = uri.getPath();
                    if (path != null && !path.isEmpty()) {
                        File f = new File(path);
                        if (f.exists() && f.isFile()) {
                            promise.resolve(Uri.fromFile(f.getCanonicalFile()).toString());
                            return;
                        }
                    }
                    promise.resolve(null);
                    return;
                }
                File canonical = resolveCanonicalFile(uri);
                promise.resolve(canonical != null ? Uri.fromFile(canonical).toString() : null);
            } catch (Exception e) {
                promise.resolve(null);
            }
        });
    }

    @ReactMethod
    public void fileExists(String uriString, Promise promise) {
        ioExecutor.execute(() -> {
            try {
                if (uriString == null || uriString.isEmpty()) {
                    promise.resolve(false);
                    return;
                }
                Uri uri = Uri.parse(uriString);
                if ("file".equals(uri.getScheme())) {
                    String path = uri.getPath();
                    if (path == null || path.isEmpty()) {
                        promise.resolve(false);
                        return;
                    }
                    File file = new File(path);
                    promise.resolve(file.exists() && file.isFile() && file.canRead());
                    return;
                }
                if ("content".equals(uri.getScheme())) {
                    ContentResolver resolver = getReactApplicationContext().getContentResolver();
                    try (ParcelFileDescriptor pfd = resolver.openFileDescriptor(uri, "r")) {
                        promise.resolve(pfd != null);
                    } catch (Exception e) {
                        promise.resolve(false);
                    }
                    return;
                }
                promise.resolve(false);
            } catch (Exception e) {
                promise.resolve(false);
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

    /**
     * Kept solely so any legacy MANAGED_LOCAL entry created by an earlier build can be removed cleanly.
     * New versions of Xpider never copy original `.cbr` files into filesDir.
     */
    @ReactMethod
    public void deleteManagedFile(String uriString, Promise promise) {
        ioExecutor.execute(() -> {
            try {
                if (uriString == null || uriString.isEmpty()) {
                    promise.resolve(false);
                    return;
                }
                Uri uri = Uri.parse(uriString);
                if (!"file".equals(uri.getScheme()) || uri.getPath() == null) {
                    promise.resolve(false);
                    return;
                }
                File libraryDir = new File(getReactApplicationContext().getFilesDir(), LEGACY_MANAGED_LIBRARY_DIR).getCanonicalFile();
                File target = new File(uri.getPath()).getCanonicalFile();
                File parent = target.getParentFile();
                if (parent == null || !libraryDir.equals(parent)) {
                    promise.resolve(false);
                    return;
                }
                boolean deleted = target.exists() && target.isFile() && target.delete();
                promise.resolve(deleted);
            } catch (Exception e) {
                promise.resolve(false);
            }
        });
    }

    @ReactMethod
    public void getInitialOpenedFile(Promise promise) {
        WritableMap queuedFile = null;
        String queuedError = null;
        synchronized (intentLock) {
            if (pendingInitialFile != null) {
                queuedFile = pendingInitialFile;
                pendingInitialFile = null;
            } else if (pendingInitialError != null) {
                queuedError = pendingInitialError;
                pendingInitialError = null;
            }
        }
        if (queuedFile != null) {
            promise.resolve(queuedFile);
            return;
        }
        if (queuedError != null) {
            promise.reject("UNSUPPORTED_FILE", queuedError);
            return;
        }

        Activity activity = getReactApplicationContext().getCurrentActivity();
        if (activity == null) {
            promise.resolve(null);
            return;
        }
        Intent intent = activity.getIntent();
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            promise.resolve(null);
            return;
        }
        String action = intent.getAction();
        Uri data = extractUriFromIntent(intent);
        if (data == null || (!Intent.ACTION_VIEW.equals(action) && !Intent.ACTION_SEND.equals(action))) {
            promise.resolve(null);
            return;
        }

        String intentKey = action + "|" + data.toString();
        String mimeType = intent.getType();
        synchronized (intentLock) {
            if (inFlightIntentKeys.contains(intentKey) || intentKey.equals(lastConsumedIntentKey)) {
                promise.resolve(null);
                return;
            }
            inFlightIntentKeys.add(intentKey);
        }

        ioExecutor.execute(() -> {
            try {
                WritableMap result = resolveExternalFileDescriptor(data, mimeType);
                synchronized (intentLock) {
                    lastConsumedIntentKey = intentKey;
                    inFlightIntentKeys.remove(intentKey);
                }
                promise.resolve(result);
            } catch (UnsupportedFileException ufe) {
                synchronized (intentLock) {
                    lastConsumedIntentKey = intentKey;
                    inFlightIntentKeys.remove(intentKey);
                }
                promise.reject("UNSUPPORTED_FILE", ufe.getMessage(), ufe);
            } catch (Exception e) {
                synchronized (intentLock) {
                    inFlightIntentKeys.remove(intentKey);
                }
                promise.reject("OPEN_ERROR", "Unable to open this file.", e);
            }
        });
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
            // Capture persistable read grant synchronously before leaving onActivityResult.
            boolean hasPersistableGrant = false;
            if ("content".equals(fileUri.getScheme())) {
                hasPersistableGrant = takePersistableReadPermission(resolver, fileUri, data.getFlags());
            }
            final boolean persisted = hasPersistableGrant;

            ioExecutor.execute(() -> {
                try {
                    String name = resolveBestFilename(resolver, fileUri);
                    if (!isCbrFilename(name)) {
                        promise.reject("NOT_CBR_FILE", buildUnsupportedFormatMessage(name));
                        return;
                    }
                    WritableMap fileMap = buildFileDescriptor(resolver, fileUri, name, persisted);
                    promise.resolve(fileMap);
                } catch (Exception e) {
                    promise.reject("OPEN_ERROR", "Unable to open this .cbr comic file.", e);
                }
            });
        }
    }

    @Override
    public void onNewIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        String action = intent.getAction();
        Uri data = extractUriFromIntent(intent);
        if (data == null || (!Intent.ACTION_VIEW.equals(action) && !Intent.ACTION_SEND.equals(action))) {
            return;
        }

        String intentKey = action + "|" + data.toString();
        String mimeType = intent.getType();
        synchronized (intentLock) {
            if (inFlightIntentKeys.contains(intentKey)) {
                return;
            }
            inFlightIntentKeys.add(intentKey);
        }

        // Resolve metadata off the main thread so slow cloud providers never trigger ANR.
        ioExecutor.execute(() -> {
            try {
                WritableMap fileMap = resolveExternalFileDescriptor(data, mimeType);
                synchronized (intentLock) {
                    lastConsumedIntentKey = intentKey;
                    inFlightIntentKeys.remove(intentKey);
                }
                emitOrQueueExternalFile(fileMap);
            } catch (UnsupportedFileException ufe) {
                synchronized (intentLock) {
                    lastConsumedIntentKey = intentKey;
                    inFlightIntentKeys.remove(intentKey);
                }
                emitOrQueueExternalError(ufe.getMessage());
            } catch (Exception e) {
                synchronized (intentLock) {
                    inFlightIntentKeys.remove(intentKey);
                }
                emitOrQueueExternalError("Unable to open this file.");
            }
        });
    }

    private WritableMap resolveExternalFileDescriptor(Uri uri, @Nullable String mimeType)
        throws UnsupportedFileException {
        ContentResolver resolver = getReactApplicationContext().getContentResolver();
        String name = resolveBestFilename(resolver, uri);
        String ext = extractExtension(name);

        if (!isCbrFilename(name)) {
            // Only accept an extensionless filename if the sender explicitly declared a .cbr MIME type.
            if (ext.isEmpty() && isExplicitCbrMimeType(mimeType)) {
                name = (name.isEmpty() ? "Comic" : name) + ".cbr";
            } else {
                throw new UnsupportedFileException(buildUnsupportedFormatMessage(name));
            }
        }

        // External ACTION_VIEW / ACTION_SEND content:// URIs are never copied to filesDir.
        // Real file:// paths reference the device file directly; temporary content:// URIs open
        // as TEMP_SESSION (and JS matches against any already-scanned device file with the same
        // filename and size).
        return buildFileDescriptor(resolver, uri, name, false);
    }

    private WritableMap buildFileDescriptor(
        ContentResolver resolver,
        Uri uri,
        String name,
        boolean hasVerifiedPersistableGrant
    ) {
        Uri effectiveUri = uri;
        String sourceType;
        String folderName = "Opened Files";
        long size = 0L;
        long lastMod = 0L;

        if ("file".equals(uri.getScheme())) {
            sourceType = SOURCE_LEGACY_FILE;
            if (uri.getPath() != null) {
                File f = new File(uri.getPath());
                if (f.exists() && f.isFile()) {
                    try {
                        File canonical = f.getCanonicalFile();
                        effectiveUri = Uri.fromFile(canonical);
                        size = canonical.length();
                        lastMod = canonical.lastModified();
                        File parent = canonical.getParentFile();
                        if (parent != null && !parent.getName().isEmpty()) {
                            folderName = parent.getName();
                        }
                    } catch (Exception ignored) {
                    }
                }
            }
        } else {
            File canonical = resolveCanonicalFile(uri);
            if (canonical != null) {
                effectiveUri = Uri.fromFile(canonical);
                sourceType = SOURCE_LEGACY_FILE;
                size = canonical.length();
                lastMod = canonical.lastModified();
                File parent = canonical.getParentFile();
                if (parent != null && !parent.getName().isEmpty()) {
                    folderName = parent.getName();
                }
            } else if (hasVerifiedPersistableGrant) {
                sourceType = SOURCE_SAF_PERSISTABLE;
            } else {
                sourceType = SOURCE_TEMP_SESSION;
            }
        }

        if (size <= 0L) {
            size = resolveFileSize(resolver, uri);
        }
        if (lastMod <= 0L) {
            lastMod = resolveLastModified(resolver, uri);
        }

        WritableMap fileMap = Arguments.createMap();
        fileMap.putString("uri", effectiveUri.toString());
        fileMap.putString("name", name);
        fileMap.putDouble("sizeBytes", (double) size);
        fileMap.putDouble("lastModified", (double) lastMod);
        fileMap.putString("folderName", folderName);
        fileMap.putString("sourceType", sourceType);
        return fileMap;
    }

    @Nullable
    private File resolveCanonicalFile(Uri uri) {
        if (!"content".equals(uri.getScheme())) {
            return null;
        }
        String authority = uri.getAuthority();
        if (authority == null) {
            return null;
        }

        try {
            if ("com.android.externalstorage.documents".equals(authority)) {
                if (!DocumentsContract.isDocumentUri(getReactApplicationContext(), uri)) {
                    return null;
                }
                String docId = DocumentsContract.getDocumentId(uri);
                if (docId == null) {
                    return null;
                }
                int colon = docId.indexOf(':');
                if (colon <= 0) {
                    return null;
                }
                String volumeId = docId.substring(0, colon);
                String relPath = docId.substring(colon + 1);
                if (relPath.isEmpty()) {
                    return null;
                }

                File baseDir = resolveVolumeBaseDir(volumeId);
                if (baseDir == null) {
                    return null;
                }
                File baseCanonical = baseDir.getCanonicalFile();
                File candidate = new File(baseCanonical, relPath).getCanonicalFile();
                String basePath = baseCanonical.getPath();
                String candidatePath = candidate.getPath();
                if (!candidatePath.startsWith(basePath + File.separator)) {
                    return null;
                }
                if (candidate.exists() && candidate.isFile() && candidate.canRead()) {
                    return candidate;
                }
                return null;
            }

            if ("com.android.providers.downloads.documents".equals(authority)) {
                if (!DocumentsContract.isDocumentUri(getReactApplicationContext(), uri)) {
                    return null;
                }
                String docId = DocumentsContract.getDocumentId(uri);
                if (docId != null && docId.startsWith("raw:")) {
                    File rawFile = new File(docId.substring(4)).getCanonicalFile();
                    if (rawFile.exists() && rawFile.isFile() && rawFile.canRead()) {
                        return rawFile;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    @Nullable
    private File resolveVolumeBaseDir(String volumeId) {
        if ("primary".equalsIgnoreCase(volumeId)) {
            return Environment.getExternalStorageDirectory();
        }
        try {
            StorageManager sm = (StorageManager) getReactApplicationContext()
                .getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                List<StorageVolume> volumes = sm.getStorageVolumes();
                for (StorageVolume vol : volumes) {
                    if (vol != null
                        && Environment.MEDIA_MOUNTED.equals(vol.getState())
                        && volumeId.equalsIgnoreCase(vol.getUuid())) {
                        return vol.getDirectory();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        File fallback = new File("/storage/" + volumeId);
        return fallback.exists() && fallback.isDirectory() ? fallback : null;
    }

    private void emitOrQueueExternalFile(WritableMap fileMap) {
        try {
            if (getReactApplicationContext().hasActiveReactInstance()) {
                getReactApplicationContext()
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit(EVENT_EXTERNAL_FILE, fileMap);
            } else {
                synchronized (intentLock) {
                    pendingInitialFile = fileMap;
                }
            }
        } catch (Exception ignored) {
            synchronized (intentLock) {
                pendingInitialFile = fileMap;
            }
        }
    }

    private void emitOrQueueExternalError(String message) {
        String safe = (message != null && !message.isEmpty())
            ? message
            : "Unsupported file format. Xpider only supports .cbr comic files.";
        try {
            if (getReactApplicationContext().hasActiveReactInstance()) {
                getReactApplicationContext()
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit(EVENT_EXTERNAL_FILE_ERROR, safe);
            } else {
                synchronized (intentLock) {
                    pendingInitialError = safe;
                }
            }
        } catch (Exception ignored) {
            synchronized (intentLock) {
                pendingInitialError = safe;
            }
        }
    }

    private List<File> collectMountedStorageRoots() {
        List<File> roots = new ArrayList<>();
        Set<String> seenCanonical = new HashSet<>();

        File primary = Environment.getExternalStorageDirectory();
        addUniqueReadableDir(primary, roots, seenCanonical);

        try {
            StorageManager sm = (StorageManager) getReactApplicationContext()
                .getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                List<StorageVolume> volumes = sm.getStorageVolumes();
                for (StorageVolume vol : volumes) {
                    if (vol != null && Environment.MEDIA_MOUNTED.equals(vol.getState())) {
                        addUniqueReadableDir(vol.getDirectory(), roots, seenCanonical);
                    }
                }
            } else {
                File[] appDirs = getReactApplicationContext().getExternalFilesDirs(null);
                if (appDirs != null) {
                    for (File appDir : appDirs) {
                        File volRoot = deriveVolumeRootFromAppDir(appDir);
                        addUniqueReadableDir(volRoot, roots, seenCanonical);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return roots;
    }

    @Nullable
    private static File deriveVolumeRootFromAppDir(@Nullable File appDir) {
        if (appDir == null) {
            return null;
        }
        // Typically: /storage/<id>/Android/data/<pkg>/files
        File cur = appDir;
        for (int i = 0; i < 4 && cur != null; i++) {
            cur = cur.getParentFile();
        }
        return cur;
    }

    private static void addUniqueReadableDir(
        @Nullable File dir,
        List<File> roots,
        Set<String> seenCanonical
    ) {
        if (dir == null || !dir.exists() || !dir.isDirectory()) {
            return;
        }
        try {
            String canonical = dir.getCanonicalPath();
            if (seenCanonical.add(canonical)) {
                roots.add(dir);
            }
        } catch (Exception ignored) {
        }
    }

    @Nullable
    private Uri extractUriFromIntent(Intent intent) {
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            Uri direct = intent.getData();
            if (direct != null) {
                return direct;
            }
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri streamUri = getStreamExtraCompat(intent);
            if (streamUri != null) {
                return streamUri;
            }
        }

        ClipData clipData = intent.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
            ClipData.Item item = clipData.getItemAt(0);
            if (item != null && item.getUri() != null) {
                return item.getUri();
            }
        }
        return null;
    }

    @Nullable
    @SuppressWarnings("deprecation")
    private Uri getStreamExtraCompat(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    private boolean takePersistableReadPermission(ContentResolver resolver, Uri uri, int intentFlags) {
        if ((intentFlags & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) == 0) {
            return false;
        }
        int takeFlags = intentFlags & Intent.FLAG_GRANT_READ_URI_PERMISSION;
        if (takeFlags == 0) {
            takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
        }
        try {
            resolver.takePersistableUriPermission(uri, takeFlags);
            return hasPersistedReadPermission(resolver, uri);
        } catch (SecurityException ignored) {
            return false;
        }
    }

    private boolean hasPersistedReadPermission(ContentResolver resolver, Uri targetUri) {
        try {
            List<UriPermission> permissions = resolver.getPersistedUriPermissions();
            for (UriPermission perm : permissions) {
                if (perm != null && perm.isReadPermission() && targetUri.equals(perm.getUri())) {
                    return true;
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private boolean isLegacyStorageSdk() {
        return Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q;
    }

    private boolean hasFullDeviceStorageAccess() {
        if (isLegacyStorageSdk()) {
            return ContextCompat.checkSelfPermission(
                getReactApplicationContext(),
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED;
        }
        return Environment.isExternalStorageManager();
    }

    private String resolveBestFilename(ContentResolver resolver, Uri uri) {
        String name = resolveDisplayName(resolver, uri);
        if (name == null || name.isEmpty()) {
            String segment = uri.getLastPathSegment();
            if (segment != null && !segment.isEmpty()) {
                int slash = segment.lastIndexOf('/');
                name = slash >= 0 ? segment.substring(slash + 1) : segment;
            }
        }
        return name == null ? "" : name.trim();
    }

    private static boolean isCbrFilename(@Nullable String filename) {
        if (filename == null || filename.isEmpty()) {
            return false;
        }
        return filename.trim().toLowerCase(Locale.ROOT).endsWith(".cbr");
    }

    private static boolean isExplicitCbrMimeType(@Nullable String mimeType) {
        if (mimeType == null || mimeType.isEmpty()) {
            return false;
        }
        String lower = mimeType.toLowerCase(Locale.ROOT);
        return "application/x-cbr".equals(lower)
            || "application/vnd.comicbook-rar".equals(lower)
            || "application/x-comicbook-rar".equals(lower)
            || "application/comicbook-rar".equals(lower);
    }

    private static String extractExtension(@Nullable String filename) {
        if (filename == null || filename.isEmpty()) {
            return "";
        }
        int dot = filename.lastIndexOf('.');
        if (dot < 0 || dot == filename.length() - 1) {
            return "";
        }
        String ext = filename.substring(dot).toLowerCase(Locale.ROOT);
        return ext.length() <= 10 ? ext : "";
    }

    private static String buildUnsupportedFormatMessage(@Nullable String filename) {
        String ext = extractExtension(filename);
        if (!ext.isEmpty()) {
            return "Unsupported file format (" + ext + "). Xpider only supports .cbr comic files.";
        }
        return "Unsupported file format. Xpider only supports .cbr comic files.";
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

    private static final class UnsupportedFileException extends Exception {
        UnsupportedFileException(String message) {
            super(message);
        }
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
