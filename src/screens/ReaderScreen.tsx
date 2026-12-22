import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeContext';
import {
  RADII,
  SPACING,
  THEME_ORDER,
  THEMES,
  TYPOGRAPHY,
} from '../theme/tokens';
import { useXpiderStore } from '../store/useXpiderStore';
import { ZoomFitMode } from '../types/models';
import {
  fetchComicMetadata,
  prefetchAdjacentPages,
  RenderedPageResult,
  resolveComicPage,
} from '../services/mediaCache';
import { ArchiveEngine } from '../native';
import {
  ZoomableComicPage,
  ZoomChangeEvent,
  ZoomSingleTapEvent,
} from '../components/ZoomableComicPage';

const FIT_MODE_OPTIONS: Array<{ id: ZoomFitMode; label: string }> = [
  { id: 'FIT_PAGE', label: 'Fit Page' },
  { id: 'FIT_WIDTH', label: 'Fit Width' },
  { id: 'FIT_HEIGHT', label: 'Fit Height' },
];

const DOUBLE_TAP_OPTIONS: number[] = [2, 2.5, 3.5];

/**
 * Industry-level `.cbr` comic reader (Mihon / Comixology zoom architecture):
 * - Native tiled BitmapRegionDecoder zoom view (pinch, pan, fling, double-tap,
 *   one-handed double-tap & drag quick-zoom, elastic edge-overscroll page turn)
 * - Fit Page / Fit Width / Fit Height modes + optional Keep Zoom across pages
 * - Prefetches adjacent pages quietly to disk for instant page turns
 * - Left vertical edge drag adjusts dimness; right edge adjusts warmth (disabled while zoomed)
 * - Stopper ribbon pins a page to jump back to quickly
 * - Tap page counter to jump straight to any page number
 */
export function ReaderScreen() {
  const { theme, effectiveThemeId, warmthLevel, dimnessLevel } = useTheme();
  const insets = useSafeAreaInsets();

  const itemId = useXpiderStore(state => state.activeReaderItemId);
  const items = useXpiderStore(state => state.items);
  const readingStates = useXpiderStore(state => state.readingStates);
  const readingDirection = useXpiderStore(
    state => state.preferences.readingDirection,
  );
  const zoomFitMode = useXpiderStore(
    state => state.preferences.zoomFitMode ?? 'FIT_PAGE',
  );
  const keepZoomLevel = useXpiderStore(
    state => state.preferences.keepZoomLevel ?? false,
  );
  const doubleTapZoomScale = useXpiderStore(
    state => state.preferences.doubleTapZoomScale ?? 2.5,
  );

  const closeReader = useXpiderStore(state => state.closeReader);
  const updateProgress = useXpiderStore(state => state.updateProgress);
  const toggleStopper = useXpiderStore(state => state.toggleStopper);
  const setWarmthLevel = useXpiderStore(state => state.setWarmthLevel);
  const setDimnessLevel = useXpiderStore(state => state.setDimnessLevel);
  const setTheme = useXpiderStore(state => state.setTheme);
  const setReadingDirection = useXpiderStore(state => state.setReadingDirection);
  const setZoomFitMode = useXpiderStore(state => state.setZoomFitMode);
  const setKeepZoomLevel = useXpiderStore(state => state.setKeepZoomLevel);
  const setDoubleTapZoomScale = useXpiderStore(
    state => state.setDoubleTapZoomScale,
  );
  const updateItemMetadata = useXpiderStore(state => state.updateItemMetadata);
  const rescanAfterMissingFile = useXpiderStore(
    state => state.rescanAfterMissingFile,
  );
  const removeComicItem = useXpiderStore(state => state.removeComicItem);

  const [chromeVisible, setChromeVisible] = useState(true);
  const [themeSheetOpen, setThemeSheetOpen] = useState(false);
  const [zoomSheetOpen, setZoomSheetOpen] = useState(false);
  const [jumpModalOpen, setJumpModalOpen] = useState(false);
  const [jumpText, setJumpText] = useState('');
  const [retryToken, setRetryToken] = useState(0);
  const [zoomResetToken, setZoomResetToken] = useState(0);
  const [zoomState, setZoomState] = useState<{
    isZoomed: boolean;
    relativeScale: number;
  }>({ isZoomed: false, relativeScale: 1 });
  const [gestureHud, setGestureHud] = useState<{
    side: 'LEFT' | 'RIGHT';
    label: string;
    value: number;
  } | null>(null);
  const [pageState, setPageState] = useState<{
    requestKey: string;
    loading: boolean;
    result: RenderedPageResult | null;
  }>({ requestKey: '', loading: false, result: null });
  const [imageError, setImageError] = useState(false);

  const dragStartRef = useRef({ warmth: warmthLevel, dimness: dimnessLevel });
  const zoomStateRef = useRef(zoomState);
  const zoomRatioRef = useRef(1);
  zoomStateRef.current = zoomState;
  const swipeLockRef = useRef({
    itemId: '',
    currentPage: 1,
    totalPages: 1,
    direction: readingDirection,
  });

  const item = items.find(i => i.id === itemId) ?? null;
  const readingState = item ? readingStates[item.id] : null;
  const currentPage = readingState?.currentPage ?? 1;
  const totalPages = Math.max(1, item?.pageCount ?? 1);
  const requestKey = item
    ? `${item.id}:${item.uri}:${item.fileSizeBytes}:${item.lastModified}:${currentPage}:${retryToken}`
    : '';

  swipeLockRef.current = {
    itemId: item?.id ?? '',
    currentPage,
    totalPages,
    direction: readingDirection,
  };

  useEffect(() => {
    if (!item || !ArchiveEngine.isNativeAvailable) {
      return;
    }
    if (item.pageCount > 0 && item.coverCachePath) {
      return;
    }
    let cancelled = false;
    fetchComicMetadata(item)
      .then(meta => {
        if (!cancelled && meta) {
          updateItemMetadata(item.id, meta);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [item, updateItemMetadata]);

  useEffect(() => {
    if (!item) {
      return;
    }
    let cancelled = false;
    setImageError(false);
    setPageState({ requestKey, loading: true, result: null });

    resolveComicPage(item, currentPage)
      .then(result => {
        if (cancelled) {
          return;
        }
        setPageState({ requestKey, loading: false, result });
        if (result.status === 'READY' && item.pageCount > 1) {
          prefetchAdjacentPages(
            item,
            currentPage,
            item.pageCount,
            readingDirection,
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPageState({
            requestKey,
            loading: false,
            result: { status: 'ERROR', errorMessage: 'Unable to load page.' },
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [item, currentPage, requestKey, readingDirection]);

  const swipeResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dx) > 22 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
      onPanResponderRelease: (_, g) => {
        const ctx = swipeLockRef.current;
        if (!ctx.itemId || Math.abs(g.dx) < 42) {
          return;
        }
        const rawDelta = g.dx < 0 ? 1 : -1;
        const directionalDelta =
          ctx.direction === 'RTL' ? -rawDelta : rawDelta;
        updateProgress(ctx.itemId, ctx.currentPage + directionalDelta);
      },
    }),
  ).current;

  useEffect(() => {
    zoomRatioRef.current = 1;
    setZoomState({ isZoomed: false, relativeScale: 1 });
  }, [itemId]);

  useEffect(() => {
    if (!keepZoomLevel) {
      zoomRatioRef.current = 1;
      setZoomState({ isZoomed: false, relativeScale: 1 });
    }
  }, [currentPage, keepZoomLevel]);

  const leftEdgeResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        g.numberActiveTouches === 1 &&
        !zoomStateRef.current.isZoomed &&
        Math.abs(g.dy) > 10 &&
        Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderGrant: () => {
        dragStartRef.current.dimness =
          useXpiderStore.getState().preferences.dimnessLevel;
      },
      onPanResponderMove: (_, g) => {
        const nextDim = Math.max(
          0,
          Math.min(0.65, dragStartRef.current.dimness + g.dy / 360),
        );
        setDimnessLevel(nextDim);
        setGestureHud({
          side: 'LEFT',
          label: 'Dimness',
          value: Math.round((1 - nextDim / 0.65) * 100),
        });
      },
      onPanResponderRelease: () => {
        setTimeout(() => setGestureHud(null), 500);
      },
    }),
  ).current;

  const rightEdgeResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        g.numberActiveTouches === 1 &&
        !zoomStateRef.current.isZoomed &&
        Math.abs(g.dy) > 10 &&
        Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderGrant: () => {
        dragStartRef.current.warmth =
          useXpiderStore.getState().preferences.warmthLevel;
      },
      onPanResponderMove: (_, g) => {
        const nextWarm = Math.max(
          0,
          Math.min(0.4, dragStartRef.current.warmth - g.dy / 420),
        );
        setWarmthLevel(nextWarm);
        setGestureHud({
          side: 'RIGHT',
          label: 'Warmth',
          value: Math.round((nextWarm / 0.4) * 100),
        });
      },
      onPanResponderRelease: () => {
        setTimeout(() => setGestureHud(null), 500);
      },
    }),
  ).current;

  const handleZoomChange = useCallback((event: ZoomChangeEvent) => {
    zoomRatioRef.current = event.relativeScale;
    setZoomState(prev => {
      const nextScale = Math.round(event.relativeScale * 10) / 10;
      if (prev.isZoomed === event.isZoomed && prev.relativeScale === nextScale) {
        return prev;
      }
      return {
        isZoomed: event.isZoomed,
        relativeScale: nextScale,
      };
    });
  }, []);

  const handleNativeSingleTap = useCallback(
    (event: ZoomSingleTapEvent) => {
      if (zoomStateRef.current.isZoomed) {
        setChromeVisible(prev => !prev);
        return;
      }
      const ctx = swipeLockRef.current;
      if (!ctx.itemId) {
        return;
      }
      const dirMultiplier = ctx.direction === 'RTL' ? -1 : 1;
      if (event.xFraction < 0.24) {
        updateProgress(ctx.itemId, ctx.currentPage - dirMultiplier);
      } else if (event.xFraction > 0.76) {
        updateProgress(ctx.itemId, ctx.currentPage + dirMultiplier);
      } else {
        setChromeVisible(prev => !prev);
      }
    },
    [updateProgress],
  );

  const handleNativePageSwipe = useCallback(
    (delta: number) => {
      const ctx = swipeLockRef.current;
      if (!ctx.itemId || delta === 0) {
        return;
      }
      const directionalDelta = ctx.direction === 'RTL' ? -delta : delta;
      updateProgress(ctx.itemId, ctx.currentPage + directionalDelta);
    },
    [updateProgress],
  );

  const handleImageError = useCallback(() => {
    setImageError(true);
  }, []);

  if (!item || !readingState) {
    return null;
  }

  const currentResult =
    pageState.requestKey === requestKey ? pageState.result : null;
  const isLoading = pageState.requestKey !== requestKey || pageState.loading;
  const pageUri =
    !imageError && currentResult?.status === 'READY' ? currentResult.uri : null;
  const errorCode = currentResult?.errorCode;
  const isSourceUnavailable =
    !imageError &&
    (errorCode === 'SOURCE_EXPIRED' || errorCode === 'SOURCE_MISSING');
  const isUnsupportedFormat = !imageError && errorCode === 'UNSUPPORTED_FORMAT';
  const hasStopperHere = readingState.stopperPage === currentPage;
  const showStopperJump =
    readingState.stopperPage !== null &&
    readingState.stopperPage !== currentPage;

  const stepPage = (delta: number) => {
    const directionalDelta = readingDirection === 'RTL' ? -delta : delta;
    updateProgress(item.id, currentPage + directionalDelta);
  };

  const triggerResetZoom = () => {
    zoomRatioRef.current = 1;
    setZoomResetToken(prev => prev + 1);
  };

  const handleJumpSubmit = () => {
    const parsed = parseInt(jumpText.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      updateProgress(item.id, Math.min(totalPages, parsed));
    }
    setJumpText('');
    setJumpModalOpen(false);
  };

  return (
    <View style={styles.root}>
      {hasStopperHere ? (
        <View
          style={[
            styles.stopperRibbon,
            { top: insets.top, backgroundColor: theme.stopper },
          ]}
        >
          <Text style={styles.stopperRibbonText}>Saved{'\n'}Stop</Text>
        </View>
      ) : null}

      {pageUri ? (
        <View style={styles.canvas}>
          <ZoomableComicPage
            sourceUri={pageUri}
            fitMode={zoomFitMode}
            readingDirection={readingDirection}
            doubleTapZoomScale={doubleTapZoomScale}
            maxZoomScale={5.0}
            keepZoomLevel={keepZoomLevel}
            initialZoomRatio={keepZoomLevel ? zoomRatioRef.current : 1}
            resetToken={zoomResetToken}
            onSingleTap={handleNativeSingleTap}
            onPageSwipe={handleNativePageSwipe}
            onZoomChange={handleZoomChange}
            onImageError={handleImageError}
          />
        </View>
      ) : (
        <View
          {...swipeResponder.panHandlers}
          style={[
            styles.canvas,
            {
              paddingTop: insets.top + 8,
              paddingBottom: insets.bottom + 8,
            },
          ]}
        >
          <Pressable
            onPress={() => setChromeVisible(prev => !prev)}
            style={styles.tapArea}
          >
            <View style={styles.statusBox}>
              {isLoading ? (
                <>
                  <ActivityIndicator size="large" color="#E09F6B" />
                  <Text style={styles.statusTitle}>
                    Loading page {currentPage}…
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.statusTitle}>
                    {isSourceUnavailable
                      ? 'File not found'
                      : `${item.title} — Page ${currentPage}`}
                  </Text>
                  <Text style={styles.statusCopy}>
                    {isSourceUnavailable
                      ? 'This file may have been moved or deleted. Tap Scan to refresh your library.'
                      : imageError
                        ? 'Could not display this page image.'
                        : currentResult?.errorMessage ??
                          'Unable to extract this comic page.'}
                  </Text>
                  {isSourceUnavailable ? (
                    <View style={styles.recoveryActions}>
                      <Pressable
                        onPress={() => {
                          rescanAfterMissingFile(item.id).catch(() => {});
                        }}
                        style={[
                          styles.retryBtn,
                          { backgroundColor: theme.accent },
                        ]}
                      >
                        <Text style={styles.retryBtnText}>↻ Scan</Text>
                      </Pressable>
                      <Pressable
                        onPress={closeReader}
                        style={styles.secondaryActionBtn}
                      >
                        <Text style={styles.secondaryActionText}>Cancel</Text>
                      </Pressable>
                    </View>
                  ) : isUnsupportedFormat ? (
                    <Pressable
                      onPress={() => {
                        if (item.sourceType === 'TEMP_SESSION') {
                          closeReader();
                        } else {
                          removeComicItem(item.id).catch(() => {});
                        }
                      }}
                      style={styles.secondaryActionBtn}
                    >
                      <Text style={styles.secondaryActionText}>
                        {item.sourceType === 'TEMP_SESSION'
                          ? 'Close'
                          : 'Remove from Library'}
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() => setRetryToken(prev => prev + 1)}
                      style={[
                        styles.retryBtn,
                        { backgroundColor: theme.accent },
                      ]}
                    >
                      <Text style={styles.retryBtnText}>Retry</Text>
                    </Pressable>
                  )}
                </>
              )}
            </View>
          </Pressable>
        </View>
      )}

      {/* Eye-comfort edge swipe strips (yield completely while zoomed in) */}
      {!zoomState.isZoomed ? (
        <>
          <View
            {...leftEdgeResponder.panHandlers}
            style={[styles.edgeStrip, styles.leftEdge]}
          />
          <View
            {...rightEdgeResponder.panHandlers}
            style={[styles.edgeStrip, styles.rightEdge]}
          />
        </>
      ) : null}

      {/* Floating zoom level pill (always visible while zoomed for 1-tap reset) */}
      {zoomState.isZoomed ? (
        <Pressable
          onPress={triggerResetZoom}
          accessibilityRole="button"
          accessibilityLabel="Reset zoom to fit"
          style={[
            styles.zoomResetPill,
            {
              top: insets.top + SPACING.sm,
              backgroundColor: theme.overlayPill,
              borderColor: theme.overlayPillBorder,
            },
          ]}
        >
          <Text style={[styles.zoomResetText, { color: theme.textPrimary }]}>
            {zoomState.relativeScale.toFixed(1)}×
          </Text>
          <Text style={[styles.zoomResetAction, { color: theme.accent }]}>
            ↺ Reset
          </Text>
        </Pressable>
      ) : null}

      {gestureHud ? (
        <View
          pointerEvents="none"
          style={[
            styles.hudPill,
            gestureHud.side === 'LEFT' ? styles.hudLeft : styles.hudRight,
            {
              backgroundColor: theme.overlayPill,
              borderColor: theme.overlayPillBorder,
            },
          ]}
        >
          <Text style={[styles.hudLabel, { color: theme.textSecondary }]}>
            {gestureHud.label}
          </Text>
          <View style={[styles.hudTrack, { backgroundColor: theme.border }]}>
            <View
              style={[
                styles.hudFill,
                {
                  height: `${gestureHud.value}%`,
                  backgroundColor: theme.accent,
                },
              ]}
            />
          </View>
          <Text style={[styles.hudValue, { color: theme.textPrimary }]}>
            {gestureHud.value}%
          </Text>
        </View>
      ) : null}

      {/* Top bar */}
      {chromeVisible ? (
        <View
          style={[styles.topBar, { paddingTop: insets.top + SPACING.sm }]}
        >
          <Pressable
            onPress={closeReader}
            accessibilityRole="button"
            accessibilityLabel="Back to Library"
            style={[
              styles.topPill,
              {
                backgroundColor: theme.overlayPill,
                borderColor: theme.overlayPillBorder,
              },
            ]}
          >
            <View
              style={[styles.backChevron, { borderColor: theme.textPrimary }]}
            />
          </Pressable>

          {showStopperJump && readingState.stopperPage ? (
            <Pressable
              onPress={() =>
                updateProgress(item.id, readingState.stopperPage ?? currentPage)
              }
              style={[styles.jumpChip, { backgroundColor: theme.stopper }]}
            >
              <Text style={styles.jumpChipText}>
                Saved Stop • p.{readingState.stopperPage}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Bottom scrubber + minimal controls */}
      {chromeVisible ? (
        <View
          style={[
            styles.bottomChrome,
            { paddingBottom: insets.bottom + SPACING.md },
          ]}
        >
          <View style={styles.scrubberRow}>
            <Pressable onPress={() => stepPage(-1)} style={styles.stepBtn}>
              <Text style={styles.stepBtnText}>‹</Text>
            </Pressable>
            <View style={styles.scrubberTrack}>
              <View
                style={[
                  styles.scrubberFill,
                  {
                    width: `${(currentPage / totalPages) * 100}%`,
                    backgroundColor: theme.accent,
                  },
                ]}
              />
            </View>
            <Pressable
              onPress={() => {
                setJumpText(String(currentPage));
                setJumpModalOpen(true);
              }}
              style={styles.counterBtn}
            >
              <Text style={styles.pageCounter}>
                {currentPage} / {item.pageCount > 0 ? totalPages : '…'}
              </Text>
            </Pressable>
            <Pressable onPress={() => stepPage(1)} style={styles.stepBtn}>
              <Text style={styles.stepBtnText}>›</Text>
            </Pressable>
          </View>

          <View
            style={[
              styles.pillToolbar,
              {
                backgroundColor: theme.overlayPill,
                borderColor: theme.overlayPillBorder,
              },
            ]}
          >
            <Pressable
              onPress={() => toggleStopper(item.id, currentPage)}
              style={styles.toolBtn}
            >
              <Text
                style={[
                  styles.toolIcon,
                  { color: hasStopperHere ? theme.stopper : theme.textPrimary },
                ]}
              >
                ⚑
              </Text>
              <Text
                style={[
                  styles.toolLabel,
                  {
                    color: hasStopperHere
                      ? theme.stopper
                      : theme.textSecondary,
                  },
                ]}
              >
                {hasStopperHere ? 'Saved' : 'Pin Page'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() =>
                setReadingDirection(readingDirection === 'LTR' ? 'RTL' : 'LTR')
              }
              style={styles.toolBtn}
            >
              <Text style={[styles.toolIcon, { color: theme.textPrimary }]}>
                ⇄
              </Text>
              <Text style={[styles.toolLabel, { color: theme.textSecondary }]}>
                {readingDirection}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setWarmthLevel(warmthLevel >= 0.2 ? 0.04 : 0.24)}
              style={styles.toolBtn}
            >
              <Text style={[styles.toolIcon, { color: theme.accent }]}>☾</Text>
              <Text style={[styles.toolLabel, { color: theme.textSecondary }]}>
                Warmth
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setZoomSheetOpen(true)}
              style={styles.toolBtn}
            >
              <Text
                style={[
                  styles.toolIcon,
                  {
                    color:
                      zoomState.isZoomed || zoomFitMode !== 'FIT_PAGE' || keepZoomLevel
                        ? theme.accent
                        : theme.textPrimary,
                  },
                ]}
              >
                ⊡
              </Text>
              <Text
                style={[
                  styles.toolLabel,
                  {
                    color:
                      zoomState.isZoomed || zoomFitMode !== 'FIT_PAGE' || keepZoomLevel
                        ? theme.accent
                        : theme.textSecondary,
                  },
                ]}
              >
                Zoom
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setThemeSheetOpen(true)}
              style={styles.toolBtn}
            >
              <Text style={[styles.toolIcon, { color: theme.textPrimary }]}>
                ◐
              </Text>
              <Text style={[styles.toolLabel, { color: theme.textSecondary }]}>
                Theme
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Jump to Page Modal */}
      <Modal
        visible={jumpModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setJumpModalOpen(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.scrim }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
              Jump to Page (1–{totalPages})
            </Text>
            <TextInput
              value={jumpText}
              onChangeText={setJumpText}
              keyboardType="number-pad"
              autoFocus
              returnKeyType="go"
              onSubmitEditing={handleJumpSubmit}
              style={[
                styles.jumpInput,
                {
                  backgroundColor: theme.background,
                  borderColor: theme.border,
                  color: theme.textPrimary,
                },
              ]}
            />
            <View style={styles.quickJumpRow}>
              <Pressable
                onPress={() => {
                  updateProgress(item.id, 1);
                  setJumpModalOpen(false);
                }}
                style={[
                  styles.quickJumpChip,
                  { backgroundColor: theme.surfaceElevated },
                ]}
              >
                <Text style={{ color: theme.textPrimary, fontSize: 12 }}>
                  First
                </Text>
              </Pressable>
              {readingState.stopperPage ? (
                <Pressable
                  onPress={() => {
                    updateProgress(item.id, readingState.stopperPage ?? 1);
                    setJumpModalOpen(false);
                  }}
                  style={[
                    styles.quickJumpChip,
                    { backgroundColor: theme.surfaceElevated },
                  ]}
                >
                  <Text style={{ color: theme.stopper, fontSize: 12 }}>
                    Stop p.{readingState.stopperPage}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  updateProgress(item.id, totalPages);
                  setJumpModalOpen(false);
                }}
                style={[
                  styles.quickJumpChip,
                  { backgroundColor: theme.surfaceElevated },
                ]}
              >
                <Text style={{ color: theme.textPrimary, fontSize: 12 }}>
                  Last
                </Text>
              </Pressable>
            </View>
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setJumpModalOpen(false)}
                style={styles.modalCancel}
              >
                <Text style={{ color: theme.textSecondary, fontWeight: '600' }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={handleJumpSubmit}
                style={[styles.modalSave, { backgroundColor: theme.accent }]}
              >
                <Text style={{ color: '#FBF8F1', fontWeight: '700' }}>Go</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Zoom & Fit Mode Modal */}
      <Modal
        visible={zoomSheetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setZoomSheetOpen(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.scrim }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
              Zoom &amp; Fit
            </Text>

            <View style={styles.optionGroup}>
              <Text
                style={[styles.optionLabel, { color: theme.textSecondary }]}
              >
                Page Fit Mode
              </Text>
              <View style={styles.chipRow}>
                {FIT_MODE_OPTIONS.map(opt => {
                  const active = zoomFitMode === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => setZoomFitMode(opt.id)}
                      style={[
                        styles.optionChip,
                        {
                          backgroundColor: active
                            ? theme.accentSoft
                            : theme.surfaceElevated,
                          borderColor: active ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? theme.accent : theme.textPrimary,
                          fontSize: 12,
                          fontWeight: '700',
                        }}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.optionGroup}>
              <Text
                style={[styles.optionLabel, { color: theme.textSecondary }]}
              >
                Double-Tap Zoom Level
              </Text>
              <View style={styles.chipRow}>
                {DOUBLE_TAP_OPTIONS.map(mult => {
                  const active = Math.abs(doubleTapZoomScale - mult) < 0.05;
                  return (
                    <Pressable
                      key={mult}
                      onPress={() => setDoubleTapZoomScale(mult)}
                      style={[
                        styles.optionChip,
                        {
                          backgroundColor: active
                            ? theme.accentSoft
                            : theme.surfaceElevated,
                          borderColor: active ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? theme.accent : theme.textPrimary,
                          fontSize: 12,
                          fontWeight: '700',
                        }}
                      >
                        {mult}×
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text
                  style={[styles.switchTitle, { color: theme.textPrimary }]}
                >
                  Keep Zoom Across Pages
                </Text>
                <Text
                  style={[styles.switchDesc, { color: theme.textSecondary }]}
                >
                  Locks your zoom ratio when flipping pages
                </Text>
              </View>
              <Switch
                value={keepZoomLevel}
                onValueChange={setKeepZoomLevel}
                trackColor={{ false: theme.border, true: theme.accent }}
              />
            </View>

            <Text style={[styles.zoomHint, { color: theme.textSecondary }]}>
              Pinch • Double-tap • Double-tap &amp; drag • Drag at edge to turn
            </Text>

            <View style={styles.modalActions}>
              {zoomState.isZoomed ? (
                <Pressable
                  onPress={() => {
                    triggerResetZoom();
                    setZoomSheetOpen(false);
                  }}
                  style={styles.modalCancel}
                >
                  <Text style={{ color: theme.accent, fontWeight: '700' }}>
                    Reset Zoom
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => setZoomSheetOpen(false)}
                style={[styles.modalSave, { backgroundColor: theme.accent }]}
              >
                <Text style={{ color: '#FBF8F1', fontWeight: '700' }}>
                  Done
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Quick Theme Modal */}
      <Modal
        visible={themeSheetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setThemeSheetOpen(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.scrim }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
              Eye-Comfort Themes
            </Text>
            <View style={styles.themeGrid}>
              {THEME_ORDER.map(tid => {
                const pal = THEMES[tid];
                const active = effectiveThemeId === tid;
                return (
                  <Pressable
                    key={tid}
                    onPress={() => setTheme(tid)}
                    style={[
                      styles.themeSwatch,
                      {
                        backgroundColor: pal.background,
                        borderColor: active ? pal.accent : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.swatchTitle, { color: pal.textPrimary }]}
                    >
                      {pal.name}
                    </Text>
                    <View
                      style={[
                        styles.swatchAccent,
                        { backgroundColor: pal.accent },
                      ]}
                    />
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              onPress={() => setThemeSheetOpen(false)}
              style={[styles.modalSave, { backgroundColor: theme.accent }]}
            >
              <Text style={{ color: '#FBF8F1', fontWeight: '700' }}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#111418',
    position: 'relative',
  },
  canvas: {
    flex: 1,
  },
  tapArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  statusBox: {
    paddingHorizontal: SPACING.xxl,
    alignItems: 'center',
    gap: SPACING.md,
  },
  statusTitle: {
    color: '#F4EFE4',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  statusCopy: {
    color: '#B8BFC9',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  statusNotice: {
    color: '#E5A952',
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  recoveryActions: {
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: 4,
  },
  retryBtn: {
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: RADII.pill,
  },
  retryBtnText: {
    color: '#FBF8F1',
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: 'rgba(244,239,228,0.22)',
  },
  secondaryActionText: {
    color: '#F4EFE4',
    fontSize: 13,
    fontWeight: '600',
  },
  textActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  textActionLabel: {
    color: '#B8BFC9',
    fontSize: 12,
    fontWeight: '600',
  },
  stopperRibbon: {
    position: 'absolute',
    right: 22,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 14,
    borderBottomLeftRadius: 6,
    borderBottomRightRadius: 6,
    zIndex: 10,
  },
  stopperRibbonText: {
    color: '#FBF8F1',
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 13,
  },
  edgeStrip: {
    position: 'absolute',
    top: '20%',
    bottom: '22%',
    width: 30,
    zIndex: 5,
  },
  leftEdge: {
    left: 0,
  },
  rightEdge: {
    right: 0,
  },
  hudPill: {
    position: 'absolute',
    top: '34%',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    gap: 8,
    zIndex: 20,
  },
  hudLeft: {
    left: 16,
  },
  hudRight: {
    right: 16,
  },
  hudLabel: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  hudTrack: {
    width: 6,
    height: 92,
    borderRadius: 3,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  hudFill: {
    width: '100%',
    borderRadius: 3,
  },
  hudValue: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  zoomResetPill: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    borderWidth: 1,
    zIndex: 14,
  },
  zoomResetText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  zoomResetAction: {
    fontSize: 12,
    fontWeight: '700',
  },
  optionGroup: {
    gap: 8,
  },
  optionLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  optionChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  switchDesc: {
    fontSize: 11,
    lineHeight: 15,
  },
  zoomHint: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: SPACING.lg,
    right: 78,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 12,
  },
  topPill: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backChevron: {
    width: 10,
    height: 10,
    left: 3,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    borderBottomLeftRadius: 1.5,
    transform: [{ rotate: '45deg' }],
  },
  jumpChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADII.pill,
  },
  jumpChipText: {
    color: '#FBF8F1',
    fontSize: 11,
    fontWeight: '700',
  },
  bottomChrome: {
    position: 'absolute',
    bottom: 0,
    left: SPACING.lg,
    right: SPACING.lg,
    gap: 10,
    zIndex: 12,
  },
  scrubberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  stepBtnText: {
    color: '#F4EFE4',
    fontSize: 22,
    fontWeight: '600',
  },
  scrubberTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  scrubberFill: {
    height: '100%',
    borderRadius: 2,
  },
  counterBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADII.sm,
    backgroundColor: 'rgba(18,22,27,0.68)',
  },
  pageCounter: {
    color: '#F4EFE4',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pillToolbar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    borderRadius: RADII.pill,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  toolBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 58,
    gap: 2,
  },
  toolIcon: {
    fontSize: 17,
  },
  toolLabel: {
    fontSize: 10,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  modalCard: {
    borderRadius: RADII.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  modalTitle: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontSize: 19,
    fontWeight: '700',
  },
  jumpInput: {
    height: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  quickJumpRow: {
    flexDirection: 'row',
    gap: 8,
  },
  quickJumpChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADII.pill,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
  },
  modalCancel: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  modalSave: {
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: RADII.pill,
    alignItems: 'center',
  },
  themeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  themeSwatch: {
    width: '48%',
    borderRadius: RADII.md,
    borderWidth: 2,
    padding: 12,
    gap: 8,
  },
  swatchTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  swatchAccent: {
    width: 24,
    height: 5,
    borderRadius: 3,
  },
});
