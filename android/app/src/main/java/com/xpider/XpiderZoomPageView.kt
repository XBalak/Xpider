package com.xpider

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.util.LruCache
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
import android.widget.OverScroller
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Industry-level native Android comic page zoom engine (Mihon / Comixology architecture):
 * - Tiled pyramid decoding via BitmapRegionDecoder + bounded LRU tile cache
 * - Instant downsampled full-page base layer so fast zooms/pans never flash blank
 * - Background decode worker with generation tracking & viewport-center tile priority
 * - 60/120fps native UI-thread gestures:
 *   - Pinch-to-zoom with simultaneous 2-finger pan & rubber-band overscale snap-back
 *   - One-handed double-tap & drag quick-zoom (Google Maps / Mihon style)
 *   - Smart double-tap zoom (fit-width on wide spreads, focal zoom on standard pages)
 *   - Smooth pan + OverScroller fling inertia + deliberate edge-overscroll page handoff
 *   - Native single-tap confirmation (never collides with double-tap)
 * - Fit modes: FIT_PAGE, FIT_WIDTH, FIT_HEIGHT + optional keepZoomLevel across pages
 * - EXIF orientation support + animated GIF (API 28+) / BMP BitmapFactory fallback
 */
class XpiderZoomPageView(context: Context) : View(context) {

    companion object {
        private const val TARGET_TILE_PX = 512
        private const val BASE_MAX_DIM_MIN = 1600
        private const val BASE_MAX_DIM_CAP = 2048
        private const val FALLBACK_MAX_DIM = 4096
        private const val MIN_DIM_FOR_TILING = 1024
        private const val MAX_TILE_CACHE_BYTES = 48 * 1024 * 1024
        private const val MIN_TILE_CACHE_BYTES = 20 * 1024 * 1024
        private const val MIN_OVERSCALE_FACTOR = 0.78f
        private const val MAX_OVERSCALE_FACTOR = 1.18f
        private const val ZOOM_EPSILON = 1.03f
        private const val DOUBLE_TAP_ANIM_MS = 260L
        private const val SNAP_ANIM_MS = 200L
        private const val MAX_OVERSCROLL_PULL_DP = 40f
        private const val MIN_EVENT_INTERVAL_MS = 16L

        const val EVENT_SINGLE_TAP = "topZoomSingleTap"
        const val EVENT_PAGE_SWIPE = "topZoomPageSwipe"
        const val EVENT_ZOOM_CHANGE = "topZoomChange"
        const val EVENT_IMAGE_LOAD = "topZoomImageLoad"
        const val EVENT_IMAGE_ERROR = "topZoomImageError"

        private val decodeExecutor = Executors.newFixedThreadPool(2)
        private val mainHandler = Handler(Looper.getMainLooper())
    }

    enum class FitMode {
        FIT_PAGE,
        FIT_WIDTH,
        FIT_HEIGHT;

        companion object {
            fun fromProp(raw: String?): FitMode = when (raw?.uppercase(Locale.ROOT)) {
                "FIT_WIDTH" -> FIT_WIDTH
                "FIT_HEIGHT" -> FIT_HEIGHT
                else -> FIT_PAGE
            }
        }
    }

    private data class TileKey(
        val generation: Int,
        val sampleSize: Int,
        val col: Int,
        val row: Int,
    )

    private data class TileJob(
        val key: TileKey,
        val orientedRect: Rect,
        val distSqToCenter: Float,
    )

    private val density = context.resources.displayMetrics.density
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    private val swipeDistancePx = 48f * density
    private val edgeSwipeDistancePx = 82f * density
    private val flingSwipeVelocityPx = 620f * density
    private val edgeFlingVelocityPx = 950f * density
    private val maxOverscrollPullPx = MAX_OVERSCROLL_PULL_DP * density
    private val quickZoomSpanPx = 220f * density

    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val drawRect = RectF()
    private val srcRect = Rect()
    private val matrixHelper = Matrix()

    private val tileCache: LruCache<TileKey, Bitmap> = object : LruCache<TileKey, Bitmap>(computeTileCacheBudgetBytes()) {
        override fun sizeOf(key: TileKey, value: Bitmap): Int = value.byteCount
    }

    private val decoderLock = Any()
    private val pendingTiles = HashSet<TileKey>()
    private var regionDecoder: BitmapRegionDecoder? = null
    private var baseBitmap: Bitmap? = null
    private var animatedDrawable: Drawable? = null

    @Volatile
    private var loadGeneration: Int = 0
    private var isTileWorkerScheduled: Boolean = false
    @Volatile
    private var activeTargetSampleSize: Int = 1

    // Props
    private var currentSourceUri: String? = null
    private var fitMode: FitMode = FitMode.FIT_PAGE
    private var readingDirection: String = "LTR"
    private var doubleTapZoomMultiplier: Float = 2.5f
    private var maxZoomMultiplier: Float = 5.0f
    private var keepZoomLevel: Boolean = false
    private var initialZoomRatioProp: Float = 1.0f
    private var lastResetToken: Int = -1

    // Image dimensions (oriented) & raw decoder dimensions
    private var rawWidth: Int = 0
    private var rawHeight: Int = 0
    private var sourceWidth: Int = 0
    private var sourceHeight: Int = 0
    private var rotationDegrees: Int = 0
    private var baseSampleSize: Int = 1
    private var isTiledMode: Boolean = false
    private var imageReady: Boolean = false

    // Viewport transform: screenX = sourceX * scale + vTranslateX
    private var scale: Float = 1f
    private var minScale: Float = 1f
    private var maxScale: Float = 5f
    private var vTranslateX: Float = 0f
    private var vTranslateY: Float = 0f
    private var edgeOverscrollX: Float = 0f
    private var isViewportInitialized: Boolean = false
    private var pendingPreserveZoomRatio: Float? = null

    // Animation & scrolling
    private val scroller = OverScroller(context)
    private var activeAnimator: ValueAnimator? = null
    private var overscrollAnimator: ValueAnimator? = null
    private var lastZoomEventTimeMs: Long = 0L
    private var lastEmittedZoomed: Boolean = false
    private var lastEmittedRelScale: Float = -1f

    // Gesture state
    private var downX: Float = 0f
    private var downY: Float = 0f
    private var isPinching: Boolean = false
    private var lastPinchFocusX: Float = 0f
    private var lastPinchFocusY: Float = 0f
    private var multiTouchOccurred: Boolean = false
    private var startedAtLeftEdge: Boolean = false
    private var startedAtRightEdge: Boolean = false
    private var didTriggerPageSwipe: Boolean = false
    private var isPotentialQuickZoom: Boolean = false
    private var isQuickZooming: Boolean = false
    private var quickZoomAnchorScreenX: Float = 0f
    private var quickZoomAnchorScreenY: Float = 0f
    private var quickZoomStartY: Float = 0f
    private var quickZoomStartScale: Float = 1f

    private val flingRunnable = object : Runnable {
        override fun run() {
            if (!scroller.computeScrollOffset()) {
                return
            }
            vTranslateX = scroller.currX.toFloat()
            vTranslateY = scroller.currY.toFloat()
            clampTranslation()
            invalidate()
            postOnAnimation(this)
        }
    }

    private val scaleDetector = ScaleGestureDetector(
        context,
        object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
                if (!imageReady) return false
                cancelAnimations()
                isPinching = true
                multiTouchOccurred = true
                isPotentialQuickZoom = false
                isQuickZooming = false
                edgeOverscrollX = 0f
                lastPinchFocusX = detector.focusX
                lastPinchFocusY = detector.focusY
                parent?.requestDisallowInterceptTouchEvent(true)
                return true
            }

            override fun onScale(detector: ScaleGestureDetector): Boolean {
                if (!imageReady) return false
                val focusX = detector.focusX
                val focusY = detector.focusY
                val nextScale = (scale * detector.scaleFactor).coerceIn(
                    minScale * MIN_OVERSCALE_FACTOR,
                    maxScale * MAX_OVERSCALE_FACTOR,
                )
                vTranslateX += focusX - lastPinchFocusX
                vTranslateY += focusY - lastPinchFocusY
                applyFocalScale(nextScale, focusX, focusY)
                clampTranslationAllowingOverscale()
                lastPinchFocusX = focusX
                lastPinchFocusY = focusY
                invalidate()
                emitZoomChange(force = false)
                return true
            }

            override fun onScaleEnd(detector: ScaleGestureDetector) {
                isPinching = false
                if (!imageReady) return
                snapIntoLegalBounds()
            }
        },
    ).apply {
        isQuickScaleEnabled = false // We implement our own focal-anchored quick-zoom below
    }

    private val gestureDetector = GestureDetector(
        context,
        object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent): Boolean = true

            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (width <= 0 || height <= 0) return false
                val xFrac = (e.x / width.toFloat()).coerceIn(0f, 1f)
                val yFrac = (e.y / height.toFloat()).coerceIn(0f, 1f)
                emitEvent(SingleTapEvent(surfaceId(), id, xFrac, yFrac))
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                if (!imageReady) return false
                cancelAnimations()
                isPotentialQuickZoom = true
                isQuickZooming = false
                quickZoomAnchorScreenX = e.x
                quickZoomAnchorScreenY = e.y
                quickZoomStartY = e.y
                quickZoomStartScale = scale
                return true
            }

            override fun onDoubleTapEvent(e: MotionEvent): Boolean {
                if (!imageReady || multiTouchOccurred || isPinching) {
                    isPotentialQuickZoom = false
                    isQuickZooming = false
                    return false
                }
                when (e.actionMasked) {
                    MotionEvent.ACTION_MOVE -> {
                        if (isPotentialQuickZoom) {
                            val dy = e.y - quickZoomStartY
                            if (!isQuickZooming && abs(dy) > touchSlop) {
                                isQuickZooming = true
                                parent?.requestDisallowInterceptTouchEvent(true)
                            }
                            if (isQuickZooming) {
                                val factor = exp((dy / quickZoomSpanPx).toDouble()).toFloat()
                                val target = (quickZoomStartScale * factor).coerceIn(
                                    minScale * MIN_OVERSCALE_FACTOR,
                                    maxScale * MAX_OVERSCALE_FACTOR,
                                )
                                applyFocalScale(target, quickZoomAnchorScreenX, quickZoomAnchorScreenY)
                                clampTranslationAllowingOverscale()
                                invalidate()
                                emitZoomChange(force = false)
                                return true
                            }
                        }
                    }

                    MotionEvent.ACTION_UP -> {
                        val wasQuickZoom = isQuickZooming
                        isPotentialQuickZoom = false
                        isQuickZooming = false
                        if (wasQuickZoom) {
                            snapIntoLegalBounds()
                        } else {
                            performSmartDoubleTap(quickZoomAnchorScreenX, quickZoomAnchorScreenY)
                        }
                        return true
                    }

                    MotionEvent.ACTION_CANCEL -> {
                        val wasQuickZoom = isQuickZooming
                        isPotentialQuickZoom = false
                        isQuickZooming = false
                        if (wasQuickZoom) {
                            snapIntoLegalBounds()
                        }
                    }
                }
                return true
            }

            override fun onScroll(
                e1: MotionEvent?,
                e2: MotionEvent,
                distanceX: Float,
                distanceY: Float,
            ): Boolean {
                if (!imageReady || isPinching || scaleDetector.isInProgress || isQuickZooming || isPotentialQuickZoom || multiTouchOccurred || e2.pointerCount > 1) {
                    return false
                }
                val canPanX = canPanHorizontally()
                val canPanY = canPanVertically()

                if (canPanX || canPanY) {
                    if (canPanX) {
                        val minTx = minTranslationX()
                        val candidateX = vTranslateX - distanceX
                        val totalDx = e2.x - downX
                        val totalDy = e2.y - downY
                        if (candidateX > 0f) {
                            vTranslateX = 0f
                            if (startedAtLeftEdge && totalDx > 0f && abs(totalDx) > abs(totalDy) * 1.25f) {
                                edgeOverscrollX = dampOverscroll(totalDx)
                            }
                        } else if (candidateX < minTx) {
                            vTranslateX = minTx
                            if (startedAtRightEdge && totalDx < 0f && abs(totalDx) > abs(totalDy) * 1.25f) {
                                edgeOverscrollX = dampOverscroll(totalDx)
                            }
                        } else {
                            vTranslateX = candidateX
                            edgeOverscrollX = 0f
                        }
                    } else {
                        val totalDx = e2.x - downX
                        val totalDy = e2.y - downY
                        if (abs(totalDx) > abs(totalDy) * 1.35f) {
                            edgeOverscrollX = dampOverscroll(totalDx)
                        }
                    }

                    if (canPanY) {
                        vTranslateY -= distanceY
                        clampY()
                    }
                    invalidate()
                    return true
                }

                // FIT_PAGE unzoomed: subtle elastic horizontal drag feedback before page turn
                val totalDx = e2.x - downX
                val totalDy = e2.y - downY
                if (abs(totalDx) > abs(totalDy) * 1.25f) {
                    edgeOverscrollX = dampOverscroll(totalDx)
                    invalidate()
                    return true
                }
                return false
            }

            override fun onFling(
                e1: MotionEvent?,
                e2: MotionEvent,
                velocityX: Float,
                velocityY: Float,
            ): Boolean {
                if (!imageReady || isPinching || scaleDetector.isInProgress || isQuickZooming || multiTouchOccurred || didTriggerPageSwipe) {
                    return false
                }
                val canPanX = canPanHorizontally()
                val canPanY = canPanVertically()

                // Clean horizontal page turn when image fits horizontally (FIT_PAGE or FIT_WIDTH)
                if (!canPanX && abs(velocityX) > flingSwipeVelocityPx && abs(velocityX) > abs(velocityY) * 1.35f) {
                    val delta = if (velocityX < 0f) 1 else -1
                    triggerPageSwipe(delta)
                    return true
                }

                // Deliberate edge fling page turn when already resting at horizontal edge
                val totalDx = e2.x - downX
                if (canPanX && startedAtLeftEdge && velocityX > edgeFlingVelocityPx && abs(velocityX) > abs(velocityY) * 1.6f && totalDx > edgeSwipeDistancePx * 0.6f) {
                    triggerPageSwipe(-1)
                    return true
                }
                if (canPanX && startedAtRightEdge && velocityX < -edgeFlingVelocityPx && abs(velocityX) > abs(velocityY) * 1.6f && totalDx < -edgeSwipeDistancePx * 0.6f) {
                    triggerPageSwipe(1)
                    return true
                }

                // Otherwise launch smooth native OverScroller momentum fling
                if (canPanX || canPanY) {
                    val minTx = if (canPanX) minTranslationX().roundToInt() else vTranslateX.roundToInt()
                    val maxTx = if (canPanX) 0 else vTranslateX.roundToInt()
                    val minTy = if (canPanY) minTranslationY().roundToInt() else vTranslateY.roundToInt()
                    val maxTy = if (canPanY) 0 else vTranslateY.roundToInt()
                    scroller.fling(
                        vTranslateX.roundToInt(),
                        vTranslateY.roundToInt(),
                        if (canPanX) velocityX.roundToInt() else 0,
                        if (canPanY) velocityY.roundToInt() else 0,
                        minTx,
                        maxTx,
                        minTy,
                        maxTy,
                    )
                    edgeOverscrollX = 0f
                    postOnAnimation(flingRunnable)
                    return true
                }
                return false
            }
        },
    )

    init {
        isFocusable = true
        isClickable = true
    }

    // ---- Public Prop Setters (called by XpiderZoomPageManager) ----

    fun setSourceUri(uri: String?) {
        val normalized = uri?.takeIf { it.isNotBlank() }
        if (normalized == currentSourceUri) {
            return
        }
        val preserveRatio = if (keepZoomLevel && imageReady && minScale > 0f && isZoomedNow()) {
            (scale / minScale).coerceAtLeast(1f)
        } else {
            null
        }
        currentSourceUri = normalized
        pendingPreserveZoomRatio = preserveRatio
        loadImage(normalized)
    }

    fun setFitModeProp(raw: String?) {
        val next = FitMode.fromProp(raw)
        if (next == fitMode) return
        fitMode = next
        if (imageReady && width > 0 && height > 0) {
            val prevMin = minScale
            recomputeScaleBounds()
            val targetScale = minScale
            val targetX = initialTranslateX(targetScale)
            val targetY = initialTranslateY(targetScale)
            if (prevMin > 0f) {
                animateTransform(targetScale, targetX, targetY, SNAP_ANIM_MS)
            } else {
                scale = targetScale
                vTranslateX = targetX
                vTranslateY = targetY
                invalidate()
                emitZoomChange(force = true)
            }
        }
    }

    fun setReadingDirectionProp(dir: String?) {
        val next = if (dir?.uppercase(Locale.ROOT) == "RTL") "RTL" else "LTR"
        if (next == readingDirection) return
        readingDirection = next
    }

    fun setDoubleTapZoomScaleProp(value: Float) {
        if (value.isFinite() && value >= 1.5f) {
            doubleTapZoomMultiplier = value.coerceIn(1.5f, 5.0f)
        }
    }

    fun setMaxZoomScaleProp(value: Float) {
        if (value.isFinite() && value >= 2.0f) {
            maxZoomMultiplier = value.coerceIn(2.0f, 8.0f)
            if (imageReady && width > 0 && height > 0) {
                recomputeScaleBounds()
                if (scale > maxScale) {
                    snapIntoLegalBounds()
                }
            }
        }
    }

    fun setKeepZoomLevelProp(enabled: Boolean) {
        keepZoomLevel = enabled
    }

    fun setInitialZoomRatioProp(ratio: Float) {
        if (ratio.isFinite() && ratio >= 1.0f) {
            initialZoomRatioProp = ratio.coerceIn(1.0f, 8.0f)
        }
    }

    fun setResetTokenProp(token: Int) {
        if (lastResetToken == -1) {
            lastResetToken = token
            return
        }
        if (token != lastResetToken) {
            lastResetToken = token
            resetZoomAnimated()
        }
    }

    private fun resetZoomAnimated() {
        if (!imageReady || width <= 0 || height <= 0) return
        cancelAnimations()
        val targetScale = minScale
        animateTransform(
            targetScale,
            initialTranslateX(targetScale),
            initialTranslateY(targetScale),
            DOUBLE_TAP_ANIM_MS,
        )
    }

    // ---- Image Loading & Tiled Decoder Setup ----

    private fun loadImage(uriString: String?) {
        cancelAnimations()
        val nextGen = ++loadGeneration
        clearImageResourcesAsync()

        imageReady = false
        isTiledMode = false
        isViewportInitialized = false
        rawWidth = 0
        rawHeight = 0
        sourceWidth = 0
        sourceHeight = 0
        rotationDegrees = 0
        baseSampleSize = 1
        edgeOverscrollX = 0f
        lastEmittedZoomed = false
        lastEmittedRelScale = -1f
        invalidate()

        if (uriString == null) {
            return
        }

        val targetBaseMaxDim = max(
            BASE_MAX_DIM_MIN,
            min(BASE_MAX_DIM_CAP, max(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)),
        )

        decodeExecutor.execute {
            if (nextGen != loadGeneration) return@execute

            val localFile = resolveLocalFile(uriString)
            if (localFile == null || !localFile.exists() || !localFile.isFile) {
                postLoadError(nextGen, "Page image file is missing.")
                return@execute
            }

            try {
                // Animated GIF fast path on API 28+
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                    localFile.name.lowercase(Locale.ROOT).endsWith(".gif")
                ) {
                    try {
                        val source = android.graphics.ImageDecoder.createSource(localFile)
                        val drawable = android.graphics.ImageDecoder.decodeDrawable(source)
                        if (drawable is AnimatedImageDrawable && drawable.intrinsicWidth > 0 && drawable.intrinsicHeight > 0) {
                            if (nextGen != loadGeneration) return@execute
                            mainHandler.post {
                                if (nextGen != loadGeneration) return@post
                                animatedDrawable = drawable
                                drawable.callback = this
                                rawWidth = drawable.intrinsicWidth
                                rawHeight = drawable.intrinsicHeight
                                sourceWidth = rawWidth
                                sourceHeight = rawHeight
                                rotationDegrees = 0
                                isTiledMode = false
                                baseSampleSize = 1
                                drawable.setBounds(0, 0, sourceWidth, sourceHeight)
                                drawable.start()
                                onImageReadyOnUi()
                            }
                            return@execute
                        }
                    } catch (_: Throwable) {
                        // Fall through to static decode
                    }
                }

                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(localFile.absolutePath, bounds)
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                    postLoadError(nextGen, "Could not read page image dimensions.")
                    return@execute
                }

                val rW = bounds.outWidth
                val rH = bounds.outHeight
                val rotDeg = readExifRotationDegrees(localFile)
                val orientedW = if (rotDeg == 90 || rotDeg == 270) rH else rW
                val orientedH = if (rotDeg == 90 || rotDeg == 270) rW else rH
                val maxEdge = max(orientedW, orientedH)

                val shouldTryTiling = maxEdge > MIN_DIM_FOR_TILING && isLikelyRegionDecodable(localFile, bounds.outMimeType)
                var openedDecoder: BitmapRegionDecoder? = null
                if (shouldTryTiling) {
                    openedDecoder = tryOpenRegionDecoder(localFile)
                    if (openedDecoder != null && (openedDecoder.width <= 0 || openedDecoder.height <= 0)) {
                        try {
                            openedDecoder.recycle()
                        } catch (_: Throwable) {
                        }
                        openedDecoder = null
                    }
                }

                val baseSample = if (openedDecoder != null) {
                    computePowerOfTwoSample(maxEdge, targetBaseMaxDim)
                } else {
                    computePowerOfTwoSample(maxEdge, FALLBACK_MAX_DIM)
                }

                val baseOpts = BitmapFactory.Options().apply {
                    inSampleSize = baseSample
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                }
                val decodedBase = BitmapFactory.decodeFile(localFile.absolutePath, baseOpts)
                    ?: throw IOException("Could not decode page bitmap.")
                val finalBase = rotateBitmapIfNeeded(decodedBase, rotDeg)

                if (nextGen != loadGeneration) {
                    if (openedDecoder != null) {
                        try {
                            openedDecoder.recycle()
                        } catch (_: Throwable) {
                        }
                    }
                    return@execute
                }

                mainHandler.post {
                    if (nextGen != loadGeneration) {
                        if (openedDecoder != null) {
                            decodeExecutor.execute {
                                try {
                                    openedDecoder.recycle()
                                } catch (_: Throwable) {
                                }
                            }
                        }
                        return@post
                    }
                    synchronized(decoderLock) {
                        regionDecoder = openedDecoder
                    }
                    baseBitmap = finalBase
                    rawWidth = rW
                    rawHeight = rH
                    sourceWidth = orientedW
                    sourceHeight = orientedH
                    rotationDegrees = rotDeg
                    baseSampleSize = baseSample
                    isTiledMode = openedDecoder != null
                    onImageReadyOnUi()
                }
            } catch (oom: OutOfMemoryError) {
                postLoadError(nextGen, "Not enough memory to display this page.")
            } catch (t: Throwable) {
                postLoadError(nextGen, t.message ?: "Unable to decode this page image.")
            }
        }
    }

    private fun onImageReadyOnUi() {
        imageReady = true
        if (width > 0 && height > 0) {
            initializeViewport()
        }
        invalidate()
        emitEvent(ImageLoadEvent(surfaceId(), id, sourceWidth, sourceHeight, isTiledMode))
        emitZoomChange(force = true)
    }

    private fun postLoadError(gen: Int, message: String) {
        mainHandler.post {
            if (gen != loadGeneration) return@post
            imageReady = false
            emitEvent(ImageErrorEvent(surfaceId(), id, message))
        }
    }

    private fun clearImageResourcesAsync() {
        val oldDecoder: BitmapRegionDecoder?
        synchronized(decoderLock) {
            oldDecoder = regionDecoder
            regionDecoder = null
            pendingTiles.clear()
        }
        val oldDrawable = animatedDrawable
        animatedDrawable = null
        if (oldDrawable is AnimatedImageDrawable && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            oldDrawable.stop()
        }
        oldDrawable?.callback = null

        baseBitmap = null
        tileCache.evictAll()

        if (oldDecoder != null) {
            decodeExecutor.execute {
                synchronized(decoderLock) {
                    try {
                        oldDecoder.recycle()
                    } catch (_: Throwable) {
                    }
                }
            }
        }
    }

    // ---- Layout & Coordinate Math ----

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (!imageReady || w <= 0 || h <= 0) {
            return
        }
        if (!isViewportInitialized) {
            initializeViewport()
            emitZoomChange(force = true)
        } else {
            // Preserve center point and relative zoom across rotation / split-screen resize
            val prevMin = minScale
            val relScale = if (prevMin > 0f) scale / prevMin else 1f
            val centerSourceX = if (scale > 0f) (oldw * 0.5f - vTranslateX) / scale else sourceWidth * 0.5f
            val centerSourceY = if (scale > 0f) (oldh * 0.5f - vTranslateY) / scale else sourceHeight * 0.5f
            recomputeScaleBounds()
            scale = (minScale * relScale).coerceIn(minScale, maxScale)
            vTranslateX = w * 0.5f - centerSourceX * scale
            vTranslateY = h * 0.5f - centerSourceY * scale
            clampTranslation()
        }
        invalidate()
    }

    private fun initializeViewport() {
        recomputeScaleBounds()
        val preserved = pendingPreserveZoomRatio ?: if (keepZoomLevel && initialZoomRatioProp > ZOOM_EPSILON) {
            initialZoomRatioProp
        } else {
            null
        }
        pendingPreserveZoomRatio = null
        scale = if (preserved != null && preserved > ZOOM_EPSILON) {
            (minScale * preserved).coerceIn(minScale, maxScale)
        } else {
            minScale
        }
        vTranslateX = initialTranslateX(scale)
        vTranslateY = initialTranslateY(scale)
        clampTranslation()
        isViewportInitialized = true
    }

    private fun recomputeScaleBounds() {
        if (sourceWidth <= 0 || sourceHeight <= 0 || width <= 0 || height <= 0) {
            minScale = 1f
            maxScale = 5f
            return
        }
        val fitPage = min(width.toFloat() / sourceWidth, height.toFloat() / sourceHeight)
        val fitWidth = width.toFloat() / sourceWidth
        val fitHeight = height.toFloat() / sourceHeight

        minScale = when (fitMode) {
            FitMode.FIT_PAGE -> fitPage
            FitMode.FIT_WIDTH -> fitWidth
            FitMode.FIT_HEIGHT -> fitHeight
        }
        // Ensure high-res scans can always zoom past 1:1 raw source pixels (at least 2.0x)
        maxScale = max(minScale * maxZoomMultiplier, 2.0f)
    }

    private fun initialTranslateX(targetScale: Float): Float {
        val scaledW = sourceWidth * targetScale
        if (scaledW <= width) {
            return (width - scaledW) * 0.5f
        }
        // Start at reading-start edge when overflowing horizontally (RTL manga vs LTR comic)
        return if (readingDirection == "RTL") width - scaledW else 0f
    }

    private fun initialTranslateY(targetScale: Float): Float {
        val scaledH = sourceHeight * targetScale
        return if (scaledH <= height) (height - scaledH) * 0.5f else 0f
    }

    private fun minTranslationX(): Float = min(0f, width - sourceWidth * scale)
    private fun minTranslationY(): Float = min(0f, height - sourceHeight * scale)

    private fun canPanHorizontally(): Boolean = sourceWidth * scale > width + 1f
    private fun canPanVertically(): Boolean = sourceHeight * scale > height + 1f
    private fun isZoomedNow(): Boolean = minScale > 0f && scale > minScale * ZOOM_EPSILON

    private fun applyFocalScale(nextScale: Float, focalX: Float, focalY: Float) {
        if (scale <= 0f) {
            scale = nextScale
            return
        }
        val sFocalX = (focalX - vTranslateX) / scale
        val sFocalY = (focalY - vTranslateY) / scale
        scale = nextScale
        vTranslateX = focalX - sFocalX * scale
        vTranslateY = focalY - sFocalY * scale
    }

    private fun clampTranslation() {
        val scaledW = sourceWidth * scale
        vTranslateX = if (scaledW <= width) {
            (width - scaledW) * 0.5f
        } else {
            vTranslateX.coerceIn(width - scaledW, 0f)
        }
        clampY()
    }

    private fun clampY() {
        val scaledH = sourceHeight * scale
        vTranslateY = if (scaledH <= height) {
            (height - scaledH) * 0.5f
        } else {
            vTranslateY.coerceIn(height - scaledH, 0f)
        }
    }

    private fun clampTranslationAllowingOverscale() {
        val scaledW = sourceWidth * scale
        val scaledH = sourceHeight * scale
        val slackX = if (scale > maxScale) width * 0.12f else 0f
        val slackY = if (scale > maxScale) height * 0.12f else 0f
        vTranslateX = if (scaledW <= width) {
            (width - scaledW) * 0.5f
        } else {
            vTranslateX.coerceIn(width - scaledW - slackX, slackX)
        }
        vTranslateY = if (scaledH <= height) {
            (height - scaledH) * 0.5f
        } else {
            vTranslateY.coerceIn(height - scaledH - slackY, slackY)
        }
    }

    private fun dampOverscroll(rawDelta: Float): Float {
        val normalized = abs(rawDelta) / max(1f, width * 0.35f)
        val damped = (1f - 1f / (1f + normalized * 0.9f)) * maxOverscrollPullPx
        return if (rawDelta >= 0f) damped else -damped
    }

    private fun performSmartDoubleTap(tapX: Float, tapY: Float) {
        if (!imageReady || width <= 0 || height <= 0) return
        if (isZoomedNow()) {
            animateTransform(
                minScale,
                initialTranslateX(minScale),
                initialTranslateY(minScale),
                DOUBLE_TAP_ANIM_MS,
            )
            return
        }

        val fitWidth = width.toFloat() / sourceWidth
        val fitHeight = height.toFloat() / sourceHeight
        val isWideSpread = sourceWidth > sourceHeight * 1.15f

        val targetScale = when {
            fitMode == FitMode.FIT_PAGE && isWideSpread -> min(maxScale, max(fitHeight, minScale * 1.9f))
            else -> min(maxScale, max(fitWidth, minScale * doubleTapZoomMultiplier))
        }

        val sFocalX = (tapX - vTranslateX) / scale
        val sFocalY = (tapY - vTranslateY) / scale
        val rawTx = tapX - sFocalX * targetScale
        val rawTy = tapY - sFocalY * targetScale
        val scaledW = sourceWidth * targetScale
        val scaledH = sourceHeight * targetScale
        val clampedTx = if (scaledW <= width) (width - scaledW) * 0.5f else rawTx.coerceIn(width - scaledW, 0f)
        val clampedTy = if (scaledH <= height) (height - scaledH) * 0.5f else rawTy.coerceIn(height - scaledH, 0f)

        animateTransform(targetScale, clampedTx, clampedTy, DOUBLE_TAP_ANIM_MS)
    }

    private fun snapIntoLegalBounds() {
        val targetScale = scale.coerceIn(minScale, maxScale)
        val focalX = width * 0.5f
        val focalY = height * 0.5f
        val sFocalX = if (scale > 0f) (focalX - vTranslateX) / scale else sourceWidth * 0.5f
        val sFocalY = if (scale > 0f) (focalY - vTranslateY) / scale else sourceHeight * 0.5f
        val tx = if (targetScale != scale) focalX - sFocalX * targetScale else vTranslateX
        val ty = if (targetScale != scale) focalY - sFocalY * targetScale else vTranslateY

        val scaledW = sourceWidth * targetScale
        val scaledH = sourceHeight * targetScale
        val clampedTx = if (scaledW <= width) (width - scaledW) * 0.5f else tx.coerceIn(width - scaledW, 0f)
        val clampedTy = if (scaledH <= height) (height - scaledH) * 0.5f else ty.coerceIn(height - scaledH, 0f)

        if (abs(targetScale - scale) > 0.002f || abs(clampedTx - vTranslateX) > 1f || abs(clampedTy - vTranslateY) > 1f) {
            animateTransform(targetScale, clampedTx, clampedTy, SNAP_ANIM_MS)
        } else {
            emitZoomChange(force = true)
        }
    }

    private fun animateTransform(targetScale: Float, targetX: Float, targetY: Float, durationMs: Long) {
        activeAnimator?.cancel()
        val startScale = scale
        val startX = vTranslateX
        val startY = vTranslateY
        activeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = durationMs
            interpolator = DecelerateInterpolator(2.0f)
            addUpdateListener { anim ->
                val f = anim.animatedValue as Float
                scale = startScale + (targetScale - startScale) * f
                vTranslateX = startX + (targetX - startX) * f
                vTranslateY = startY + (targetY - startY) * f
                invalidate()
                emitZoomChange(force = false)
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    emitZoomChange(force = true)
                }
            })
            start()
        }
    }

    private fun springBackOverscroll() {
        if (abs(edgeOverscrollX) < 0.5f) {
            edgeOverscrollX = 0f
            return
        }
        overscrollAnimator?.cancel()
        val start = edgeOverscrollX
        overscrollAnimator = ValueAnimator.ofFloat(start, 0f).apply {
            duration = 160L
            interpolator = DecelerateInterpolator(1.8f)
            addUpdateListener { anim ->
                edgeOverscrollX = anim.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private fun cancelAnimations() {
        activeAnimator?.cancel()
        activeAnimator = null
        overscrollAnimator?.cancel()
        overscrollAnimator = null
        removeCallbacks(flingRunnable)
        scroller.forceFinished(true)
    }

    private fun triggerPageSwipe(delta: Int) {
        didTriggerPageSwipe = true
        edgeOverscrollX = 0f
        removeCallbacks(flingRunnable)
        scroller.forceFinished(true)
        emitEvent(PageSwipeEvent(surfaceId(), id, delta))
    }

    // ---- Touch Dispatch ----

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (!imageReady) {
            // Allow single-tap even if image isn't ready so chrome can still be toggled
            return super.onTouchEvent(event)
        }

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                cancelAnimations()
                downX = event.x
                downY = event.y
                isPinching = false
                multiTouchOccurred = false
                didTriggerPageSwipe = false
                edgeOverscrollX = 0f
                val canPanX = canPanHorizontally()
                val minTx = minTranslationX()
                startedAtLeftEdge = !canPanX || vTranslateX >= -2f
                startedAtRightEdge = !canPanX || vTranslateX <= minTx + 2f
                parent?.requestDisallowInterceptTouchEvent(canPanX || canPanVertically() || isZoomedNow())
            }

            MotionEvent.ACTION_POINTER_DOWN -> {
                multiTouchOccurred = true
                isPotentialQuickZoom = false
                isQuickZooming = false
                edgeOverscrollX = 0f
                parent?.requestDisallowInterceptTouchEvent(true)
            }
        }

        var handled = scaleDetector.onTouchEvent(event)
        if (!isPinching) {
            handled = gestureDetector.onTouchEvent(event) || handled
        }

        if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
            if (!didTriggerPageSwipe && !multiTouchOccurred && !isPinching && !isQuickZooming &&
                event.actionMasked == MotionEvent.ACTION_UP
            ) {
                val dx = event.x - downX
                val dy = event.y - downY
                val canPanX = canPanHorizontally()
                if (!canPanX && abs(dx) > swipeDistancePx && abs(dx) > abs(dy) * 1.3f) {
                    triggerPageSwipe(if (dx < 0f) 1 else -1)
                } else if (canPanX && startedAtLeftEdge && dx > edgeSwipeDistancePx && abs(dx) > abs(dy) * 1.45f) {
                    triggerPageSwipe(-1)
                } else if (canPanX && startedAtRightEdge && dx < -edgeSwipeDistancePx && abs(dx) > abs(dy) * 1.45f) {
                    triggerPageSwipe(1)
                }
            }
            if (isQuickZooming) {
                isQuickZooming = false
                isPotentialQuickZoom = false
                snapIntoLegalBounds()
            }
            springBackOverscroll()
        }

        return handled || super.onTouchEvent(event)
    }

    // ---- Rendering (Base Layer + Dynamic High-Res Tile Pyramid) ----

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (!imageReady || sourceWidth <= 0 || sourceHeight <= 0 || width <= 0 || height <= 0) {
            return
        }

        val tx = vTranslateX + edgeOverscrollX
        val ty = vTranslateY

        val drawable = animatedDrawable
        if (drawable != null) {
            canvas.save()
            canvas.translate(tx, ty)
            canvas.scale(scale, scale)
            drawable.draw(canvas)
            canvas.restore()
            return
        }

        val base = baseBitmap
        val fullRight = tx + sourceWidth * scale
        val fullBottom = ty + sourceHeight * scale

        val needTiles = isTiledMode && regionDecoder != null && computeTargetSampleSize() < baseSampleSize
        if (!needTiles) {
            if (base != null && !base.isRecycled) {
                drawRect.set(tx, ty, fullRight, fullBottom)
                canvas.drawBitmap(base, null, drawRect, bitmapPaint)
            }
            return
        }

        val targetSample = computeTargetSampleSize()
        activeTargetSampleSize = targetSample
        val tileSourceSpan = TARGET_TILE_PX * targetSample

        // Compute visible rectangle in oriented source coordinates
        val visLeft = max(0f, -tx / scale)
        val visTop = max(0f, -ty / scale)
        val visRight = min(sourceWidth.toFloat(), (width - tx) / scale)
        val visBottom = min(sourceHeight.toFloat(), (height - ty) / scale)

        if (visRight <= visLeft || visBottom <= visTop) {
            return
        }

        val firstCol = max(0, floor(visLeft / tileSourceSpan).toInt())
        val lastCol = min(ceil(sourceWidth.toFloat() / tileSourceSpan).toInt() - 1, floor((visRight - 1f) / tileSourceSpan).toInt())
        val firstRow = max(0, floor(visTop / tileSourceSpan).toInt())
        val lastRow = min(ceil(sourceHeight.toFloat() / tileSourceSpan).toInt() - 1, floor((visBottom - 1f) / tileSourceSpan).toInt())

        // Always draw base layer first if any visible target tile is missing (zero blank holes)
        var allTilesReady = true
        for (row in firstRow..lastRow) {
            for (col in firstCol..lastCol) {
                if (tileCache.get(TileKey(loadGeneration, targetSample, col, row)) == null) {
                    allTilesReady = false
                    break
                }
            }
            if (!allTilesReady) break
        }

        if (!allTilesReady && base != null && !base.isRecycled) {
            drawRect.set(tx, ty, fullRight, fullBottom)
            canvas.drawBitmap(base, null, drawRect, bitmapPaint)
        }

        val viewCenterSourceX = (visLeft + visRight) * 0.5f
        val viewCenterSourceY = (visTop + visBottom) * 0.5f
        var queuedAny = false

        for (row in firstRow..lastRow) {
            val sTop = row * tileSourceSpan
            val sBottom = min(sourceHeight, sTop + tileSourceSpan)
            for (col in firstCol..lastCol) {
                val sLeft = col * tileSourceSpan
                val sRight = min(sourceWidth, sLeft + tileSourceSpan)

                // Integer-snapped destination coordinates prevent hairline seams between adjacent tiles
                val dLeft = floor((sLeft * scale + tx).toDouble()).toFloat()
                val dTop = floor((sTop * scale + ty).toDouble()).toFloat()
                val dRight = ceil((sRight * scale + tx).toDouble()).toFloat()
                val dBottom = ceil((sBottom * scale + ty).toDouble()).toFloat()

                val key = TileKey(loadGeneration, targetSample, col, row)
                val exactTile = tileCache.get(key)
                if (exactTile != null && !exactTile.isRecycled) {
                    drawRect.set(dLeft, dTop, dRight, dBottom)
                    canvas.drawBitmap(exactTile, null, drawRect, bitmapPaint)
                } else {
                    // Draw a coarser cached tile while the target resolution tile decodes
                    drawCoarserFallbackTile(canvas, targetSample, sLeft, sTop, sRight, sBottom, dLeft, dTop, dRight, dBottom)
                    val cx = (sLeft + sRight) * 0.5f
                    val cy = (sTop + sBottom) * 0.5f
                    val distSq = (cx - viewCenterSourceX) * (cx - viewCenterSourceX) +
                        (cy - viewCenterSourceY) * (cy - viewCenterSourceY)
                    if (enqueueTileJob(TileJob(key, Rect(sLeft, sTop, sRight, sBottom), distSq))) {
                        queuedAny = true
                    }
                }
            }
        }

        if (queuedAny) {
            scheduleTileWorker()
        }
    }

    private fun drawCoarserFallbackTile(
        canvas: Canvas,
        targetSample: Int,
        sLeft: Int,
        sTop: Int,
        sRight: Int,
        sBottom: Int,
        dLeft: Float,
        dTop: Float,
        dRight: Float,
        dBottom: Float,
    ) {
        var coarseSample = targetSample * 2
        while (coarseSample < baseSampleSize) {
            val coarseSpan = TARGET_TILE_PX * coarseSample
            val cCol = sLeft / coarseSpan
            val cRow = sTop / coarseSpan
            val cBitmap = tileCache.get(TileKey(loadGeneration, coarseSample, cCol, cRow))
            if (cBitmap != null && !cBitmap.isRecycled) {
                val cLeft = cCol * coarseSpan
                val cTop = cRow * coarseSpan
                val cRight = min(sourceWidth, cLeft + coarseSpan)
                val cBottom = min(sourceHeight, cTop + coarseSpan)
                val cWidth = max(1, cRight - cLeft).toFloat()
                val cHeight = max(1, cBottom - cTop).toFloat()
                val bLeft = (((sLeft - cLeft) / cWidth) * cBitmap.width).toInt().coerceIn(0, cBitmap.width - 1)
                val bTop = (((sTop - cTop) / cHeight) * cBitmap.height).toInt().coerceIn(0, cBitmap.height - 1)
                val bRight = (((sRight - cLeft) / cWidth) * cBitmap.width).toInt().coerceIn(bLeft + 1, cBitmap.width)
                val bBottom = (((sBottom - cTop) / cHeight) * cBitmap.height).toInt().coerceIn(bTop + 1, cBitmap.height)
                srcRect.set(bLeft, bTop, bRight, bBottom)
                drawRect.set(dLeft, dTop, dRight, dBottom)
                canvas.drawBitmap(cBitmap, srcRect, drawRect, bitmapPaint)
                return
            }
            coarseSample *= 2
        }
    }

    private fun computeTargetSampleSize(): Int {
        if (scale <= 0f) return baseSampleSize
        val ideal = 1f / scale
        var sample = 1
        while (sample * 2 <= ideal && sample * 2 <= baseSampleSize) {
            sample *= 2
        }
        return sample.coerceIn(1, max(1, baseSampleSize))
    }

    private val jobQueue = ArrayList<TileJob>()

    private fun enqueueTileJob(job: TileJob): Boolean {
        synchronized(decoderLock) {
            if (pendingTiles.contains(job.key)) {
                return false
            }
            pendingTiles.add(job.key)
            jobQueue.add(job)
            return true
        }
    }

    private fun scheduleTileWorker() {
        synchronized(decoderLock) {
            if (isTileWorkerScheduled) return
            isTileWorkerScheduled = true
        }
        decodeExecutor.execute {
            try {
                while (true) {
                    val job: TileJob?
                    val activeGen = loadGeneration
                    val preferredSample = activeTargetSampleSize
                    val decoderSnapshot: BitmapRegionDecoder?
                    val rot = rotationDegrees
                    val rW = rawWidth
                    val rH = rawHeight
                    synchronized(decoderLock) {
                        // Drop stale jobs from previous pages
                        jobQueue.removeAll { it.key.generation != activeGen }
                        if (jobQueue.isEmpty() || regionDecoder == null) {
                            pendingTiles.clear()
                            isTileWorkerScheduled = false
                            return@execute
                        }
                        // Prioritize current target sample level, then closest tile to viewport center
                        var bestIdx = 0
                        var bestMatchesSample = jobQueue[0].key.sampleSize == preferredSample
                        var bestDist = jobQueue[0].distSqToCenter
                        for (i in 1 until jobQueue.size) {
                            val matchesSample = jobQueue[i].key.sampleSize == preferredSample
                            val d = jobQueue[i].distSqToCenter
                            if ((matchesSample && !bestMatchesSample) ||
                                (matchesSample == bestMatchesSample && d < bestDist)
                            ) {
                                bestMatchesSample = matchesSample
                                bestDist = d
                                bestIdx = i
                            }
                        }
                        job = jobQueue.removeAt(bestIdx)
                        decoderSnapshot = regionDecoder
                    }

                    if (job == null || decoderSnapshot == null || job.key.generation != loadGeneration) {
                        continue
                    }
                    if (tileCache.get(job.key) != null) {
                        synchronized(decoderLock) { pendingTiles.remove(job.key) }
                        continue
                    }

                    val rawRect = mapOrientedRectToRaw(job.orientedRect, rW, rH, rot)
                    if (rawRect.isEmpty) {
                        synchronized(decoderLock) { pendingTiles.remove(job.key) }
                        continue
                    }

                    val decoded: Bitmap? = try {
                        val opts = BitmapFactory.Options().apply {
                            inSampleSize = job.key.sampleSize
                            inPreferredConfig = Bitmap.Config.ARGB_8888
                        }
                        val rawTile = synchronized(decoderLock) {
                            if (regionDecoder === decoderSnapshot && job.key.generation == loadGeneration) {
                                decoderSnapshot.decodeRegion(rawRect, opts)
                            } else {
                                null
                            }
                        }
                        if (rawTile != null) rotateBitmapIfNeeded(rawTile, rot) else null
                    } catch (_: Throwable) {
                        null
                    }

                    synchronized(decoderLock) {
                        pendingTiles.remove(job.key)
                    }

                    if (decoded != null && job.key.generation == loadGeneration) {
                        tileCache.put(job.key, decoded)
                        mainHandler.post {
                            if (job.key.generation == loadGeneration) {
                                invalidate()
                            }
                        }
                    }
                }
            } finally {
                synchronized(decoderLock) {
                    isTileWorkerScheduled = false
                }
            }
        }
    }

    override fun invalidateDrawable(drawable: Drawable) {
        if (drawable === animatedDrawable) {
            invalidate()
        } else {
            super.invalidateDrawable(drawable)
        }
    }

    override fun onDetachedFromWindow() {
        cancelAnimations()
        loadGeneration++
        clearImageResourcesAsync()
        super.onDetachedFromWindow()
    }

    // ---- Events ----

    private fun emitZoomChange(force: Boolean) {
        if (!imageReady || minScale <= 0f) return
        val now = android.os.SystemClock.uptimeMillis()
        val rel = (scale / minScale).coerceAtLeast(0.5f)
        val zoomed = isZoomedNow()
        if (!force && zoomed == lastEmittedZoomed && abs(rel - lastEmittedRelScale) < 0.04f && (now - lastZoomEventTimeMs) < MIN_EVENT_INTERVAL_MS) {
            return
        }
        lastZoomEventTimeMs = now
        lastEmittedZoomed = zoomed
        lastEmittedRelScale = rel
        emitEvent(ZoomChangeEvent(surfaceId(), id, scale, minScale, maxScale, rel, zoomed))
    }

    private fun surfaceId(): Int = UIManagerHelper.getSurfaceId(this)

    private fun emitEvent(event: Event<*>) {
        val reactContext = context as? ReactContext ?: return
        val dispatcher = UIManagerHelper.getEventDispatcher(reactContext) ?: return
        dispatcher.dispatchEvent(event)
    }

    // ---- Helpers ----

    private fun computeTileCacheBudgetBytes(): Int {
        val maxMem = Runtime.getRuntime().maxMemory()
        val sixth = (maxMem / 6L).toInt()
        return sixth.coerceIn(MIN_TILE_CACHE_BYTES, MAX_TILE_CACHE_BYTES)
    }

    private fun resolveLocalFile(uriString: String): File? {
        return try {
            val uri = Uri.parse(uriString)
            if (uri.scheme == "file" || uri.scheme.isNullOrEmpty()) {
                val path = uri.path ?: uriString
                File(path)
            } else {
                null
            }
        } catch (_: Throwable) {
            File(uriString)
        }
    }

    private fun isLikelyRegionDecodable(file: File, mimeType: String?): Boolean {
        val lowerMime = mimeType?.lowercase(Locale.ROOT) ?: ""
        if (lowerMime.contains("gif") || lowerMime.contains("bmp")) {
            return false
        }
        val lowerName = file.name.lowercase(Locale.ROOT)
        return !lowerName.endsWith(".gif") && !lowerName.endsWith(".bmp")
    }

    private fun tryOpenRegionDecoder(file: File): BitmapRegionDecoder? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                    BitmapRegionDecoder.newInstance(pfd)
                }
            } else {
                @Suppress("DEPRECATION")
                BitmapRegionDecoder.newInstance(file.absolutePath, false)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun readExifRotationDegrees(file: File): Int {
        return try {
            val exif = ExifInterface(file.absolutePath)
            when (exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90
                ExifInterface.ORIENTATION_ROTATE_180 -> 180
                ExifInterface.ORIENTATION_ROTATE_270 -> 270
                else -> 0
            }
        } catch (_: Throwable) {
            0
        }
    }

    private fun mapOrientedRectToRaw(oriented: Rect, rawW: Int, rawH: Int, rotDeg: Int): Rect {
        val mapped = when (rotDeg) {
            90 -> Rect(oriented.top, rawH - oriented.right, oriented.bottom, rawH - oriented.left)
            180 -> Rect(rawW - oriented.right, rawH - oriented.bottom, rawW - oriented.left, rawH - oriented.top)
            270 -> Rect(rawW - oriented.bottom, oriented.left, rawW - oriented.top, oriented.right)
            else -> Rect(oriented)
        }
        mapped.left = mapped.left.coerceIn(0, rawW)
        mapped.top = mapped.top.coerceIn(0, rawH)
        mapped.right = mapped.right.coerceIn(0, rawW)
        mapped.bottom = mapped.bottom.coerceIn(0, rawH)
        if (mapped.right <= mapped.left || mapped.bottom <= mapped.top) {
            mapped.setEmpty()
        }
        return mapped
    }

    private fun rotateBitmapIfNeeded(bitmap: Bitmap, rotDeg: Int): Bitmap {
        if (rotDeg == 0) return bitmap
        matrixHelper.reset()
        matrixHelper.postRotate(rotDeg.toFloat())
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrixHelper, true)
    }

    private fun computePowerOfTwoSample(maxEdge: Int, targetMaxEdge: Int): Int {
        var sample = 1
        while (maxEdge / (sample * 2) >= targetMaxEdge) {
            sample *= 2
        }
        return sample
    }

    // ---- React Native Fabric-Compatible Events ----

    private class SingleTapEvent(
        surfaceId: Int,
        viewTag: Int,
        private val xFraction: Float,
        private val yFraction: Float,
    ) : Event<SingleTapEvent>(surfaceId, viewTag) {
        override fun getEventName(): String = EVENT_SINGLE_TAP
        override fun canCoalesce(): Boolean = false
        override fun getEventData(): WritableMap = Arguments.createMap().apply {
            putDouble("xFraction", xFraction.toDouble())
            putDouble("yFraction", yFraction.toDouble())
        }
    }

    private class PageSwipeEvent(
        surfaceId: Int,
        viewTag: Int,
        private val delta: Int,
    ) : Event<PageSwipeEvent>(surfaceId, viewTag) {
        override fun getEventName(): String = EVENT_PAGE_SWIPE
        override fun canCoalesce(): Boolean = false
        override fun getEventData(): WritableMap = Arguments.createMap().apply {
            putInt("delta", delta)
        }
    }

    private class ZoomChangeEvent(
        surfaceId: Int,
        viewTag: Int,
        private val scale: Float,
        private val minScale: Float,
        private val maxScale: Float,
        private val relativeScale: Float,
        private val isZoomed: Boolean,
    ) : Event<ZoomChangeEvent>(surfaceId, viewTag) {
        override fun getEventName(): String = EVENT_ZOOM_CHANGE
        override fun canCoalesce(): Boolean = true
        override fun getEventData(): WritableMap = Arguments.createMap().apply {
            putDouble("scale", scale.toDouble())
            putDouble("minScale", minScale.toDouble())
            putDouble("maxScale", maxScale.toDouble())
            putDouble("relativeScale", relativeScale.toDouble())
            putBoolean("isZoomed", isZoomed)
        }
    }

    private class ImageLoadEvent(
        surfaceId: Int,
        viewTag: Int,
        private val imageWidth: Int,
        private val imageHeight: Int,
        private val tiled: Boolean,
    ) : Event<ImageLoadEvent>(surfaceId, viewTag) {
        override fun getEventName(): String = EVENT_IMAGE_LOAD
        override fun canCoalesce(): Boolean = false
        override fun getEventData(): WritableMap = Arguments.createMap().apply {
            putInt("width", imageWidth)
            putInt("height", imageHeight)
            putBoolean("tiled", tiled)
        }
    }

    private class ImageErrorEvent(
        surfaceId: Int,
        viewTag: Int,
        private val message: String,
    ) : Event<ImageErrorEvent>(surfaceId, viewTag) {
        override fun getEventName(): String = EVENT_IMAGE_ERROR
        override fun canCoalesce(): Boolean = false
        override fun getEventData(): WritableMap = Arguments.createMap().apply {
            putString("message", message)
        }
    }
}
