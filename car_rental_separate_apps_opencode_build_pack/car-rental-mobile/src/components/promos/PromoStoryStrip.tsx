import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';

export interface PromoStoryItem {
  id: string;
  label: string;
  deepLink: string;
  color?: string;
}

interface PromoStoryStripProps {
  stories: PromoStoryItem[];
  accentColor: string;
  onSelectStory: (story: PromoStoryItem) => void;
}

export function PromoStoryStrip({
  stories,
  accentColor,
  onSelectStory,
}: PromoStoryStripProps) {
  const [viewed, setViewed] = useState<Set<string>>(() => new Set());

  const handlePress = (story: PromoStoryItem) => {
    void Haptics.selectionAsync().catch(() => {});
    setViewed((prev) => {
      const next = new Set(prev);
      next.add(story.id);
      return next;
    });
    onSelectStory(story);
  };

  if (!stories || stories.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.container}
    >
      {stories.map((story) => {
        const ringColor = viewed.has(story.id)
          ? '#CBD5E1'
          : story.color || accentColor;
        const fillColor = story.color || accentColor;
        return (
          <Pressable
            key={story.id}
            onPress={() => handlePress(story)}
            style={styles.item}
            accessibilityLabel={story.label}
          >
            <View style={[styles.ring, { borderColor: ringColor }]}>
              <View style={[styles.circle, { backgroundColor: fillColor }]}>
                <Text style={styles.initials} numberOfLines={1}>
                  {String(story.label || 'Deal').slice(0, 4)}
                </Text>
              </View>
            </View>
            <Text style={styles.label} numberOfLines={1}>
              {story.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  item: {
    alignItems: 'center',
    width: 64,
  },
  ring: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2,
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: {
    width: '100%',
    height: '100%',
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: '#FFFFFF',
    fontSize: 11,
    fontFamily: 'Manrope_700Bold',
  },
  label: {
    marginTop: 5,
    fontSize: 11,
    fontFamily: 'Manrope_600SemiBold',
    color: '#0F172A',
    maxWidth: 62,
  },
});
