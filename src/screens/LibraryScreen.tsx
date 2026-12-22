import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { RADII, SPACING, TYPOGRAPHY } from '../theme/tokens';
import { useXpiderStore } from '../store/useXpiderStore';
import { SortOption } from '../types/models';
import {
  compareNaturalTitles,
  formatFileSize,
  formatRelativeTime,
} from '../services/formatUtils';
import { BookCoverArt } from '../components/BookCoverArt';
import { ProgressRing } from '../components/ProgressRing';
import { FloatingResumeBubble } from '../components/FloatingResumeBubble';
import { StorageSource } from '../native';

const SORT_LABELS: Record<SortOption, string> = {
  NAME_ASC: 'Name',
  DATE_ADDED: 'Date Added',
  FILE_SIZE: 'Size',
  PROGRESS: 'Progress',
};

const SORT_ORDER: SortOption[] = [
  'NAME_ASC',
  'DATE_ADDED',
  'FILE_SIZE',
  'PROGRESS',
];

export function LibraryScreen() {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const [bubbleCollapsed, setBubbleCollapsed] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [filterRowOpen, setFilterRowOpen] = useState(false);
  const [toolbarBottomY, setToolbarBottomY] = useState(0);
  const [filterRowBottomY, setFilterRowBottomY] = useState(0);
  const filterAnim = useRef(new Animated.Value(0)).current;

  const isHydrated = useXpiderStore(state => state.isHydrated);
  const items = useXpiderStore(state => state.items);
  const readingStates = useXpiderStore(state => state.readingStates);
  const watchedFolders = useXpiderStore(state => state.watchedFolders);
  const searchOpen = useXpiderStore(state => state.searchOpen);
  const searchQuery = useXpiderStore(state => state.searchQuery);
  const viewMode = useXpiderStore(state => state.preferences.viewMode);
  const hasSeenStoragePrompt = useXpiderStore(
    state => Boolean(state.preferences.hasSeenStoragePrompt),
  );
  const sortOption = useXpiderStore(state => state.sortOption);
  const hasActiveFilter = sortOption !== null;
  const isScanning = useXpiderStore(state => state.isScanning);
  const storageMode = useXpiderStore(state => state.storageMode);
  const storagePermissionGranted = useXpiderStore(
    state => state.storagePermissionGranted,
  );
  const noticeMessage = useXpiderStore(state => state.noticeMessage);
  const missingFileItemId = useXpiderStore(state => state.missingFileItemId);

  const setSearchOpen = useXpiderStore(state => state.setSearchOpen);
  const setSearchQuery = useXpiderStore(state => state.setSearchQuery);
  const setViewMode = useXpiderStore(state => state.setViewMode);
  const setSortOption = useXpiderStore(state => state.setSortOption);
  const openReader = useXpiderStore(state => state.openReader);
  const dismissMissingFilePrompt = useXpiderStore(
    state => state.dismissMissingFilePrompt,
  );
  const rescanAfterMissingFile = useXpiderStore(
    state => state.rescanAfterMissingFile,
  );
  const runScan = useXpiderStore(state => state.runScan);
  const clearNotice = useXpiderStore(state => state.clearNotice);
  const dismissStoragePrompt = useXpiderStore(
    state => state.dismissStoragePrompt,
  );
  const requestStoragePermissionAndScan = useXpiderStore(
    state => state.requestStoragePermissionAndScan,
  );
  const addWatchedFolder = useXpiderStore(state => state.addWatchedFolder);
  const pickAndOpenCbrFile = useXpiderStore(state => state.pickAndOpenCbrFile);

  const numColumns = width >= 1000 ? 5 : width >= 720 ? 4 : width >= 560 ? 3 : 2;
  const gridGap = SPACING.md;
  const containerPad = width < 360 ? SPACING.md : SPACING.lg;
  const railOffset = width >= 840 ? 84 : 0;
  const availableWidth = width - railOffset - containerPad * 2;
  const cardWidth = (availableWidth - gridGap * (numColumns - 1)) / numColumns;
  const wordmarkSize = Math.round(Math.min(30, Math.max(22, width * 0.068)));
  const isCompactWidth = width < 380;

  useEffect(() => {
    if (!filterRowOpen) {
      filterAnim.setValue(0);
      return;
    }
    filterAnim.setValue(0);
    Animated.timing(filterAnim, {
      toValue: 1,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [filterRowOpen, filterAnim]);

  useEffect(() => {
    if (!addMenuOpen && !filterRowOpen) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (addMenuOpen) {
        setAddMenuOpen(false);
        return true;
      }
      if (filterRowOpen) {
        setFilterRowOpen(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [addMenuOpen, filterRowOpen]);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = query
      ? items.filter(item =>
          `${item.title} ${item.folderName}`.toLowerCase().includes(query),
        )
      : items;

    return [...list].sort((a, b) => {
      const stateA = readingStates[a.id];
      const stateB = readingStates[b.id];
      if (sortOption === null) {
        // Default All Comics order: most recently opened first, then remaining comics below.
        const lastA = stateA?.lastReadAt ?? 0;
        const lastB = stateB?.lastReadAt ?? 0;
        if (lastA > 0 && lastB > 0 && lastA !== lastB) {
          return lastB - lastA;
        }
        if (lastA > 0 && lastB <= 0) {
          return -1;
        }
        if (lastB > 0 && lastA <= 0) {
          return 1;
        }
        const modDiff =
          (b.lastModified || b.dateAdded) - (a.lastModified || a.dateAdded);
        if (modDiff !== 0) {
          return modDiff;
        }
        return compareNaturalTitles(a.title, b.title);
      }

      switch (sortOption) {
        case 'DATE_ADDED':
          return b.dateAdded - a.dateAdded;
        case 'FILE_SIZE':
          return b.fileSizeBytes - a.fileSizeBytes;
        case 'PROGRESS':
          return (stateB?.scrollProgress ?? 0) - (stateA?.scrollProgress ?? 0);
        case 'NAME_ASC':
        default:
          return compareNaturalTitles(a.title, b.title);
      }
    });
  }, [items, searchQuery, readingStates, sortOption]);

  const resumeCandidate = useMemo(() => {
    let latestItem = null;
    let latestTime = -1;
    for (const item of items) {
      const st = readingStates[item.id];
      if (st && !st.isCompleted && st.lastReadAt > latestTime) {
        latestTime = st.lastReadAt;
        latestItem = item;
      }
    }
    if (!latestItem) {
      return null;
    }
    const st = readingStates[latestItem.id];
    return st ? { item: latestItem, state: st } : null;
  }, [items, readingStates]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setBubbleCollapsed(event.nativeEvent.contentOffset.y > 72);
  };

  const isLegacyMode = storageMode === 'LEGACY_PERMISSION';
  const supportsAutoScan =
    storageMode === 'LEGACY_PERMISSION' || storageMode === 'ALL_FILES_ACCESS';
  const needsSourceSetup =
    StorageSource.isNativeAvailable &&
    !storagePermissionGranted &&
    watchedFolders.length === 0;
  const showFirstLaunchPrompt =
    isHydrated &&
    supportsAutoScan &&
    needsSourceSetup &&
    !hasSeenStoragePrompt;
  const filterIconColor = filterRowOpen ? theme.accent : theme.textPrimary;
  const searchIconColor = searchOpen ? theme.accent : theme.textPrimary;
  const effectiveFilterBottomY = Math.max(
    filterRowBottomY,
    toolbarBottomY + 42,
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingHorizontal: containerPad }]}>
        <Text
          numberOfLines={1}
          style={[
            styles.wordmark,
            {
              color: theme.textPrimary,
              fontSize: wordmarkSize,
              lineHeight: Math.round(wordmarkSize * 1.3),
            },
          ]}
        >
          Xpider
        </Text>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => runScan()}
            disabled={isScanning}
            accessibilityRole="button"
            accessibilityLabel="Scan device for comics"
            accessibilityState={{ busy: isScanning, disabled: isScanning }}
            style={[
              styles.iconPill,
              isCompactWidth ? styles.iconPillCompact : styles.scanPillWide,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            {isScanning ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Text
                numberOfLines={1}
                style={[styles.iconPillText, { color: theme.textSecondary }]}
              >
                {isCompactWidth ? '↻' : '↻ Scan'}
              </Text>
            )}
          </Pressable>
          <Pressable
            onPress={() => {
              setAddMenuOpen(false);
              if (searchOpen) {
                setSearchQuery('');
                setSearchOpen(false);
              } else {
                setSearchOpen(true);
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={searchOpen ? 'Close search' : 'Search comics'}
            accessibilityState={{ expanded: searchOpen }}
            style={[
              styles.iconPill,
              styles.iconPillSquare,
              {
                backgroundColor: searchOpen ? theme.accentSoft : theme.surface,
                borderColor: searchOpen ? theme.accent : theme.border,
              },
            ]}
          >
            <View style={styles.searchIcon}>
              <View
                style={[styles.searchLens, { borderColor: searchIconColor }]}
              />
              <View
                style={[
                  styles.searchHandle,
                  { backgroundColor: searchIconColor },
                ]}
              />
            </View>
          </Pressable>
          <Pressable
            onPress={() => setViewMode(viewMode === 'GRID' ? 'LIST' : 'GRID')}
            accessibilityRole="button"
            accessibilityLabel={
              viewMode === 'GRID'
                ? 'Switch to list view'
                : 'Switch to grid view'
            }
            style={[
              styles.iconPill,
              styles.iconPillSquare,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            {viewMode === 'GRID' ? (
              <View style={styles.listIcon}>
                <View
                  style={[
                    styles.listIconCard,
                    { borderColor: theme.textPrimary },
                  ]}
                >
                  <View
                    style={[
                      styles.listIconThumb,
                      { backgroundColor: theme.textPrimary },
                    ]}
                  />
                  <View
                    style={[
                      styles.listIconBar,
                      { backgroundColor: theme.textPrimary },
                    ]}
                  />
                </View>
                <View
                  style={[
                    styles.listIconCard,
                    { borderColor: theme.textPrimary },
                  ]}
                >
                  <View
                    style={[
                      styles.listIconThumb,
                      { backgroundColor: theme.textPrimary },
                    ]}
                  />
                  <View
                    style={[
                      styles.listIconBar,
                      { backgroundColor: theme.textPrimary },
                    ]}
                  />
                </View>
              </View>
            ) : (
              <View style={styles.gridIcon}>
                <View style={styles.gridIconRow}>
                  <View
                    style={[
                      styles.gridIconCell,
                      { borderColor: theme.textPrimary },
                    ]}
                  />
                  <View
                    style={[
                      styles.gridIconCell,
                      { borderColor: theme.textPrimary },
                    ]}
                  />
                </View>
                <View style={styles.gridIconRow}>
                  <View
                    style={[
                      styles.gridIconCell,
                      { borderColor: theme.textPrimary },
                    ]}
                  />
                  <View
                    style={[
                      styles.gridIconCell,
                      { borderColor: theme.textPrimary },
                    ]}
                  />
                </View>
              </View>
            )}
          </Pressable>
        </View>
      </View>

      {searchOpen ? (
        <View style={[styles.searchWrap, { paddingHorizontal: containerPad }]}>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search comic..."
            placeholderTextColor={theme.textSecondary}
            style={[
              styles.searchInput,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                color: theme.textPrimary,
              },
            ]}
          />
        </View>
      ) : null}

      {/* Unified single toolbar row: All Comic + '+' dropdown + Filter icon */}
      <View
        onLayout={event => {
          const { y, height } = event.nativeEvent.layout;
          setToolbarBottomY(y + height);
        }}
        style={[
          styles.toolbarRow,
          {
            paddingHorizontal: containerPad,
            borderBottomColor: theme.border,
          },
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.allComicTitle, { color: theme.textPrimary }]}
        >
          All Comic
        </Text>

        <View style={styles.toolbarActions}>
          <Pressable
            onPress={() => {
              setFilterRowOpen(false);
              setAddMenuOpen(prev => !prev);
            }}
            accessibilityRole="button"
            accessibilityLabel="Add comic or folder"
            accessibilityState={{ expanded: addMenuOpen }}
            style={({ pressed }) => [
              styles.addTriggerBtn,
              {
                backgroundColor: theme.accent,
                borderColor: theme.accent,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.addTriggerGlyph,
                { transform: [{ rotate: addMenuOpen ? '45deg' : '0deg' }] },
              ]}
            >
              +
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setAddMenuOpen(false);
              setFilterRowOpen(prev => !prev);
            }}
            accessibilityRole="button"
            accessibilityLabel={
              sortOption !== null
                ? `Filter comics, active: ${SORT_LABELS[sortOption]}`
                : 'Filter comics'
            }
            accessibilityState={{ expanded: filterRowOpen }}
            style={({ pressed }) => [
              styles.filterTriggerBtn,
              {
                backgroundColor: filterRowOpen
                  ? theme.accentSoft
                  : theme.surface,
                borderColor: filterRowOpen ? theme.accent : theme.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <View style={styles.funnelIcon}>
              <View
                style={[styles.funnelRim, { backgroundColor: filterIconColor }]}
              />
              <View
                style={[
                  styles.funnelCone,
                  { borderTopColor: filterIconColor },
                ]}
              />
              <View
                style={[
                  styles.funnelStem,
                  { backgroundColor: filterIconColor },
                ]}
              />
            </View>
            {hasActiveFilter ? (
              <View
                pointerEvents="none"
                style={[
                  styles.filterActiveDot,
                  {
                    backgroundColor: theme.accent,
                    borderColor: theme.background,
                  },
                ]}
              />
            ) : null}
          </Pressable>
        </View>
      </View>

      {/* Collapsible filter options row (appears directly below toolbar on tap, auto-hides on selection) */}
      {filterRowOpen ? (
        <Animated.View
          onLayout={event => {
            const { y, height } = event.nativeEvent.layout;
            setFilterRowBottomY(y + height);
          }}
          style={[
            styles.sortContainer,
            {
              backgroundColor: theme.background,
              borderBottomColor: theme.border,
              opacity: filterAnim,
              transform: [
                {
                  translateY: filterAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-6, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.sortRowShell,
              { paddingRight: containerPad },
            ]}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[
                styles.sortRow,
                { paddingLeft: containerPad, paddingRight: SPACING.sm },
              ]}
              style={styles.sortScroll}
            >
              {SORT_ORDER.map(opt => {
                const active = sortOption === opt;
                return (
                  <Pressable
                    key={opt}
                    onPress={() => {
                      setSortOption(opt);
                      setFilterRowOpen(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.sortTab,
                      {
                        borderBottomColor: active
                          ? theme.accent
                          : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.sortText,
                        {
                          color: active
                            ? theme.textPrimary
                            : theme.textSecondary,
                          fontWeight: active ? '700' : '500',
                        },
                      ]}
                    >
                      {SORT_LABELS[opt]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View
              style={[
                styles.clearFilterDivider,
                { backgroundColor: theme.border },
              ]}
            />

            <Pressable
              onPress={() => {
                setSortOption(null);
                setFilterRowOpen(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={
                hasActiveFilter
                  ? 'Clear filter and restore recent order'
                  : 'Close filter options'
              }
              style={({ pressed }) => [
                styles.clearFilterBtn,
                hasActiveFilter && { backgroundColor: theme.accentSoft },
                pressed && { opacity: 0.72 },
              ]}
            >
              <View
                style={[
                  styles.clearCrossBar,
                  styles.clearCrossBarA,
                  {
                    backgroundColor: hasActiveFilter
                      ? theme.accent
                      : theme.textSecondary,
                  },
                ]}
              />
              <View
                style={[
                  styles.clearCrossBar,
                  styles.clearCrossBarB,
                  {
                    backgroundColor: hasActiveFilter
                      ? theme.accent
                      : theme.textSecondary,
                  },
                ]}
              />
            </Pressable>
          </View>
        </Animated.View>
      ) : null}

      <ScrollView
        onScroll={handleScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.scrollBody,
          { paddingHorizontal: containerPad },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {noticeMessage ? (
          <Pressable
            onPress={clearNotice}
            style={[
              styles.noticeBanner,
              {
                backgroundColor: theme.highlightsFill.AMBER,
                borderColor: theme.highlights.AMBER,
              },
            ]}
          >
            <Text style={[styles.noticeText, { color: theme.textPrimary }]}>
              {noticeMessage}
            </Text>
          </Pressable>
        ) : null}

        {isScanning && items.length === 0 ? (
          <View
            style={[
              styles.scanningCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.scanningTitle, { color: theme.textPrimary }]}>
              Scanning Your Device…
            </Text>
            <Text style={[styles.emptyCopy, { color: theme.textSecondary }]}>
              Automatically searching storage for all .cbr comic files.
            </Text>
          </View>
        ) : filteredItems.length === 0 ? (
          <View
            style={[
              styles.emptyState,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.emptyGlyph, { color: theme.accent }]}>◫</Text>
            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
              {items.length > 0
                ? 'No Matching Comics'
                : needsSourceSetup
                  ? 'Find Your Comics'
                  : 'No .cbr Files Found'}
            </Text>
            <Text style={[styles.emptyCopy, { color: theme.textSecondary }]}>
              {items.length > 0
                ? 'Try clearing your search.'
                : supportsAutoScan && !storagePermissionGranted
                  ? isLegacyMode
                    ? 'Allow storage permission to automatically find all .cbr comic files on your phone.'
                    : 'Allow All Files Access so Xpider can automatically detect all comics.'
                  : 'No .cbr comic files were found on your device. You can tap Scan to check again, or pick a folder manually.'}
            </Text>

            {items.length > 0 ? (
              <Pressable
                onPress={() => setSearchQuery('')}
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              >
                <Text style={styles.primaryBtnText}>Clear Search</Text>
              </Pressable>
            ) : (
              <View style={styles.emptyBtnStack}>
                {supportsAutoScan && !storagePermissionGranted ? (
                  <Pressable
                    onPress={() => requestStoragePermissionAndScan()}
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                  >
                    <Text style={styles.primaryBtnText}>
                      Allow Storage Access
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => runScan()}
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                  >
                    <Text style={styles.primaryBtnText}>Scan Device Again</Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() => addWatchedFolder()}
                  style={[
                    styles.secondaryBtn,
                    { borderColor: theme.border, backgroundColor: theme.background },
                  ]}
                >
                  <Text
                    style={[styles.secondaryBtnText, { color: theme.textPrimary }]}
                  >
                    Choose Folder Manually
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => pickAndOpenCbrFile()}
                  style={styles.textFallbackBtn}
                >
                  <Text
                    style={[
                      styles.textFallbackLabel,
                      { color: theme.textSecondary },
                    ]}
                  >
                    Open Single .cbr File
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : viewMode === 'GRID' ? (
          <View style={[styles.gridWrap, { gap: gridGap }]}>
            {filteredItems.map(item => {
              const st = readingStates[item.id];
              const pct = Math.round((st?.scrollProgress ?? 0) * 100);
              return (
                <Pressable
                  key={item.id}
                  onPress={() => openReader(item.id)}
                  style={({ pressed }) => [
                    styles.gridCard,
                    {
                      width: cardWidth,
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      opacity: pressed ? 0.9 : 1,
                    },
                  ]}
                >
                  <BookCoverArt item={item} />
                  <View style={styles.gridInfo}>
                    <Text
                      numberOfLines={1}
                      style={[styles.cardTitle, { color: theme.textPrimary }]}
                    >
                      {item.title}
                    </Text>
                    <View
                      style={[
                        styles.progressTrack,
                        { backgroundColor: theme.border },
                      ]}
                    >
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${pct}%`,
                            backgroundColor: theme.accent,
                          },
                        ]}
                      />
                    </View>
                    <View style={styles.cardMetaRow}>
                      <Text
                        style={[
                          styles.cardMeta,
                          { color: theme.textSecondary },
                        ]}
                      >
                        {st?.stopperPage
                          ? `Stop p.${st.stopperPage}`
                          : item.pageCount > 0
                            ? `${pct}% • ${item.pageCount}p`
                            : 'Tap to read'}
                      </Text>
                      <Text
                        style={[
                          styles.cardMeta,
                          { color: theme.textSecondary },
                        ]}
                      >
                        {formatFileSize(item.fileSizeBytes)}
                      </Text>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View style={styles.listStack}>
            {filteredItems.map(item => {
              const st = readingStates[item.id];
              return (
                <Pressable
                  key={item.id}
                  onPress={() => openReader(item.id)}
                  style={({ pressed }) => [
                    styles.listCard,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      opacity: pressed ? 0.9 : 1,
                    },
                  ]}
                >
                  <BookCoverArt item={item} compact />
                  <View style={styles.listCopy}>
                    <Text
                      numberOfLines={1}
                      style={[styles.listTitle, { color: theme.textPrimary }]}
                    >
                      {item.title}
                    </Text>
                    <View style={styles.listBadgeRow}>
                      <View
                        style={[
                          styles.miniBadge,
                          { backgroundColor: theme.surfaceElevated },
                        ]}
                      >
                        <Text
                          style={[
                            styles.miniBadgeText,
                            { color: theme.textPrimary },
                          ]}
                        >
                          CBR
                        </Text>
                      </View>
                      {st?.stopperPage ? (
                        <Text
                          style={[styles.stopperTag, { color: theme.stopper }]}
                        >
                          Stop p.{st.stopperPage}
                        </Text>
                      ) : null}
                      {item.pageCount > 0 ? (
                        <Text
                          style={[
                            styles.listMeta,
                            { color: theme.textSecondary },
                          ]}
                        >
                          {item.pageCount} pages
                        </Text>
                      ) : null}
                    </View>
                    <Text
                      style={[styles.listMeta, { color: theme.textSecondary }]}
                    >
                      {formatFileSize(item.fileSizeBytes)} •{' '}
                      {st ? formatRelativeTime(st.lastReadAt) : 'Unread'}
                    </Text>
                  </View>
                  <ProgressRing
                    progress={st?.scrollProgress ?? 0}
                    size={38}
                    strokeWidth={2.5}
                  />
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      {resumeCandidate ? (
        <FloatingResumeBubble
          item={resumeCandidate.item}
          readingState={resumeCandidate.state}
          collapsed={bubbleCollapsed}
          onPress={() => openReader(resumeCandidate.item.id)}
        />
      ) : null}

      {/* Outside-tap dismiss layers when filter row is open (split around the row to avoid Android elevation shadows) */}
      {filterRowOpen && !addMenuOpen ? (
        <>
          <Pressable
            accessibilityLabel="Close filter options"
            onPress={() => setFilterRowOpen(false)}
            style={[
              styles.filterBackdropTop,
              { height: toolbarBottomY },
            ]}
          />
          <Pressable
            accessibilityLabel="Close filter options"
            onPress={() => setFilterRowOpen(false)}
            style={[
              styles.filterBackdropBottom,
              { top: effectiveFilterBottomY },
            ]}
          />
        </>
      ) : null}

      {/* In-tree dropdown menu so EyeComfortOverlay applies uniformly */}
      {addMenuOpen ? (
        <>
          <Pressable
            accessibilityLabel="Close menu"
            onPress={() => setAddMenuOpen(false)}
            style={[StyleSheet.absoluteFill, styles.menuBackdrop]}
          />
          <View
            style={[
              styles.dropdownMenu,
              {
                top: toolbarBottomY + 6,
                right: containerPad,
                backgroundColor: theme.surfaceElevated,
                borderColor: theme.border,
              },
            ]}
          >
            <Pressable
              onPress={() => {
                setAddMenuOpen(false);
                pickAndOpenCbrFile();
              }}
              accessibilityRole="menuitem"
              style={({ pressed }) => [
                styles.dropdownItem,
                pressed && { backgroundColor: theme.accentSoft },
              ]}
            >
              <Text style={[styles.dropdownGlyph, { color: theme.accent }]}>
                ◫
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.dropdownLabel, { color: theme.textPrimary }]}
              >
                Open New Comic
              </Text>
            </Pressable>

            <View
              style={[
                styles.dropdownDivider,
                { backgroundColor: theme.border },
              ]}
            />

            <Pressable
              onPress={() => {
                setAddMenuOpen(false);
                if (supportsAutoScan && !storagePermissionGranted) {
                  requestStoragePermissionAndScan();
                } else {
                  addWatchedFolder();
                }
              }}
              accessibilityRole="menuitem"
              style={({ pressed }) => [
                styles.dropdownItem,
                pressed && { backgroundColor: theme.accentSoft },
              ]}
            >
              <Text style={[styles.dropdownGlyph, { color: theme.accent }]}>
                +
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.dropdownLabel, { color: theme.textPrimary }]}
              >
                {supportsAutoScan && !storagePermissionGranted
                  ? 'Allow Storage Access'
                  : 'Add Folder Manually'}
              </Text>
            </Pressable>
          </View>
        </>
      ) : null}

      {/* First-launch storage access pop-up */}
      <Modal
        visible={showFirstLaunchPrompt}
        transparent
        animationType="fade"
        onRequestClose={() => dismissStoragePrompt()}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.scrim }]}>
          <View
            style={[
              styles.permissionModalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.emptyGlyph, { color: theme.accent }]}>◫</Text>
            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
              Allow Storage Access
            </Text>
            <Text style={[styles.emptyCopy, { color: theme.textSecondary }]}>
              {isLegacyMode
                ? 'Grant storage permission so Xpider can automatically find all .cbr comic files on your device.'
                : 'Enable All Files Access in Settings so Xpider can automatically scan your phone for all .cbr comics. You can also choose a folder manually later.'}
            </Text>
            <View style={styles.emptyBtnStack}>
              <Pressable
                onPress={() => requestStoragePermissionAndScan()}
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              >
                <Text style={styles.primaryBtnText}>Allow Access</Text>
              </Pressable>
              <Pressable
                onPress={() => dismissStoragePrompt()}
                style={[
                  styles.secondaryBtn,
                  {
                    borderColor: theme.border,
                    backgroundColor: theme.background,
                  },
                ]}
              >
                <Text
                  style={[styles.secondaryBtnText, { color: theme.textPrimary }]}
                >
                  Not Now
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* File not found pop-up */}
      <Modal
        visible={missingFileItemId !== null}
        transparent
        animationType="fade"
        onRequestClose={() => dismissMissingFilePrompt()}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.scrim }]}>
          <View
            style={[
              styles.permissionModalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
              File not found
            </Text>
            <Text style={[styles.emptyCopy, { color: theme.textSecondary }]}>
              This file may have been moved or deleted. Tap Scan to refresh your
              library.
            </Text>
            <View style={styles.emptyBtnStack}>
              <Pressable
                onPress={() => {
                  rescanAfterMissingFile().catch(() => {});
                }}
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              >
                <Text style={styles.primaryBtnText}>↻ Scan</Text>
              </Pressable>
              <Pressable
                onPress={() => dismissMissingFilePrompt()}
                style={[
                  styles.secondaryBtn,
                  {
                    borderColor: theme.border,
                    backgroundColor: theme.background,
                  },
                ]}
              >
                <Text
                  style={[styles.secondaryBtnText, { color: theme.textPrimary }]}
                >
                  Cancel
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
    flexShrink: 0,
  },
  wordmark: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontWeight: '700',
    letterSpacing: -0.5,
    flexShrink: 1,
    includeFontPadding: true,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  iconPill: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillCompact: {
    paddingHorizontal: 10,
  },
  scanPillWide: {
    minWidth: 74,
  },
  iconPillSquare: {
    width: 44,
    height: 44,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  searchIcon: {
    width: 20,
    height: 20,
    position: 'relative',
  },
  searchLens: {
    position: 'absolute',
    top: 1.5,
    left: 1.5,
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  searchHandle: {
    position: 'absolute',
    top: 14,
    left: 11.5,
    width: 7,
    height: 2,
    borderRadius: 1,
    transform: [{ rotate: '45deg' }],
  },
  listIcon: {
    width: 19,
    height: 18,
    justifyContent: 'space-between',
  },
  listIconCard: {
    width: 19,
    height: 8,
    borderRadius: 2.2,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 2,
    gap: 2,
  },
  listIconThumb: {
    width: 3,
    height: 3,
    borderRadius: 0.6,
  },
  listIconBar: {
    flex: 1,
    height: 1.5,
    borderRadius: 0.75,
  },
  gridIcon: {
    width: 18,
    height: 18,
    justifyContent: 'space-between',
  },
  gridIconRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  gridIconCell: {
    width: 8,
    height: 8,
    borderRadius: 2,
    borderWidth: 1.8,
  },
  iconPillText: {
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '600',
    textAlign: 'center',
    textAlignVertical: 'center',
    includeFontPadding: true,
  },
  searchWrap: {
    paddingBottom: SPACING.sm,
    flexShrink: 0,
  },
  searchInput: {
    minHeight: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
    includeFontPadding: true,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 4,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  allComicTitle: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: 0.1,
    flexShrink: 1,
    includeFontPadding: true,
  },
  toolbarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  addTriggerBtn: {
    width: 38,
    height: 38,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addTriggerGlyph: {
    color: '#FBF8F1',
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '500',
    textAlign: 'center',
    includeFontPadding: false,
  },
  filterTriggerBtn: {
    width: 38,
    height: 38,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  funnelIcon: {
    width: 16,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  funnelRim: {
    width: 14,
    height: 2,
    borderTopLeftRadius: 1,
    borderTopRightRadius: 1,
  },
  funnelCone: {
    width: 14,
    height: 0,
    borderTopWidth: 6,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderBottomWidth: 0,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginTop: -0.5,
  },
  funnelStem: {
    width: 4,
    height: 5,
    borderBottomLeftRadius: 1,
    borderBottomRightRadius: 1,
    marginTop: -0.5,
  },
  filterActiveDot: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
  },
  sortContainer: {
    flexShrink: 0,
    flexGrow: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sortRowShell: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  clearFilterDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
    marginRight: 8,
  },
  clearFilterBtn: {
    width: 32,
    height: 32,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    position: 'relative',
  },
  clearCrossBar: {
    position: 'absolute',
    width: 12,
    height: 1.8,
    borderRadius: 1,
  },
  clearCrossBarA: {
    transform: [{ rotate: '45deg' }],
  },
  clearCrossBarB: {
    transform: [{ rotate: '-45deg' }],
  },
  filterBackdropTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 40,
    elevation: 40,
  },
  filterBackdropBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    elevation: 40,
  },
  menuBackdrop: {
    zIndex: 40,
    elevation: 40,
  },
  dropdownMenu: {
    position: 'absolute',
    minWidth: 214,
    borderRadius: RADII.lg,
    borderWidth: 1,
    paddingVertical: 4,
    zIndex: 41,
    elevation: 41,
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 20,
    overflow: 'hidden',
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  dropdownGlyph: {
    width: 18,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
    textAlign: 'center',
    includeFontPadding: false,
  },
  dropdownLabel: {
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    flexShrink: 1,
    includeFontPadding: true,
  },
  dropdownDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
  },
  sortScroll: {
    flex: 1,
    minWidth: 0,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    paddingVertical: 2,
  },
  sortTab: {
    minHeight: 40,
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 2,
    borderBottomWidth: 2,
  },
  sortText: {
    fontSize: 13,
    lineHeight: 22,
    letterSpacing: 0.2,
    textAlignVertical: 'center',
    includeFontPadding: true,
  },
  scrollBody: {
    paddingTop: SPACING.md,
    paddingBottom: 96,
  },
  noticeBanner: {
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: SPACING.md,
  },
  noticeText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
  },
  scanningCard: {
    borderRadius: RADII.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.xxl,
    paddingVertical: 48,
    alignItems: 'center',
    gap: SPACING.md,
    marginTop: SPACING.md,
  },
  scanningTitle: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  textFallbackBtn: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  textFallbackLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  permissionModalCard: {
    borderRadius: RADII.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.xxl,
    paddingVertical: 28,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  emptyState: {
    borderRadius: RADII.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.xxl,
    paddingVertical: 38,
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: SPACING.md,
  },
  emptyGlyph: {
    fontSize: 36,
    marginBottom: 4,
  },
  emptyTitle: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyCopy: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 310,
    marginBottom: SPACING.sm,
  },
  emptyBtnStack: {
    width: '100%',
    maxWidth: 260,
    gap: 10,
  },
  primaryBtn: {
    paddingHorizontal: 22,
    paddingVertical: 13,
    borderRadius: RADII.pill,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FBF8F1',
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  gridCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 8,
    marginBottom: 4,
  },
  gridInfo: {
    paddingTop: 8,
    paddingHorizontal: 2,
    gap: 5,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  progressTrack: {
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  cardMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  cardMeta: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  listStack: {
    gap: 10,
  },
  listCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
  listCopy: {
    flex: 1,
    gap: 4,
  },
  listTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  listBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  miniBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  stopperTag: {
    fontSize: 11,
    fontWeight: '600',
  },
  listMeta: {
    fontSize: 12,
  },
});
