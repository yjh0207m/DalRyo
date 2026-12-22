import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { AppText } from '../../components/ui';
import type { RoomMember } from '../../services/room.service';
import { colors, fonts, spacing, themedStyles } from '../../theme';
import { formatPace } from '../../utils/pace';
import { formatTogetherDuration } from './TogetherRunMetrics';

type Finish = Pick<RoomMember, 'display_name' | 'duration_sec' | 'current_km' | 'pace_sec'>;
const ROW_HEIGHT = 46;
const LIST_HEIGHT = ROW_HEIGHT * 3;

export function TogetherResults({
  members, own, uid, goalKm, canWatch,
}: {
  members: RoomMember[];
  own: Finish;
  uid: string;
  goalKm: number;
  canWatch: boolean;
}) {
  const peers = members.filter(member => member.uid !== uid && member.state !== 'left');
  const stillRunning = canWatch ? peers.filter(member => member.state === 'active' || member.state === 'paused') : [];

  if (stillRunning.length) {
    return (
      <View style={styles.results} testID="together-watching">
        <AppText variant="subheading">아직 달리는 친구 {stillRunning.length}명</AppText>
        <ScrollView style={styles.resultsList} nestedScrollEnabled>
          {stillRunning.map(member => {
            const meters = member.current_km < goalKm
              ? Math.max(1, Math.round((goalKm - member.current_km) * 1000))
              : 0;
            const remaining = meters >= 1000
              ? { value: (meters / 1000).toFixed(2), unit: 'km' }
              : { value: String(meters), unit: 'm' };
            return (
              <View key={member.uid} style={styles.watchRow}>
                <View style={styles.watchInfo}>
                  <AppText variant="label" style={styles.runnerName} numberOfLines={1}>{member.display_name}</AppText>
                  <AppText variant="label" color={colors.textMuted}>
                    {meters === 0 ? '완주 확인 중' : member.state === 'paused' ? '일시정지 · 결승까지' : '결승까지'}
                  </AppText>
                </View>
                {meters > 0 && (
                  <AppText color={colors.primaryInk} style={styles.remaining}>
                    {remaining.value}<AppText style={styles.unit} color={colors.primaryInk}>{' '}{remaining.unit}</AppText>
                  </AppText>
                )}
              </View>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  const completed = peers.filter(member => member.state === 'finished');
  return (
    <View style={styles.results} testID="together-results">
      <View style={styles.resultRow}>
        <AppText variant="label" style={styles.resultName} color={colors.textMuted}>러너</AppText>
        <AppText variant="label" style={styles.resultNumber} align="right" color={colors.textMuted}>달린 시간</AppText>
        <AppText variant="label" style={styles.resultNumber} align="right" color={colors.textMuted}>평균 페이스</AppText>
      </View>
      <ScrollView style={styles.resultsList} nestedScrollEnabled>
        {[own, ...completed].map((member, index) => (
          <View key={index === 0 ? uid : completed[index - 1].uid} style={[styles.resultRow, styles.resultDivider]}>
            <AppText
              variant="label"
              style={[styles.resultName, styles.runnerName]}
              numberOfLines={1}
            >
              {member.display_name}{member.current_km < goalKm ? ' · 기록 종료' : ''}
            </AppText>
            <AppText variant="label" style={styles.resultNumber} align="right">{finishTime(member)}</AppText>
            <AppText variant="label" style={styles.resultNumber} align="right">
              {member.pace_sec > 0 ? `${formatPace(member.pace_sec)} /km` : '—'}
            </AppText>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

export function finishTime(member: Pick<Finish, 'duration_sec' | 'current_km' | 'pace_sec'>) {
  if (member.duration_sec && member.duration_sec > 0) {
    return formatTogetherDuration(member.duration_sec);
  }
  // Older app builds reported only rounded average pace and distance.
  const estimate = Math.round(member.current_km * member.pace_sec);
  return estimate > 0 ? `약 ${formatTogetherDuration(estimate)}` : '—';
}

const styles = themedStyles(() => ({
  results: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  resultsList: { flexGrow: 0, maxHeight: LIST_HEIGHT },
  watchRow: { minHeight: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  watchInfo: { flex: 1, minWidth: 0 },
  runnerName: { fontFamily: fonts.bold },
  remaining: { fontFamily: fonts.extrabold, fontSize: 26, lineHeight: 32, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: fonts.semibold, fontSize: 13 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 30 },
  resultDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  resultName: { flex: 1, minWidth: 0 },
  resultNumber: { width: 86, fontVariant: ['tabular-nums'] },
}));
