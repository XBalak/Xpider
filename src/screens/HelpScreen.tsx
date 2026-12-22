import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { RADII, SPACING, TYPOGRAPHY } from '../theme/tokens';

interface HelpItem {
  id: string;
  title: string;
  body: string;
}

const HELP_ITEMS: HelpItem[] = [
  {
    id: 'cache-blank',
    title: 'Blank or stuck covers',
    body: 'Go to Phone Settings → Apps → Xpider → Storage → Clear Cache. Your comics and progress stay safe.',
  },
  {
    id: 'storage-space',
    title: 'Free up space',
    body: 'Clear temporary previews anytime from Phone Settings → Apps → Xpider → Storage → Clear Cache.',
  },
  {
    id: 'cache-vs-data',
    title: 'Clear Cache vs. Clear Data',
    body: 'Tap Clear Cache only. Clear Data deletes your settings, folders, and reading progress.',
  },
  {
    id: 'missing-comics',
    title: 'Comics not showing up',
    body: 'Tap ↻ Scan in the Library, or tap + → Add New Comic Folder.',
  },
  {
    id: 'cannot-open',
    title: 'Comic won’t open',
    body: 'Only non-password .cbr image archives are supported. Try + → Open New Comic.',
  },
  {
    id: 'filter-reset',
    title: 'Filter resets on close',
    body: 'Filters reset to Name when closed from Recents. Tap × on the filter row to clear anytime.',
  },
  {
    id: 'screen-comfort',
    title: 'Screen too warm or dim',
    body: 'Adjust Blue-Light Warmth or Night Dimness in Settings.',
  },
  {
    id: 'zoom-gestures',
    title: 'Zooming & panning pages',
    body: 'Pinch to zoom, double-tap to zoom in/out, or double-tap and drag up/down for one-handed zoom. Tap Zoom in the reader bar for Fit Page, Fit Width, Fit Height, and Keep Zoom.',
  },
  {
    id: 'save-place',
    title: 'Save your spot',
    body: 'Tap Pin Page inside the reader to save a stop ribbon.',
  },
];

interface HelpScreenProps {
  onBack: () => void;
}

export function HelpScreen({ onBack }: HelpScreenProps) {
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
        <Text style={[styles.title, { color: theme.textPrimary }]}>Help</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
      >
        {HELP_ITEMS.map((item, idx) => (
          <View
            key={item.id}
            style={[
              styles.card,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <View style={styles.cardHeader}>
              <View
                style={[
                  styles.indexBadge,
                  { backgroundColor: theme.accentSoft },
                ]}
              >
                <Text style={[styles.indexText, { color: theme.accent }]}>
                  {idx + 1}
                </Text>
              </View>
              <Text style={[styles.itemTitle, { color: theme.textPrimary }]}>
                {item.title}
              </Text>
            </View>
            <Text style={[styles.itemBody, { color: theme.textSecondary }]}>
              {item.body}
            </Text>
          </View>
        ))}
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
    gap: 6,
  },
  backBtn: {
    alignSelf: 'flex-start',
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
    justifyContent: 'center',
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
    gap: 6,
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
  itemTitle: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
  },
  itemBody: {
    fontSize: 13,
    lineHeight: 19,
    paddingLeft: 34,
  },
});
