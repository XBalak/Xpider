import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ComicItem, ReadingState } from '../types/models';
import { useTheme } from '../theme/ThemeContext';
import { RADII, SPACING } from '../theme/tokens';
import { BookCoverArt } from './BookCoverArt';
import { ProgressRing } from './ProgressRing';

interface FloatingResumeBubbleProps {
  item: ComicItem;
  readingState: ReadingState;
  collapsed?: boolean;
  onPress: () => void;
}

export function FloatingResumeBubble({
  item,
  readingState,
  collapsed = false,
  onPress,
}: FloatingResumeBubbleProps) {
  const { theme } = useTheme();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Continue reading ${item.title}`}
      style={({ pressed }) => [
        styles.bubble,
        {
          backgroundColor: theme.overlayPill,
          borderColor: theme.overlayPillBorder,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
        collapsed ? styles.bubbleCollapsed : styles.bubbleExpanded,
      ]}
    >
      <View style={styles.thumbWrap}>
        <BookCoverArt item={item} compact showBadge={false} />
      </View>

      {!collapsed ? (
        <View style={styles.copy}>
          <Text
            style={[styles.kicker, { color: theme.accent }]}
            numberOfLines={1}
          >
            Continue Reading
          </Text>
          <Text
            style={[styles.title, { color: theme.textPrimary }]}
            numberOfLines={1}
          >
            {item.title}
          </Text>
        </View>
      ) : null}

      <ProgressRing
        progress={readingState.scrollProgress}
        size={34}
        strokeWidth={2.5}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    right: SPACING.lg,
    bottom: SPACING.lg,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADII.pill,
    borderWidth: 1,
    paddingVertical: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    elevation: 6,
  },
  bubbleExpanded: {
    paddingLeft: 8,
    paddingRight: 8,
    gap: 10,
    maxWidth: 256,
  },
  bubbleCollapsed: {
    paddingLeft: 6,
    paddingRight: 6,
    gap: 6,
  },
  thumbWrap: {
    width: 28,
    height: 36,
    borderRadius: 6,
    overflow: 'hidden',
  },
  copy: {
    flexShrink: 1,
  },
  kicker: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 1,
  },
});
