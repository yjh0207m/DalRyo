import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import type {SocialPost} from '../../services/social.service';
import {colors, radius, spacing} from '../../theme';
import {AppText} from './AppText';

export const POST_AUDIENCE = {
  public: '전체 공개',
  followers: '팔로워 공개',
  private: '나만 보기',
};

type Visibility = SocialPost['visibility'];

export function PostVisibilityPicker({value, onChange, disabled = false}: {
  value: Visibility;
  onChange: (value: Visibility) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.group} accessibilityRole="radiogroup">
      {(Object.keys(POST_AUDIENCE) as Visibility[]).map(option => (
        <Pressable key={option} accessibilityRole="radio"
          accessibilityLabel={POST_AUDIENCE[option]}
          accessibilityState={{checked: option === value, disabled}}
          disabled={disabled} onPress={() => onChange(option)}
          style={[styles.option, value === option && styles.selected]}>
          <AppText variant="label" color={value === option ? colors.primaryInk : colors.textMuted}>
            {POST_AUDIENCE[option]}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  option: {paddingHorizontal: spacing.md, minHeight: 44, justifyContent: 'center', borderRadius: radius.md},
  selected: {backgroundColor: colors.primarySoft},
});
