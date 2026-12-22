import React, { useMemo, useState } from 'react';
import {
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
import { LibraryShimmerSkeleton } from '../components/ShimmerSkeleton';
import { StorageSource } from '../native';

const SORT_LABELS: Record<SortOption, string> = {
  LAST_READ: 'Last Read',
  NAME_ASC: 'Name',
  DATE_ADDED: 'Date Added',
  FILE_SIZE: 'Size',
  PROGRESS: 'Progress',
};

const SORT_ORDER: SortOption[] = [
  'LAST_READ',
  'NAME_ASC',
  'DATE_ADDED',
  'FILE_SIZE',
  'PROGRESS',
];

export function LibraryScreen() {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const [bubbleCollapsed, setBubbleCollapsed] = useState(false);

  const items = useXpiderStore(state => state.items);
  const readingStates = useXpiderStore(state => state.readingStates);
  const watchedFolders = useXpiderStore(state => state.watchedFolders);
  const searchOpen = useXpiderStore(state => state.searchOpen);
  const searchQuery = useXpiderStore(state => state.searchQuery);
  const viewMode = useXpiderStore(state => state.preferences.viewMode);
  const sortOption = useXpiderStore(state => state.preferences.sortOption);
  const isScanning = useXpiderStore(state => state.isScanning);
  const storageMode = useXpiderStore(state => state.storageMode);
  const storagePermissionGranted = useXpiderStore(
    state => state.storagePermissionGranted,
  );
  const noticeMessage = useXpiderStore(state => state.noticeMessage);
  const lastScanSummary = useXpiderStore(state => state.lastScanSummary);

  const setSearchOpen = useXpiderStore(state => state.setSearchOpen);
  const setSearchQuery = useXpiderStore(state => state.setSearchQuery);
  const setViewMode = useXpiderStore(state => state.setViewMode);
  const setSortOption = useXpiderStore(state => state.setSortOption);
  const openReader = useXpiderStore(state => state.openReader);
  const runScan = useXpiderStore(state => state.runScan);
  const clearNotice = useXpiderStore(state => state.clearNotice);
  const requestLegacyPermissionAndScan = useXpiderStore(
    state => state.requestLegacyPermissionAndScan,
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
      switch (sortOption) {
        case 'NAME_ASC':
          return compareNaturalTitles(a.title, b.title);
        case 'DATE_ADDED':
          return b.dateAdded - a.dateAdded;
        case 'FILE_SIZE':
          return b.fileSizeBytes - a.fileSizeBytes;
        case 'PROGRESS':
          return (stateB?.scrollProgress ?? 0) - (stateA?.scrollProgress ?? 0);
        case 'LAST_READ':
        default:
          return (stateB?.lastReadAt ?? 0) - (stateA?.lastReadAt ?? 0);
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
  const needsSourceSetup =
    StorageSource.isNativeAvailable &&
    !storagePermissionGranted &&
    watchedFolders.length === 0;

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
            style={[
              styles.iconPill,
              isCompactWidth && styles.iconPillCompact,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[styles.iconPillText, { color: theme.textSecondary }]}
            >
              {isScanning ? '…' : isCompactWidth ? '↻' : '↻ Scan'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              if (searchOpen) {
                setSearchQuery('');
                setSearchOpen(false);
              } else {
                setSearchOpen(true);
              }
            }}
            style={[
              styles.iconPill,
              styles.iconPillSquare,
              {
                backgroundColor: searchOpen ? theme.accentSoft : theme.surface,
                borderColor: searchOpen ? theme.accent : theme.border,
              },
            ]}
          >
            <Text
              style={[
                styles.iconPillText,
                { color: searchOpen ? theme.accent : theme.textPrimary },
              ]}
            >
              ⌕
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setViewMode(viewMode === 'GRID' ? 'LIST' : 'GRID')}
            style={[
              styles.iconPill,
              styles.iconPillSquare,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.iconPillText, { color: theme.textPrimary }]}>
              {viewMode === 'GRID' ? '≡' : '⊞'}
            </Text>
          </Pressable>
        </View>
      </View>

      {searchOpen ? (
        <View style={[styles.searchWrap, { paddingHorizontal: containerPad }]}>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search .cbr comics..."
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

      {/* Quick actions row (compact left-aligned pills, scrolls if needed on narrow screens) */}
      <View style={styles.actionContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.actionScroll}
          contentContainerStyle={[
            styles.actionRow,
            { paddingHorizontal: containerPad },
          ]}
        >
          <Pressable
            onPress={() => pickAndOpenCbrFile()}
            style={[
              styles.actionChip,
              { backgroundColor: theme.accent, borderColor: theme.accent },
            ]}
          >
            <Text numberOfLines={1} style={styles.actionChipPrimaryText}>
              + Open .cbr File
            </Text>
          </Pressable>
          <Pressable
            onPress={() =>
              isLegacyMode && !storagePermissionGranted
                ? requestLegacyPermissionAndScan()
                : addWatchedFolder()
            }
            style={[
              styles.actionChip,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[styles.actionChipText, { color: theme.textPrimary }]}
            >
              {isLegacyMode && !storagePermissionGranted
                ? 'Allow Storage Access'
                : '+ Add Comics Folder'}
            </Text>
          </Pressable>
        </ScrollView>
      </View>

      {/* Sort bar */}
      <View style={styles.sortContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[
            styles.sortRow,
            { paddingHorizontal: containerPad },
          ]}
          style={styles.sortScroll}
        >
          {SORT_ORDER.map(opt => {
            const active = sortOption === opt;
            return (
              <Pressable
                key={opt}
                onPress={() => setSortOption(opt)}
                style={[
                  styles.sortTab,
                  {
                    borderBottomColor: active ? theme.accent : 'transparent',
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.sortText,
                    {
                      color: active ? theme.textPrimary : theme.textSecondary,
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
      </View>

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

        {isScanning ? (
          <View
            style={[
              styles.scanBanner,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.scanBannerText, { color: theme.textSecondary }]}>
              Looking for .cbr comics…
            </Text>
          </View>
        ) : lastScanSummary && lastScanSummary.totalFilesFound > 0 ? (
          <View
            style={[
              styles.scanBanner,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.scanBannerText, { color: theme.textSecondary }]}>
              {lastScanSummary.totalFilesFound}{' '}
              {lastScanSummary.totalFilesFound === 1 ? '.cbr comic' : '.cbr comics'}{' '}
              ready offline
            </Text>
          </View>
        ) : null}

        {isScanning && items.length === 0 ? (
          <LibraryShimmerSkeleton
            viewMode={viewMode}
            numColumns={numColumns}
            cardWidth={cardWidth}
            gridGap={gridGap}
          />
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
                  ? 'Open Your .cbr Comics'
                  : 'No .cbr Files Found'}
            </Text>
            <Text style={[styles.emptyCopy, { color: theme.textSecondary }]}>
              {items.length > 0
                ? 'Try clearing your search.'
                : isLegacyMode && !storagePermissionGranted
                  ? 'Allow storage permission to automatically find all .cbr comic files on your phone.'
                  : 'Choose your Comics or Downloads folder once so Xpider finds all your .cbr files automatically — or open a single .cbr file right away. No Settings screen needed.'}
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
                {isLegacyMode && !storagePermissionGranted ? (
                  <Pressable
                    onPress={() => requestLegacyPermissionAndScan()}
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                  >
                    <Text style={styles.primaryBtnText}>
                      Allow Storage Permission
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => addWatchedFolder()}
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                  >
                    <Text style={styles.primaryBtnText}>
                      Choose Comics Folder
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() => pickAndOpenCbrFile()}
                  style={[
                    styles.secondaryBtn,
                    { borderColor: theme.border, backgroundColor: theme.background },
                  ]}
                >
                  <Text
                    style={[styles.secondaryBtnText, { color: theme.textPrimary }]}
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
    minHeight: 38,
    minWidth: 38,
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
  iconPillSquare: {
    paddingHorizontal: 10,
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
  actionContainer: {
    flexShrink: 0,
    flexGrow: 0,
  },
  actionScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    gap: 8,
  },
  actionChip: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionChipPrimaryText: {
    color: '#FBF8F1',
    fontSize: 12.5,
    lineHeight: 20,
    fontWeight: '700',
    textAlign: 'center',
    textAlignVertical: 'center',
    includeFontPadding: true,
  },
  actionChipText: {
    fontSize: 12.5,
    lineHeight: 20,
    fontWeight: '600',
    textAlign: 'center',
    textAlignVertical: 'center',
    includeFontPadding: true,
  },
  sortContainer: {
    flexShrink: 0,
    flexGrow: 0,
    marginTop: 6,
  },
  sortScroll: {
    flexGrow: 0,
    flexShrink: 0,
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
  scanBanner: {
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: SPACING.md,
  },
  scanBannerText: {
    fontSize: 12,
    lineHeight: 16,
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
