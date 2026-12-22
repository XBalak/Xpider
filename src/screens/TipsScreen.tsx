import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { RADII, SPACING, TYPOGRAPHY } from '../theme/tokens';

interface TipEntry {
  id: string;
  issue: string;
  solution: string;
  highlight?: boolean;
}

const TIPS: TipEntry[] = [
  {
    id: 'cache-blank',
    issue: 'Covers or pages look blank, stuck, or glitched',
    solution:
      'Open Phone Settings → Apps → Xpider → Storage → Clear Cache. Xpider keeps your comics, folders, and reading progress safe and automatically re-extracts missing covers and pages as you browse and read.',
  },
  {
    id: 'storage-space',
    issue: 'App storage size is getting large',
    solution:
      'Xpider caches extracted pages, cover thumbnails, and temporary archive copies with built-in limits (about 550 MB max). To free that space anytime, go to Phone Settings → Apps → Xpider → Storage → Clear Cache.',
  },
  {
    id: 'cache-vs-data',
    issue: 'Important: Clear Cache vs. Clear Data',
    solution:
      'Tap Clear Cache only — it removes temporary previews and keeps your library intact. Avoid Clear Data / Clear Storage unless you want to reset all themes, watched folders, and reading progress.',
    highlight: true,
  },
  {
    id: 'missing-comics',
    issue: 'New .cbr comics are not showing in the Library',
    solution:
      'Tap ↻ Scan in the top-right corner of the Library. If files are stored in another directory, tap + on the Library row → Add New Comic Folder to grant access to that folder.',
  },
  {
    id: 'cannot-open',
    issue: 'A comic fails to open or shows an error',
    solution:
      'Xpider supports .cbr comic archives containing images (RAR or ZIP-packed). Password-protected, corrupted, or unsupported formats cannot be decoded. Try opening a single file directly via + → Open New Comic.',
  },
  {
    id: 'filter-reset',
    issue: 'Library filter resets after closing the app',
    solution:
      'Filters (Name, Date Added, Size, Progress) are temporary by design and reset to Name when Xpider is closed from Recents. While using the app, tap × on the right side of the filter row to clear the active filter anytime.',
  },
  {
    id: 'screen-comfort',
    issue: 'Screen feels too warm, dim, or bright',
    solution:
      'In Settings, adjust Blue-Light Warmth (5% per step) and Night Dimness, or switch between Warm Sepia, Daylight Paper, Soft Slate Night, and OLED Midnight.',
  },
  {
    id: 'save-place',
    issue: 'Saving a stopping point inside a comic',
    solution:
      'While reading, tap Pin Page to place a Saved Stop ribbon on that page. You can jump straight back to it from the comic card or inside the reader controls.',
  },
];

interface TipsScreenProps {
  onBack: () => void;
}

export function TipsScreen({ onBack }: TipsScreenProps) {
  const { theme } = useTheme();

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back to Settings"
          style={({ pressed }) => [
            styles.backBtn,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <Text style={[styles.backBtnText, { color: theme.textPrimary }]}>
            ← Back
          </Text>
        </Pressable>

        <Text style={[styles.title, { color: theme.textPrimary }]}>
          Tips &amp; Fixes
        </Text>
        <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
          Solutions for common storage, cache &amp; reading issues
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
      >
        {TIPS.map((tip, idx) => (
          <View
            key={tip.id}
            style={[
              styles.card,
              {
                backgroundColor: tip.highlight
                  ? theme.highlightsFill.AMBER
                  : theme.surface,
                borderColor: tip.highlight
                  ? theme.highlights.AMBER
                  : theme.border,
              },
            ]}
          >
            <View style={styles.cardHeader}>
              <View
                style={[
                  styles.indexBadge,
                  {
                    backgroundColor: tip.highlight
                      ? theme.accent
                      : theme.accentSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.indexText,
                    { color: tip.highlight ? '#FBF8F1' : theme.accent },
                  ]}
                >
                  {idx + 1}
                </Text>
              </View>
              <Text style={[styles.issueTitle, { color: theme.textPrimary }]}>
                {tip.issue}
              </Text>
            </View>
            <Text style={[styles.solutionText, { color: theme.textSecondary }]}>
              {tip.solution}
            </Text>
          </View>
        ))}

        <Text style={[styles.footerNote, { color: theme.textSecondary }]}>
          All tips work 100% offline. Future troubleshooting guides will be added
          to this page.
        </Text>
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
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  backBtn: {
    alignSelf: 'flex-start',
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
    justifyContent: 'center',
    marginBottom: 4,
  },
  backBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  title: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontSize: 24,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 13,
  },
  body: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: 40,
    gap: 10,
  },
  card: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  indexBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  indexText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  issueTitle: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
  },
  solutionText: {
    fontSize: 13,
    lineHeight: 19,
    paddingLeft: 34,
  },
  footerNote: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
});
