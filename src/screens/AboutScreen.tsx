import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { RADII, SPACING, TYPOGRAPHY } from '../theme/tokens';

const APP_DETAILS: Array<{ label: string; value: string }> = [
  { label: 'Version', value: '1.0' },
  { label: 'Format', value: '.cbr comic archives' },
  { label: 'Privacy', value: 'Offline only • No internet, no ads' },
  { label: 'Storage', value: 'Reads only files & folders you pick' },
];

interface AboutScreenProps {
  onBack: () => void;
}

export function AboutScreen({ onBack }: AboutScreenProps) {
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
        <Text style={[styles.title, { color: theme.textPrimary }]}>About</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={[
            styles.heroCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.appName, { color: theme.textPrimary }]}>
            Xpider
          </Text>
          <Text style={[styles.tagline, { color: theme.textSecondary }]}>
            Personal offline .cbr comic reader built for calm, eye-friendly
            reading.
          </Text>
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          {APP_DETAILS.map((row, idx) => (
            <React.Fragment key={row.label}>
              {idx > 0 ? (
                <View
                  style={[styles.divider, { backgroundColor: theme.border }]}
                />
              ) : null}
              <View style={styles.detailRow}>
                <Text
                  style={[styles.detailLabel, { color: theme.textSecondary }]}
                >
                  {row.label}
                </Text>
                <Text
                  style={[styles.detailValue, { color: theme.textPrimary }]}
                >
                  {row.value}
                </Text>
              </View>
            </React.Fragment>
          ))}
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
    gap: 12,
  },
  heroCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 18,
    gap: 6,
  },
  appName: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontSize: 26,
    fontWeight: '700',
  },
  tagline: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  card: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 11,
  },
  detailLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  detailValue: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});
