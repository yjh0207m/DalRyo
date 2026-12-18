import React, { useEffect, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Camera, ChevronLeft, Route } from 'lucide-react-native';
import { AppText, Badge, Button, Card, IconButton } from '../../components/ui';
import { RouteMap } from '../../components/maps/RouteMap';
import { ShareStudioScreen } from './ShareStudioScreen';
import type { RunDocument } from '../../types/run.types';
import type { CharacterDocument } from '../../types/character.types';
import { getRunStartedAtDate } from '../../services/run.service';
import { formatDuration, formatPace } from '../../utils/pace';
import { colors, fonts, radius } from '../../theme';
import { fetchParkLabel } from '../../services/park.service';

export function RunDetailScreen({
  run,
  character,
  onBack,
  onPosted,
  pending = false,
}: {
  run: RunDocument;
  character: CharacterDocument | null;
  onBack: () => void;
  onPosted?: () => void;
  pending?: boolean;
}) {
  const [share, setShare] = useState(false);
  const splits = (run.km_splits_sec ?? []).flatMap((seconds, index) =>
    typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
      ? [{km: index + 1, seconds}]
      : [],
  );
  const [parkLabel, setParkLabel] = useState<{
    name: string;
    course: string | null;
  } | null>(null);
  useEffect(() => {
    let active = true;
    setParkLabel(null);
    if (run.park_id)
      fetchParkLabel(run.park_id, run.course_id)
        .then(label => {
          if (active) setParkLabel(label);
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [run.park_id, run.course_id]);
  useEffect(() => {
    if (share) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, share]);
  if (share)
    return (
      <ShareStudioScreen
        run={run}
        character={character}
        onBack={() => setShare(false)}
        onPosted={onPosted}
      />
    );
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <IconButton
          icon={ChevronLeft}
          variant="plain"
          accessibilityLabel="기록 상세에서 뒤로"
          onPress={onBack}
        />
        <AppText variant="heading" style={styles.headerTitle}>
          러닝 저널
        </AppText>
        {/* 제목이 가운데 오도록 뒤로 가기 버튼과 같은 너비를 비워 둔다 */}
        <View style={styles.headerSpacer} />
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <View style={styles.dateHeading}>
          <AppText style={styles.eyebrow} color={colors.primaryInk}>
            A RUN TO REMEMBER
          </AppText>
          <AppText variant="subheading">
            {getRunStartedAtDate(run).toLocaleDateString('ko-KR', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
              weekday: 'long',
            })}
          </AppText>
          <AppText variant="caption" color={colors.textMuted}>
            {getRunStartedAtDate(run).toLocaleTimeString('ko-KR', {
              hour: '2-digit',
              minute: '2-digit',
            })}
            의 발자국
          </AppText>
        </View>
        {pending && (
          <AppText variant="caption" color={colors.primaryInk}>
            이 기기에 저장됨 · 연결되면 자동으로 동기화해요
          </AppText>
        )}
        <Card style={styles.stats}>
          <View style={styles.distance}>
            <AppText style={styles.distanceNumber} color={colors.primaryInk}>
              {run.distance_km.toFixed(2)}
            </AppText>
            <AppText variant="heading" color={colors.primaryInk}>
              km
            </AppText>
          </View>
          <View style={styles.metrics}>
            <DetailMetric
              label="시간"
              value={formatDuration(run.duration_sec)}
              paired={!!run.avg_cadence_spm}
            />
            <DetailMetric
              label="평균 페이스"
              value={run.distance_km > 0 ? formatPace(run.avg_pace_sec) : '—'}
              paired={!!run.avg_cadence_spm}
            />
            <DetailMetric label="칼로리" value={`${run.calories} kcal`} paired={!!run.avg_cadence_spm} />
            {!!run.avg_cadence_spm && (
              <DetailMetric label="평균 케이던스" value={`${run.avg_cadence_spm} spm`} paired />
            )}
          </View>
          <View style={styles.rewards}>
            {!pending && <Badge label={`획득 EXP ${run.exp_earned}`} />}
            <AppText variant="caption" color={colors.textMuted}>
              평균 속도 {run.avg_speed_kmh.toFixed(1)} km/h
            </AppText>
          </View>
        </Card>
        {splits.length > 0 && (
          <View style={styles.splits}>
            <AppText variant="heading">1km 구간 페이스</AppText>
            {splits.map(({km, seconds}) => (
              <View key={km} style={styles.splitRow}>
                <AppText color={colors.textMuted}>{km} km</AppText>
                <AppText variant="subheading">{formatPace(seconds)} /km</AppText>
              </View>
            ))}
          </View>
        )}
        {!!run.park_id && (
          <View style={styles.parkInfo}>
            <Route size={16} color={colors.primaryInk} />
            <View>
              <AppText variant="subheading">
                {parkLabel?.name ?? '공원 달리기'}
              </AppText>
              {!!parkLabel?.course && (
                <AppText variant="caption" color={colors.textMuted}>
                  {parkLabel.course}
                </AppText>
              )}
            </View>
          </View>
        )}
        <View style={styles.mapHeading}>
          <AppText variant="heading">내가 달린 길</AppText>
        </View>
        <Card padded={false} style={styles.mapCard}>
          <RouteMap route={run.route ?? []} offline={pending} />
        </Card>
        {!pending && <Button
          icon={Camera}
          label="오운완 카드"
          onPress={() => setShare(true)}
        />}
      </ScrollView>
    </SafeAreaView>
  );
}
function DetailMetric({ label, value, paired = false }: { label: string; value: string; paired?: boolean }) {
  return (
    <View style={[styles.metric, paired && styles.pairedMetric]}>
      <AppText variant="label" color={colors.textMuted}>
        {label}
      </AppText>
      <AppText variant="subheading" numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </AppText>
    </View>
  );
}
const styles = StyleSheet.create({
  splits: { gap: 8 },
  splitRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 54,
  },
  headerTitle: { flex: 1, textAlign: 'center' },
  headerSpacer: { width: 44, height: 44 },
  content: { padding: 20, gap: 18, paddingBottom: 40 },
  dateHeading: { gap: 7, paddingVertical: 6 },
  eyebrow: {
    fontFamily: fonts.semibold,
    fontSize: 9,
    lineHeight: 14,
    letterSpacing: 1.6,
  },
  stats: {
    backgroundColor: colors.surface,
    borderWidth: 0,
    padding: 22,
    gap: 18,
  },
  distance: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  distanceNumber: {
    fontFamily: fonts.extrabold,
    fontSize: 58,
    lineHeight: 70,
    letterSpacing: -2,
    fontVariant: ['tabular-nums'],
  },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: { flexGrow: 1, flexBasis: '26%', gap: 7 },
  pairedMetric: { flexBasis: '40%' },
  rewards: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  parkInfo: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  mapHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  mapCard: { overflow: 'hidden', borderRadius: radius.xl, padding: 12 },
});
