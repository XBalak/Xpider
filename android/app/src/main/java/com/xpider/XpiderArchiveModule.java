package com.xpider;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.StatFs;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;

/**
 * Lightweight native `.cbr` comic archive decoder for Android:
 * - Local-first source resolution: resolves/stages to local disk before container sniffing,
 *   indexing, or page extraction so stale content:// URIs are never re-queried unnecessarily.
 * - Uses random-access ZipFile for misnamed ZIP-based `.cbr` files instead of sequential ZipInputStream.
 * - Lazy-loads native C++ UnRAR (RARLAB) only when needed, on a single serialized worker thread.
 * - Uses UTF-8 byte arrays across JNI to prevent Modified-UTF-8 aborts on unusual entry names.
 * - Maps failures into typed error codes (SOURCE_EXPIRED, SOURCE_MISSING, INSUFFICIENT_STORAGE, etc.).
 */
public class XpiderArchiveModule extends ReactContextBaseJavaModule {
    public static final String MODULE_NAME = "XpiderArchive";

    private static final Object UNRAR_LOCK = new Object();
    private static volatile boolean unrarLoadAttempted = false;
    private static volatile boolean unrarLoaded = false;

    private static native byte[][] nativeListRarEntriesBytes(byte[] archivePathBytes) throws IOException;

    private static native boolean nativeExtractRarEntryToFileBytes(
        byte[] archivePathBytes,
        byte[] entryNameBytes,
        byte[] destPathBytes,
        long maxBytes
    ) throws IOException;

    private static boolean ensureUnrarLoaded() {
        if (unrarLoadAttempted) {
            return unrarLoaded;
        }
        synchronized (UNRAR_LOCK) {
            if (!unrarLoadAttempted) {
                unrarLoadAttempted = true;
                try {
                    System.loadLibrary("xpider_unrar");
                    unrarLoaded = true;
                } catch (Throwable ignored) {
                    unrarLoaded = false;
                }
            }
        }
        return unrarLoaded;
    }

    private static final String PAGE_CACHE_DIR = "xpider_pages";
    private static final String COVER_CACHE_DIR = "xpider_covers";
    private static final String SOURCE_CACHE_DIR = "xpider_sources";
    private static final long MAX_PAGE_CACHE_BYTES = 160L * 1024L * 1024L;
    private static final long MAX_COVER_CACHE_BYTES = 40L * 1024L * 1024L;
    private static final long MAX_SOURCE_CACHE_BYTES = 350L * 1024L * 1024L;
    private static final long MAX_SINGLE_ENTRY_BYTES = 40L * 1024L * 1024L;
    private static final long MIN_FREE_SPACE_HEADROOM_BYTES = 16L * 1024L * 1024L;
    private static final long ORPHAN_TMP_MAX_AGE_MS = 10L * 60L * 1000L;
    private static final int COPY_BUFFER_BYTES = 64 * 1024;
    private static final int MAX_COVER_WIDTH_PX = 520;
    private static final int MAX_INDEX_CACHE_SIZE = 24;
    private static final int HEADER_SNIFF_BYTES = 16;
    private static final String[] IMAGE_EXTENSIONS = new String[]{
        ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"
    };

    private static final class ArchiveException extends IOException {
        final String code;

        ArchiveException(String code, String message, @Nullable Throwable cause) {
            super(message, cause);
            this.code = code;
        }

        ArchiveException(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    // Single worker thread guarantees UnRAR global state is never accessed concurrently
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Map<String, CachedArchiveIndex> indexCache =
        Collections.synchronizedMap(new LinkedHashMap<String, CachedArchiveIndex>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, CachedArchiveIndex> eldest) {
                return size() > MAX_INDEX_CACHE_SIZE;
            }
        });

    private static final class EntryRef {
        final String displayName;
        final byte[] rawUtf8;

        EntryRef(String displayName, byte[] rawUtf8) {
            this.displayName = displayName;
            this.rawUtf8 = rawUtf8;
        }
    }

    private static final class CachedArchiveIndex {
        final String containerType; // "RAR" or "ZIP"
        final String localPath;
        final long fileStamp;
        final List<EntryRef> imageEntries;

        CachedArchiveIndex(String containerType, String localPath, long fileStamp, List<EntryRef> imageEntries) {
            this.containerType = containerType;
            this.localPath = localPath;
            this.fileStamp = fileStamp;
            this.imageEntries = imageEntries;
        }
    }

    public XpiderArchiveModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @NonNull
    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @ReactMethod
    public void getArchiveInfo(String uriString, Promise promise) {
        executor.execute(() -> {
            try {
                Uri uri = Uri.parse(uriString);
                CachedArchiveIndex index = getOrBuildIndex(uri);
                WritableMap result = Arguments.createMap();
                result.putInt("pageCount", index.imageEntries.size());
                result.putString("containerType", index.containerType);
                promise.resolve(result);
            } catch (ArchiveException ae) {
                promise.reject(ae.code, ae.getMessage(), ae);
            } catch (Exception e) {
                rejectClassified(promise, "ARCHIVE_INFO_ERROR", "Unable to open comic archive.", e);
            } catch (OutOfMemoryError oom) {
                promise.reject("OUT_OF_MEMORY", "Not enough memory to inspect this comic file.");
            }
        });
    }

    @ReactMethod
    public void extractCoverToCache(String uriString, String cacheKey, Promise promise) {
        executor.execute(() -> {
            try {
                String safeKey = sanitizeCacheKey(cacheKey);
                File coverDir = getCacheDir(COVER_CACHE_DIR);
                File target = new File(coverDir, safeKey + ".jpg");
                if (target.exists() && target.length() > 0) {
                    target.setLastModified(System.currentTimeMillis());
                    promise.resolve(Uri.fromFile(target).toString());
                    return;
                }

                Uri uri = Uri.parse(uriString);
                CachedArchiveIndex index = getOrBuildIndex(uri);
                if (index.imageEntries.isEmpty()) {
                    promise.reject("EMPTY_ARCHIVE", "No comic page images found in this .cbr file.");
                    return;
                }

                EntryRef coverEntry = pickCoverEntry(index.imageEntries);
                File tempRaw = new File(coverDir, "tmp_" + System.nanoTime() + ".img");
                try {
                    boolean found = extractEntryToFile(uri, index, coverEntry, tempRaw);
                    if (!found || !tempRaw.exists() || tempRaw.length() <= 0) {
                        promise.reject("ENTRY_NOT_FOUND", "Could not extract cover page from this comic.");
                        return;
                    }
                    writeCoverThumbnailJpeg(tempRaw, target);
                } finally {
                    tempRaw.delete();
                }

                trimCacheDir(coverDir, MAX_COVER_CACHE_BYTES, target);
                promise.resolve(Uri.fromFile(target).toString());
            } catch (ArchiveException ae) {
                promise.reject(ae.code, ae.getMessage(), ae);
            } catch (Exception e) {
                rejectClassified(promise, "ARCHIVE_COVER_ERROR", "Unable to extract cover.", e);
            } catch (OutOfMemoryError oom) {
                promise.reject("OUT_OF_MEMORY", "Not enough memory to decode cover thumbnail.");
            }
        });
    }

    @ReactMethod
    public void extractPageToCache(String uriString, int pageIndex, String cacheKey, Promise promise) {
        executor.execute(() -> {
            try {
                String safeKey = sanitizeCacheKey(cacheKey);
                File pageDir = getCacheDir(PAGE_CACHE_DIR);
                File cached = findCachedPage(pageDir, safeKey);
                if (cached != null) {
                    cached.setLastModified(System.currentTimeMillis());
                    promise.resolve(Uri.fromFile(cached).toString());
                    return;
                }

                Uri uri = Uri.parse(uriString);
                CachedArchiveIndex index = getOrBuildIndex(uri);
                if (index.imageEntries.isEmpty()) {
                    promise.reject("EMPTY_ARCHIVE", "No comic page images found in this .cbr file.");
                    return;
                }
                if (pageIndex < 0 || pageIndex >= index.imageEntries.size()) {
                    promise.reject(
                        "PAGE_OUT_OF_RANGE",
                        "Page " + (pageIndex + 1) + " is out of range."
                    );
                    return;
                }

                EntryRef targetEntry = index.imageEntries.get(pageIndex);
                String ext = normalizeImageExtension(targetEntry.displayName);
                File target = new File(pageDir, safeKey + ext);
                File temp = new File(pageDir, safeKey + ext + ".tmp");

                boolean found = extractEntryToFile(uri, index, targetEntry, temp);
                if (!found || !temp.exists() || temp.length() <= 0) {
                    temp.delete();
                    promise.reject("ENTRY_NOT_FOUND", "Could not extract page " + (pageIndex + 1) + ".");
                    return;
                }
                finalizeTempFile(temp, target);

                trimCacheDir(pageDir, MAX_PAGE_CACHE_BYTES, target);
                promise.resolve(Uri.fromFile(target).toString());
            } catch (ArchiveException ae) {
                promise.reject(ae.code, ae.getMessage(), ae);
            } catch (Exception e) {
                rejectClassified(promise, "ARCHIVE_PAGE_ERROR", "Unable to extract page.", e);
            } catch (OutOfMemoryError oom) {
                promise.reject("OUT_OF_MEMORY", "Not enough memory to render this comic page.");
            }
        });
    }

    @ReactMethod
    public void getCacheUsageBytes(Promise promise) {
        executor.execute(() -> {
            long total = 0L;
            total += directorySizeBytes(PAGE_CACHE_DIR);
            total += directorySizeBytes(COVER_CACHE_DIR);
            total += directorySizeBytes(SOURCE_CACHE_DIR);
            promise.resolve((double) total);
        });
    }

    @ReactMethod
    public void clearCache(Promise promise) {
        executor.execute(() -> {
            indexCache.clear();
            long freedBytes = 0L;
            freedBytes += deleteDirectoryContents(PAGE_CACHE_DIR);
            freedBytes += deleteDirectoryContents(COVER_CACHE_DIR);
            freedBytes += deleteDirectoryContents(SOURCE_CACHE_DIR);
            promise.resolve((double) freedBytes);
        });
    }

    private long directorySizeBytes(String subDir) {
        File dir = new File(getReactApplicationContext().getCacheDir(), subDir);
        if (!dir.exists() || !dir.isDirectory()) {
            return 0L;
        }
        File[] files = dir.listFiles();
        if (files == null) {
            return 0L;
        }
        long total = 0L;
        for (File f : files) {
            if (f != null && f.isFile()) {
                total += f.length();
            }
        }
        return total;
    }

    private long deleteDirectoryContents(String subDir) {
        File dir = new File(getReactApplicationContext().getCacheDir(), subDir);
        if (!dir.exists() || !dir.isDirectory()) {
            return 0L;
        }
        File[] files = dir.listFiles();
        if (files == null) {
            return 0L;
        }
        long freed = 0L;
        for (File f : files) {
            if (f.isFile()) {
                long len = f.length();
                if (f.delete()) {
                    freed += len;
                }
            }
        }
        return freed;
    }

    private CachedArchiveIndex getOrBuildIndex(Uri uri) throws IOException {
        String key = uri.toString();
        CachedArchiveIndex existing = indexCache.get(key);
        if (existing != null) {
            File existingLocal = new File(existing.localPath);
            if (existingLocal.exists() && existingLocal.isFile() && existingLocal.canRead()) {
                long stamp = computeFileStamp(existingLocal);
                if (stamp == existing.fileStamp) {
                    return existing;
                }
            }
        }

        // Resolve/stage the local archive FIRST before sniffing container bytes or indexing.
        // This guarantees cached/managed files never re-query an expired content:// URI.
        File localFile = resolveLocalArchiveFile(uri);
        long currentStamp = computeFileStamp(localFile);
        String localPath = localFile.getAbsolutePath();

        if (existing != null && existing.localPath.equals(localPath) && existing.fileStamp == currentStamp) {
            return existing;
        }

        String containerType = detectContainerType(localFile);
        List<EntryRef> entries;
        if ("ZIP".equals(containerType)) {
            entries = listZipImageEntries(localFile);
        } else {
            entries = listRarImageEntries(localPath);
        }

        entries.sort((a, b) -> NATURAL_COMPARATOR.compare(a.displayName, b.displayName));
        CachedArchiveIndex index = new CachedArchiveIndex(containerType, localPath, currentStamp, entries);
        indexCache.put(key, index);
        return index;
    }

    private long computeFileStamp(File file) {
        if (file.exists()) {
            return file.length() ^ (file.lastModified() << 1);
        }
        return 0L;
    }

    private String detectContainerType(File localFile) throws IOException {
        byte[] header = new byte[HEADER_SNIFF_BYTES];
        int bytesRead = 0;
        try (InputStream raw = new FileInputStream(localFile)) {
            while (bytesRead < header.length) {
                int r = raw.read(header, bytesRead, header.length - bytesRead);
                if (r <= 0) {
                    break;
                }
                bytesRead += r;
            }
        }

        // RAR4 / RAR5 signature: "Rar!\x1A\x07"
        if (bytesRead >= 6
            && (header[0] & 0xFF) == 0x52
            && (header[1] & 0xFF) == 0x61
            && (header[2] & 0xFF) == 0x72
            && (header[3] & 0xFF) == 0x21
            && (header[4] & 0xFF) == 0x1A
            && (header[5] & 0xFF) == 0x07) {
            return "RAR";
        }
        // Misnamed .cbr that is actually a ZIP archive: "PK\x03\x04", "PK\x05\x06", "PK\x07\x08"
        if (bytesRead >= 4
            && (header[0] & 0xFF) == 0x50
            && (header[1] & 0xFF) == 0x4B
            && ((header[2] & 0xFF) == 0x03 || (header[2] & 0xFF) == 0x05 || (header[2] & 0xFF) == 0x07)) {
            return "ZIP";
        }
        // 7-Zip signature: "7z\xBC\xAF\x27\x1C"
        if (bytesRead >= 6
            && (header[0] & 0xFF) == 0x37
            && (header[1] & 0xFF) == 0x7A
            && (header[2] & 0xFF) == 0xBC
            && (header[3] & 0xFF) == 0xAF
            && (header[4] & 0xFF) == 0x27
            && (header[5] & 0xFF) == 0x1C) {
            throw new ArchiveException(
                "UNSUPPORTED_FORMAT",
                "This .cbr file uses 7-Zip compression inside, which is not supported."
            );
        }
        return "RAR";
    }

    private List<EntryRef> listZipImageEntries(File localFile) throws IOException {
        List<EntryRef> results = new ArrayList<>();
        try (ZipFile zipFile = new ZipFile(localFile, StandardCharsets.UTF_8)) {
            Enumeration<? extends ZipEntry> entries = zipFile.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                if (!entry.isDirectory() && isSupportedImageEntry(entry.getName())) {
                    String name = entry.getName();
                    results.add(new EntryRef(name, name.getBytes(StandardCharsets.UTF_8)));
                }
            }
        } catch (ZipException ze) {
            throw new ArchiveException("CORRUPT_ARCHIVE", "This comic archive appears damaged or unreadable.", ze);
        }
        return results;
    }

    private List<EntryRef> listRarImageEntries(String localPath) throws IOException {
        if (!ensureUnrarLoaded()) {
            throw new ArchiveException("UNAVAILABLE", "Native UnRAR decoder is unavailable in this build.");
        }
        byte[][] rawEntries;
        try {
            synchronized (UNRAR_LOCK) {
                rawEntries = nativeListRarEntriesBytes(localPath.getBytes(StandardCharsets.UTF_8));
            }
        } catch (IOException ioe) {
            throw new ArchiveException(
                "CORRUPT_ARCHIVE",
                safeErrorMessage("This .cbr archive appears damaged or unreadable.", ioe),
                ioe
            );
        }
        List<EntryRef> results = new ArrayList<>();
        if (rawEntries != null) {
            for (byte[] entryBytes : rawEntries) {
                if (entryBytes == null || entryBytes.length == 0) {
                    continue;
                }
                String displayName = new String(entryBytes, StandardCharsets.UTF_8);
                if (isSupportedImageEntry(displayName)) {
                    results.add(new EntryRef(displayName, entryBytes));
                }
            }
        }
        return results;
    }

    private boolean extractEntryToFile(
        Uri uri,
        CachedArchiveIndex index,
        EntryRef entry,
        File destination
    ) throws IOException {
        File localFile = new File(index.localPath);
        if (!localFile.exists() || !localFile.isFile() || !localFile.canRead()) {
            localFile = resolveLocalArchiveFile(uri);
        }

        if ("ZIP".equals(index.containerType)) {
            return extractZipEntry(localFile, entry.displayName, destination);
        }
        if (!ensureUnrarLoaded()) {
            throw new ArchiveException("UNAVAILABLE", "Native UnRAR decoder is unavailable in this build.");
        }
        try {
            synchronized (UNRAR_LOCK) {
                return nativeExtractRarEntryToFileBytes(
                    localFile.getAbsolutePath().getBytes(StandardCharsets.UTF_8),
                    entry.rawUtf8,
                    destination.getAbsolutePath().getBytes(StandardCharsets.UTF_8),
                    MAX_SINGLE_ENTRY_BYTES
                );
            }
        } catch (IOException ioe) {
            if (isOutOfSpaceError(ioe)) {
                throw new ArchiveException(
                    "INSUFFICIENT_STORAGE",
                    "Not enough storage space to render this comic page.",
                    ioe
                );
            }
            throw new ArchiveException(
                "CORRUPT_ARCHIVE",
                safeErrorMessage("Could not read this page from the comic archive.", ioe),
                ioe
            );
        }
    }

    private boolean extractZipEntry(File localFile, String targetEntry, File destination) throws IOException {
        try (ZipFile zipFile = new ZipFile(localFile, StandardCharsets.UTF_8)) {
            ZipEntry entry = zipFile.getEntry(targetEntry);
            if (entry == null || entry.isDirectory()) {
                return false;
            }
            try (InputStream in = zipFile.getInputStream(entry);
                 FileOutputStream fos = new FileOutputStream(destination)) {
                copyBounded(in, fos, MAX_SINGLE_ENTRY_BYTES);
            }
            return true;
        } catch (ZipException ze) {
            throw new ArchiveException("CORRUPT_ARCHIVE", "This comic archive appears damaged or unreadable.", ze);
        }
    }

    private File resolveLocalArchiveFile(Uri uri) throws IOException {
        if ("file".equals(uri.getScheme())) {
            String directPath = uri.getPath();
            if (directPath == null || directPath.isEmpty()) {
                throw new ArchiveException("SOURCE_MISSING", "This comic file path is invalid or missing.");
            }
            File f = new File(directPath);
            if (!f.exists() || !f.isFile() || !f.canRead()) {
                throw new ArchiveException("SOURCE_MISSING", "This comic file was moved or deleted.");
            }
            return f;
        }

        File sourceDir = getCacheDir(SOURCE_CACHE_DIR);
        String key = sha256Hex(uri.toString());
        File cached = new File(sourceDir, key + ".cbr");
        if (cached.exists() && cached.isFile() && cached.length() > 0) {
            cached.setLastModified(System.currentTimeMillis());
            return cached;
        }

        ensureSufficientSpace(sourceDir, MIN_FREE_SPACE_HEADROOM_BYTES);
        File temp = new File(sourceDir, key + ".cbr.tmp");
        try (InputStream raw = openInputStream(uri);
             BufferedInputStream in = new BufferedInputStream(raw, COPY_BUFFER_BYTES);
             FileOutputStream fos = new FileOutputStream(temp)) {
            byte[] buf = new byte[COPY_BUFFER_BYTES];
            long total = 0L;
            int read;
            while ((read = in.read(buf)) != -1) {
                fos.write(buf, 0, read);
                total += read;
            }
            fos.flush();
            if (total <= 0L) {
                throw new ArchiveException("CORRUPT_ARCHIVE", "This .cbr file appears to be empty.");
            }
        } catch (ArchiveException ae) {
            temp.delete();
            throw ae;
        } catch (IOException e) {
            temp.delete();
            if (isOutOfSpaceError(e)) {
                throw new ArchiveException(
                    "INSUFFICIENT_STORAGE",
                    "Not enough storage space to open this comic.",
                    e
                );
            }
            throw e;
        }
        finalizeTempFile(temp, cached);
        cached.setLastModified(System.currentTimeMillis());
        trimCacheDir(sourceDir, MAX_SOURCE_CACHE_BYTES, cached);
        return cached;
    }

    private void writeCoverThumbnailJpeg(File rawImageFile, File target) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(rawImageFile.getAbsolutePath(), bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw new IOException("Cover image could not be decoded.");
        }

        int sample = 1;
        while ((bounds.outWidth / sample) > MAX_COVER_WIDTH_PX * 2) {
            sample *= 2;
        }

        BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
        decodeOpts.inSampleSize = sample;
        Bitmap decoded = BitmapFactory.decodeFile(rawImageFile.getAbsolutePath(), decodeOpts);
        if (decoded == null) {
            throw new IOException("Cover image could not be decoded.");
        }

        Bitmap finalBitmap = decoded;
        try {
            if (decoded.getWidth() > MAX_COVER_WIDTH_PX) {
                int scaledH = Math.max(
                    1,
                    Math.round(decoded.getHeight() * (MAX_COVER_WIDTH_PX / (float) decoded.getWidth()))
                );
                finalBitmap = Bitmap.createScaledBitmap(decoded, MAX_COVER_WIDTH_PX, scaledH, true);
            }

            File temp = new File(target.getParentFile(), target.getName() + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(temp)) {
                if (!finalBitmap.compress(Bitmap.CompressFormat.JPEG, 82, fos)) {
                    throw new IOException("JPEG compression failed for cover thumbnail.");
                }
            }
            finalizeTempFile(temp, target);
        } finally {
            if (finalBitmap != decoded && !finalBitmap.isRecycled()) {
                finalBitmap.recycle();
            }
            if (!decoded.isRecycled()) {
                decoded.recycle();
            }
        }
    }

    private InputStream openInputStream(Uri uri) throws IOException {
        ContentResolver resolver = getReactApplicationContext().getContentResolver();
        try {
            InputStream stream = resolver.openInputStream(uri);
            if (stream == null) {
                throw new ArchiveException(
                    "SOURCE_EXPIRED",
                    "Access to this comic file has expired or was revoked."
                );
            }
            return stream;
        } catch (SecurityException se) {
            throw new ArchiveException(
                "SOURCE_EXPIRED",
                "Access to this comic file has expired or was revoked.",
                se
            );
        } catch (FileNotFoundException fnf) {
            String raw = fnf.getMessage() == null ? "" : fnf.getMessage().toLowerCase(Locale.ROOT);
            if (raw.contains("no content provider") || raw.contains("permission") || raw.contains("denied")) {
                throw new ArchiveException(
                    "SOURCE_EXPIRED",
                    "Access to this comic file has expired.",
                    fnf
                );
            }
            throw new ArchiveException(
                "SOURCE_MISSING",
                "This comic file was moved or deleted.",
                fnf
            );
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw new ArchiveException(
                "SOURCE_MISSING",
                "This comic file is no longer available.",
                e
            );
        }
    }

    private void ensureSufficientSpace(File targetDir, long requiredBytes) throws ArchiveException {
        try {
            StatFs statFs = new StatFs(targetDir.getAbsolutePath());
            if (statFs.getAvailableBytes() < requiredBytes) {
                throw new ArchiveException(
                    "INSUFFICIENT_STORAGE",
                    "Not enough storage space to open this comic."
                );
            }
        } catch (ArchiveException ae) {
            throw ae;
        } catch (Exception ignored) {
        }
    }

    private static boolean isOutOfSpaceError(IOException ioe) {
        String msg = ioe.getMessage() == null ? "" : ioe.getMessage().toLowerCase(Locale.ROOT);
        return msg.contains("enospc") || msg.contains("no space left");
    }

    private static void rejectClassified(Promise promise, String fallbackCode, String fallbackMsg, Exception e) {
        if (e instanceof ArchiveException) {
            ArchiveException ae = (ArchiveException) e;
            promise.reject(ae.code, ae.getMessage(), ae);
            return;
        }
        if (e instanceof SecurityException) {
            promise.reject("SOURCE_EXPIRED", "Access to this comic file has expired or was revoked.", e);
            return;
        }
        if (e instanceof FileNotFoundException) {
            String raw = e.getMessage() == null ? "" : e.getMessage().toLowerCase(Locale.ROOT);
            if (raw.contains("no content provider") || raw.contains("permission") || raw.contains("denied")) {
                promise.reject("SOURCE_EXPIRED", "Access to this comic file has expired.", e);
            } else {
                promise.reject("SOURCE_MISSING", "This comic file was moved or deleted.", e);
            }
            return;
        }
        if (e instanceof IOException && isOutOfSpaceError((IOException) e)) {
            promise.reject("INSUFFICIENT_STORAGE", "Not enough storage space to open this comic.", e);
            return;
        }
        promise.reject(fallbackCode, safeErrorMessage(fallbackMsg, e), e);
    }

    private File getCacheDir(String subDir) throws IOException {
        File dir = new File(getReactApplicationContext().getCacheDir(), subDir);
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("Unable to create cache directory: " + subDir);
        }
        return dir;
    }

    @Nullable
    private File findCachedPage(File pageDir, String safeKey) {
        for (String ext : IMAGE_EXTENSIONS) {
            File candidate = new File(pageDir, safeKey + ext);
            if (candidate.exists() && candidate.length() > 0) {
                return candidate;
            }
        }
        return null;
    }

    private static void finalizeTempFile(File temp, File target) throws IOException {
        if (target.exists()) {
            target.delete();
        }
        if (temp.renameTo(target)) {
            return;
        }
        // Fallback copy if rename fails on device storage
        try (FileInputStream in = new FileInputStream(temp);
             FileOutputStream out = new FileOutputStream(target)) {
            byte[] buf = new byte[16384];
            int read;
            while ((read = in.read(buf)) != -1) {
                out.write(buf, 0, read);
            }
        } finally {
            temp.delete();
        }
    }

    private static void copyBounded(InputStream in, OutputStream out, long maxBytes) throws IOException {
        byte[] buffer = new byte[16384];
        long total = 0L;
        int read;
        while ((read = in.read(buffer)) != -1) {
            total += read;
            if (total > maxBytes) {
                throw new IOException("Comic page image exceeds safe size limit.");
            }
            out.write(buffer, 0, read);
        }
    }

    private static void trimCacheDir(File dir, long maxBytes, @Nullable File keepFile) {
        File[] files = dir.listFiles();
        if (files == null || files.length == 0) {
            return;
        }
        long orphanCutoff = System.currentTimeMillis() - ORPHAN_TMP_MAX_AGE_MS;
        long total = 0L;
        for (File f : files) {
            if (!f.isFile()) {
                continue;
            }
            if (f.getName().endsWith(".tmp") && f.lastModified() < orphanCutoff) {
                f.delete();
                continue;
            }
            total += f.length();
        }
        if (total <= maxBytes) {
            return;
        }
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (File f : files) {
            if (total <= maxBytes) {
                break;
            }
            if (!f.exists() || !f.isFile()) {
                continue;
            }
            if (keepFile != null && keepFile.equals(f)) {
                continue;
            }
            long len = f.length();
            if (f.delete()) {
                total -= len;
            }
        }
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format(Locale.ROOT, "%02x", b & 0xFF));
            }
            return sb.toString().substring(0, 32);
        } catch (Exception e) {
            return sanitizeCacheKey(input);
        }
    }

    private static String sanitizeCacheKey(String raw) {
        String safe = raw == null ? "" : raw.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (safe.isEmpty()) {
            return "item";
        }
        return safe.length() > 120 ? safe.substring(0, 120) : safe;
    }

    private static EntryRef pickCoverEntry(List<EntryRef> sortedEntries) {
        for (EntryRef entry : sortedEntries) {
            String base = baseName(entry.displayName).toLowerCase(Locale.ROOT);
            int dot = base.lastIndexOf('.');
            String stem = dot > 0 ? base.substring(0, dot) : base;
            if ("cover".equals(stem) || "front".equals(stem) || stem.startsWith("cover_") || stem.startsWith("cover-")) {
                return entry;
            }
        }
        return sortedEntries.get(0);
    }

    private static boolean isSupportedImageEntry(String entryName) {
        if (entryName == null || entryName.isEmpty()) {
            return false;
        }
        String normalized = entryName.replace('\\', '/');
        if (normalized.contains("__MACOSX/") || normalized.startsWith(".") || normalized.contains("/.")) {
            return false;
        }
        String lower = normalized.toLowerCase(Locale.ROOT);
        for (String ext : IMAGE_EXTENSIONS) {
            if (lower.endsWith(ext)) {
                return true;
            }
        }
        return false;
    }

    private static String normalizeImageExtension(String entryName) {
        String lower = entryName.toLowerCase(Locale.ROOT);
        for (String ext : IMAGE_EXTENSIONS) {
            if (lower.endsWith(ext)) {
                return ".jpeg".equals(ext) ? ".jpg" : ext;
            }
        }
        return ".jpg";
    }

    private static String baseName(String path) {
        String normalized = path.replace('\\', '/');
        int idx = normalized.lastIndexOf('/');
        return idx >= 0 ? normalized.substring(idx + 1) : normalized;
    }

    private static String safeErrorMessage(String prefix, Exception e) {
        String msg = e.getMessage();
        return (msg != null && !msg.isEmpty()) ? msg : prefix;
    }

    private static final Comparator<String> NATURAL_COMPARATOR = (a, b) -> {
        int ia = 0;
        int ib = 0;
        int la = a.length();
        int lb = b.length();

        while (ia < la && ib < lb) {
            char ca = a.charAt(ia);
            char cb = b.charAt(ib);

            if (Character.isDigit(ca) && Character.isDigit(cb)) {
                int startA = ia;
                int startB = ib;
                while (ia < la && a.charAt(ia) == '0') {
                    ia++;
                }
                while (ib < lb && b.charAt(ib) == '0') {
                    ib++;
                }
                int digitsA = ia;
                int digitsB = ib;
                while (ia < la && Character.isDigit(a.charAt(ia))) {
                    ia++;
                }
                while (ib < lb && Character.isDigit(b.charAt(ib))) {
                    ib++;
                }
                int lenA = ia - digitsA;
                int lenB = ib - digitsB;
                if (lenA != lenB) {
                    return Integer.compare(lenA, lenB);
                }
                for (int k = 0; k < lenA; k++) {
                    int diff = Character.compare(a.charAt(digitsA + k), b.charAt(digitsB + k));
                    if (diff != 0) {
                        return diff;
                    }
                }
                int leadDiff = Integer.compare(digitsA - startA, digitsB - startB);
                if (leadDiff != 0) {
                    return leadDiff;
                }
                continue;
            }

            char lca = Character.toLowerCase(ca);
            char lcb = Character.toLowerCase(cb);
            if (lca != lcb) {
                return Character.compare(lca, lcb);
            }
            ia++;
            ib++;
        }
        return Integer.compare(la - ia, lb - ib);
    };
}
