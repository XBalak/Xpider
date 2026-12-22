import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import {
  RADII,
  SPACING,
  THEME_ORDER,
  THEMES,
  TYPOGRAPHY,
} from '../theme/tokens';
import { useXpiderStore } from '../store/useXpiderStore';
import { formatFileSize } from '../services/formatUtils';
import { HelpScreen } from './HelpScreen';
import { AboutScreen } from './AboutScreen';

type SettingsSubScreen = 'NONE' | 'HELP' | 'ABOUT';

export function SettingsScreen() {
  const { theme, effectiveThemeId, warmthLevel, dimnessLevel } = useTheme();
  const followSystemDark = useXpiderStore(
    state => state.preferences.followSystemDark,
  );
  const readingDirection = useXpiderStore(
    state => state.preferences.readingDirection,
  );
  const storageMode = useXpiderStore(state => state.storageMode);
  const storagePermissionGranted = useXpiderStore(
    state => state.storagePermissionGranted,
  );
  const watchedFolders = useXpiderStore(state => state.watchedFolders);
  const itemsCount = useXpiderStore(state => state.items.length);
  const cacheUsageBytes = useXpiderStore(state => state.cacheUsageBytes);

  const setTheme = useXpiderStore(state => state.setTheme);
  const setFollowSystemDark = useXpiderStore(
    state => state.setFollowSystemDark,
  );
  const setWarmthLevel = useXpiderStore(state => state.setWarmthLevel);
  const setDimnessLevel = useXpiderStore(state => state.setDimnessLevel);
  const setReadingDirection = useXpiderStore(state => state.setReadingDirection);
  const requestStoragePermissionAndScan = useXpiderStore(
    state => state.requestStoragePermissionAndScan,
  );
  const addWatchedFolder = useXpiderStore(state => state.addWatchedFolder);
  const removeWatchedFolder = useXpiderStore(state => state.removeWatchedFolder);
  const pickAndOpenCbrFile = useXpiderStore(state => state.pickAndOpenCbrFile);
  const refreshCacheUsage = useXpiderStore(state => state.refreshCacheUsage);
  const clearCache = useXpiderStore(state => state.clearCache);

  const [subScreen, setSubScreen] = useState<SettingsSubScreen>('NONE');

  useEffect(() => {
    refreshCacheUsage().catch(() => {});
  }, [refreshCacheUsage]);

  useEffect(() => {
    if (subScreen === 'NONE') {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSubScreen('NONE');
      return true;
    });
    return () => sub.remove();
  }, [subScreen]);

  if (subScreen === 'HELP') {
    return <HelpScreen onBack={() => setSubScreen('NONE')} />;
  }

  if (subScreen === 'ABOUT') {
    return <AboutScreen onBack={() => setSubScreen('NONE')} />;
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.textPrimary }]}>
          Settings
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
          Eye-Comfort Theme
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
                  styles.themeCard,
                  {
                    backgroundColor: pal.background,
                    borderColor: active ? pal.accent : theme.border,
                  },
                ]}
              >
                <View style={styles.swatchRow}>
                  <View
                    style={[
                      styles.swatchDot,
                      { backgroundColor: pal.surface },
                    ]}
                  />
                  <View
                    style={[styles.swatchDot, { backgroundColor: pal.accent }]}
                  />
                </View>
                <Text style={[styles.themeName, { color: pal.textPrimary }]}>
                  {pal.name}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.themeDesc, { color: pal.textSecondary }]}
                >
                  {pal.description}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={styles.row}>
            <View style={styles.rowCopy}>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                Follow System Dark Mode
              </Text>
              <Text style={[styles.rowDesc, { color: theme.textSecondary }]}>
                Auto-switches between Daylight and Soft Slate
              </Text>
            </View>
            <Switch
              value={followSystemDark}
              onValueChange={setFollowSystemDark}
              trackColor={{ false: theme.border, true: theme.accent }}
            />
          </View>

          <View style={[styles.divider, { backgroundColor: theme.border }]} />

          <View style={styles.row}>
            <View style={styles.rowCopy}>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                Blue-Light Warmth
              </Text>
              <Text style={[styles.rowDesc, { color: theme.textSecondary }]}>
                {Math.round((warmthLevel / 0.4) * 100)}% amber tint
              </Text>
            </View>
            <View style={styles.stepper}>
              <Pressable
                onPress={() => setWarmthLevel(warmthLevel - 0.02)}
                style={[
                  styles.stepBtn,
                  { backgroundColor: theme.surfaceElevated },
                ]}
              >
                <Text style={{ color: theme.textPrimary, fontWeight: '700' }}>
                  −
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setWarmthLevel(warmthLevel + 0.02)}
                style={[
                  styles.stepBtn,
                  { backgroundColor: theme.surfaceElevated },
                ]}
              >
                <Text style={{ color: theme.textPrimary, fontWeight: '700' }}>
                  +
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={[styles.divider, { backgroundColor: theme.border }]} />

          <View style={styles.row}>
            <View style={styles.rowCopy}>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                Night Dimness
              </Text>
              <Text style={[styles.rowDesc, { color: theme.textSecondary }]}>
                {Math.round((dimnessLevel / 0.65) * 100)}% extra dim
              </Text>
            </View>
            <View style={styles.stepper}>
              <Pressable
                onPress={() => setDimnessLevel(dimnessLevel - 0.08)}
                style={[
                  styles.stepBtn,
                  { backgroundColor: theme.surfaceElevated },
                ]}
              >
                <Text style={{ color: theme.textPrimary, fontWeight: '700' }}>
                  −
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setDimnessLevel(dimnessLevel + 0.08)}
                style={[
                  styles.stepBtn,
                  { backgroundColor: theme.surfaceElevated },
                ]}
              >
                <Text style={{ color: theme.textPrimary, fontWeight: '700' }}>
                  +
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={[styles.divider, { backgroundColor: theme.border }]} />

          <View style={styles.row}>
            <View style={styles.rowCopy}>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                Reading Direction
              </Text>
              <Text style={[styles.rowDesc, { color: theme.textSecondary }]}>
                {readingDirection === 'LTR'
                  ? 'Left to Right (Comics)'
                  : 'Right to Left (Manga)'}
              </Text>
            </View>
            <Pressable
              onPress={() =>
                setReadingDirection(readingDirection === 'LTR' ? 'RTL' : 'LTR')
              }
              style={[
                styles.pillToggle,
                { backgroundColor: theme.accentSoft },
              ]}
            >
              <Text
                style={{ color: theme.accent, fontWeight: '700', fontSize: 12 }}
              >
                {readingDirection}
              </Text>
            </Pressable>
          </View>
        </View>

        <View
          style={[
            styles.card,
            styles.sectionSpacer,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.rowDesc, { color: theme.textSecondary }]}>
            {itemsCount} {itemsCount === 1 ? '.cbr comic' : '.cbr comics'}{' '}
            indexed offline.
            {storageMode === 'LEGACY_PERMISSION'
              ? storagePermissionGranted
                ? ' Storage permission is granted.'
                : ' Tap below to allow automatic storage scan.'
              : storageMode === 'ALL_FILES_ACCESS'
                ? storagePermissionGranted
                  ? ' All Files Access is enabled for automatic device scanning.'
                  : ' Enable All Files Access to auto-scan your phone, or pick folders manually.'
                : ' Add folders directly with Android’s folder sheet.'}
          </Text>

          {watchedFolders.map(folder => (
            <View
              key={folder.id}
              style={[styles.folderRow, { borderColor: theme.border }]}
            >
              <View style={styles.rowCopy}>
                <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                  {folder.displayName}
                </Text>
                <Text style={[styles.rowDesc, { color: theme.textSecondary }]}>
                  {folder.fileCount} .cbr{' '}
                  {folder.fileCount === 1 ? 'file' : 'files'}
                </Text>
              </View>
              <Pressable
                onPress={() => removeWatchedFolder(folder.id)}
                style={styles.removeBtn}
              >
                <Text style={{ color: theme.stopper, fontWeight: '600', fontSize: 12 }}>
                  Remove
                </Text>
              </Pressable>
            </View>
          ))}

          {(storageMode === 'LEGACY_PERMISSION' ||
            storageMode === 'ALL_FILES_ACCESS') &&
          !storagePermissionGranted ? (
            <Pressable
              onPress={() => requestStoragePermissionAndScan()}
              style={[styles.outlineBtn, { borderColor: theme.accent }]}
            >
              <Text style={[styles.outlineBtnText, { color: theme.accent }]}>
                {storageMode === 'ALL_FILES_ACCESS'
                  ? 'Allow All Files Access'
                  : 'Allow Storage Permission'}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => addWatchedFolder()}
            style={[styles.outlineBtn, { borderColor: theme.accent }]}
          >
            <Text style={[styles.outlineBtnText, { color: theme.accent }]}>
              + Add Folder Manually
            </Text>
          </Pressable>

          <Pressable
            onPress={() => pickAndOpenCbrFile()}
            style={[styles.outlineBtn, { borderColor: theme.border }]}
          >
            <Text style={[styles.outlineBtnText, { color: theme.textPrimary }]}>
              Open Single .cbr File
            </Text>
          </Pressable>

          <View style={[styles.divider, { backgroundColor: theme.border }]} />

          <View style={styles.row}>
            <View style={styles.rowCopy}>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                Temporary Cache
              </Text>
              <Text style={[styles.rowDesc, { color: theme.textSecondary }]}>
                {cacheUsageBytes > 0 ? formatFileSize(cacheUsageBytes) : '0 B'} / 550 MB auto-managed (never deletes your comics)
              </Text>
            </View>
            <Pressable
              onPress={() => {
                clearCache().catch(() => {});
              }}
              style={[styles.pillToggle, { backgroundColor: theme.surfaceElevated }]}
            >
              <Text
                style={{
                  color: theme.textPrimary,
                  fontWeight: '700',
                  fontSize: 12,
                }}
              >
                Clear
              </Text>
            </Pressable>
          </View>
        </View>

        <View
          style={[
            styles.card,
            styles.sectionSpacer,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Pressable
            onPress={() => setSubScreen('HELP')}
            accessibilityRole="button"
            accessibilityLabel="Open Help"
            style={({ pressed }) => [
              styles.outlineBtn,
              {
                borderColor: theme.border,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <Text style={[styles.outlineBtnText, { color: theme.textPrimary }]}>
              Help
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setSubScreen('ABOUT')}
            accessibilityRole="button"
            accessibilityLabel="Open About"
            style={({ pressed }) => [
              styles.outlineBtn,
              {
                borderColor: theme.border,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <Text style={[styles.outlineBtnText, { color: theme.textPrimary }]}>
              About
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: 2,
  },
  title: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontSize: 26,
    fontWeight: '700',
  },
  body: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 40,
    gap: 10,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  sectionSpacer: {
    marginTop: SPACING.lg,
  },
  themeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: SPACING.sm,
  },
  themeCard: {
    width: '48.3%',
    borderRadius: RADII.lg,
    borderWidth: 2,
    padding: 12,
    gap: 6,
  },
  swatchRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 2,
  },
  swatchDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  themeName: {
    fontSize: 14,
    fontWeight: '700',
  },
  themeDesc: {
    fontSize: 11,
    lineHeight: 15,
  },
  card: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowCopy: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  rowDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  divider: {
    height: 1,
  },
  stepper: {
    flexDirection: 'row',
    gap: 8,
  },
  stepBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillToggle: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADII.pill,
  },
  folderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  removeBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  outlineBtn: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingVertical: 10,
    alignItems: 'center',
  },
  outlineBtnText: {
    fontWeight: '700',
    fontSize: 13,
  },
});
