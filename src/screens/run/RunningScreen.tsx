import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDialect } from '../../locales/DialectProvider';
import {
  Alert,
  AppState,
  BackHandler,
  Pressable,
  StatusBar,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Lock, LockOpen, MapPinOff, Pause, Play, Square, Timer, X } from 'lucide-react-native';
import { CharacterView } from '../../components/character/CharacterView';
import { SpeechBubble } from '../../components/character/SpeechBubble';
import { RunningWorld } from '../../components/scene/RunningWorld';
import {
  AppText,
  Badge,
  Button,
  IconButton,
  ProgressBar,
} from '../../components/ui';
import { useRunSession, type RunResult } from '../../hooks/useRunSession';
import { formatTogetherDuration, TogetherRunMetrics } from '../together/TogetherRunMetrics';
import {
  colors,
  fonts,
  statusBarOnPrimary,
  statusBarStyle,
  typography,
  themedStyles,
} from '../../theme';
import type {
  CharacterStage,
  CharacterType,
  EquippedOutfit,
} from '../../types/character.types';
import type { RunGoalType } from '../../types/run.types';
import { getMotion } from '../../utils/motion';
import {
  calculateAveragePace,
  calculateCurrentPace,
  formatDuration,
  formatPace,
} from '../../utils/pace';
import type { RunContext, RunSessionSnapshot } from '../../types/runSession';

type Props = {
  goalType: RunGoalType;
  goalValue: number | null;
  characterType: CharacterType;
  characterStage: CharacterStage;
  equipped?: EquippedOutfit;
  weightKg: number | null;
  context: RunContext;
  restore?: RunSessionSnapshot;
  onFinish: (result: RunResult) => void;
  onCancel: () => void;
  onProgress?: (km: number, pace: number, paused: boolean) => void;
  renderTrack?: (progress: {
    km: number;
    pace: number;
    running: boolean;
  }) => React.ReactNode;
  finishAtGoal?: boolean;
  cancelMessage?: string;
  contextLabel?: string;
};

const COUNTDOWN_MS = 3000;
const CHARACTER_SIZE = 160;

export function RunningScreen({
  goalType,
  goalValue,
  characterType,
  characterStage,
  context,
  restore,
  onFinish,
  onCancel,
  onProgress,
  renderTrack,
  finishAtGoal = false,
  cancelMessage,
  contextLabel,
  equipped,
}: Props) {
  const insets = useSafeAreaInsets();
  const t = useDialect();
  const compact = useWindowDimensions().height < 740;
  const session = useRunSession({ context, restore });
  const [countdown, setCountdown] = useState(0);
  const [worldHeight, setWorldHeight] = useState(0);
  const [locked, setLocked] = useState(false);
  const { begin, countdownEndsAt } = session;

  useEffect(() => {
    const start = () => begin(restore ? 0 : COUNTDOWN_MS);
    start();
    if (restore) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') start();
    });
    return () => subscription.remove();
  }, [begin, restore]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      const remaining = Math.max(0, (countdownEndsAt ?? 0) - Date.now());
      setCountdown(Math.ceil(remaining / 1000));
      if (remaining > 0) timer = setTimeout(update, remaining % 1000 || 1000);
    };
    update();
    if (!countdownEndsAt) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') update();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [countdownEndsAt]);

  const paceSec = calculateAveragePace(session.elapsedSec, session.distanceKm);
  const cadence = session.cadenceSpm && Number.isFinite(session.cadenceSpm) && session.cadenceSpm > 0
    ? Math.round(session.cadenceSpm)
    : null;
  const currentPaceSec =
    session.phase === 'running' && session.gpsStatus === 'tracking'
      ? calculateCurrentPace(session.speedKmh)
      : 0;
  const progress = getGoalProgress(goalType, goalValue, session);
  const cheer = useCheer(
    Math.floor(session.distanceKm),
    progress !== null && progress >= 1,
    t,
  );
  const motion =
    session.phase === 'running' ? getMotion(session.speedKmh) : 'rest';
  const paused = session.phase === 'paused';
  const currentPaceValue = currentPaceSec > 0
    ? formatPace(currentPaceSec)
    : paused || session.phase !== 'running'
    ? '—'
    : session.gpsStatus === 'denied'
    ? '위치 꺼짐'
    : session.gpsStatus === 'error'
    ? '위치 확인 중'
    : '측정 중';
  const latestProgress = useRef({
    onProgress,
    km: session.distanceKm,
    pace: paceSec,
    paused,
    phase: session.phase,
  });
  latestProgress.current = {
    onProgress,
    km: session.distanceKm,
    pace: paceSec,
    paused,
    phase: session.phase,
  };
  const hasProgress = !!onProgress;
  useEffect(() => {
    if (!hasProgress) return;
    const timer = setInterval(() => {
      const p = latestProgress.current;
      if (p.phase === 'running' || p.phase === 'paused')
        p.onProgress?.(p.km, p.pace, p.paused);
    }, 5000);
    return () => clearInterval(timer);
  }, [hasProgress]);

  const confirmCancel = useCallback(() => {
    if (locked || session.busy) return;
    Alert.alert(
      '달리기를 그만둘까요?',
      cancelMessage ?? '지금까지 기록은 저장되지 않아요.',
      [
        { text: '계속 달리기', style: 'cancel' },
        {
          text: '나가기',
          style: 'destructive',
          onPress: async () => {
            if (await session.cancel()) onCancel();
          },
        },
      ],
    );
  }, [cancelMessage, locked, onCancel, session]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmCancel();
      return true;
    });
    return () => sub.remove();
  }, [confirmCancel]);

  const finishRequested = useRef(false);
  const { finish: finishSession } = session;
  const finish = useCallback(async () => {
    if (finishRequested.current) return;
    finishRequested.current = true;
    const result = await finishSession();
    if (result) onFinish(result);
    else finishRequested.current = false;
  }, [finishSession, onFinish]);
  const triedAutoFinish = useRef(false);
  useEffect(() => {
    if (
      !finishAtGoal ||
      (session.phase !== 'finished' &&
        (session.phase !== 'running' || progress === null || progress < 1)) ||
      session.busy ||
      triedAutoFinish.current
    )
      return;
    triedAutoFinish.current = true;
    finish();
  }, [finishAtGoal, progress, session.phase, session.busy, finish]);

  const characterSize = Math.min(
    CHARACTER_SIZE,
    Math.max(72, worldHeight * 0.8),
  );
  const statusText = paused
    ? '일시정지'
    : session.phase === 'ready'
    ? '시작 준비'
    : session.phase === 'finished'
    ? '달리기 종료'
    : '기록 중';
  return (
    <View style={[styles.screen, renderTrack && styles.togetherScreen]}>
      <StatusBar
        barStyle={countdown > 0 ? statusBarOnPrimary() : statusBarStyle()}
        backgroundColor={countdown > 0 ? colors.primary : colors.surface}
      />
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        {renderTrack ? <View style={styles.togetherHeaderSpace} /> : <View style={styles.statusLabel}>
          <View style={[styles.statusDot, {backgroundColor: paused ? colors.accent : colors.primary}]} />
          <AppText
            variant="label"
            color={paused ? colors.accentInk : colors.primaryInk}
          >
            {statusText}
          </AppText>
        </View>}
        {renderTrack ? (
          <AppText variant="subheading">{contextLabel ?? '같이 달리기'}</AppText>
        ) : (
          <Badge label={getGoalLabel(goalType, goalValue)} tone={paused ? 'warm' : 'brand'} />
        )}
        {locked ? (
          <View style={styles.lockBadge} accessible accessibilityLabel="터치 잠금 중">
            <Lock size={20} color={colors.primaryInk} />
          </View>
        ) : (
          <IconButton
            icon={X}
            variant="plain"
            accessibilityLabel="달리기 그만두기"
            disabled={session.busy}
            onPress={confirmCancel}
          />
        )}
      </View>
      {renderTrack ? (
        <View style={styles.togetherStats}>
          <View style={styles.statusLabel}>
            <View style={[styles.statusDot, {backgroundColor: paused ? colors.accent : colors.primary}]} />
            <AppText variant="label" color={paused ? colors.accentInk : colors.primaryInk}>{statusText}</AppText>
          </View>
          <TogetherRunMetrics
            distanceKm={session.distanceKm}
            highlight={{ label: '현재 페이스', value: currentPaceValue, unit: currentPaceSec > 0 ? '/km' : undefined }}
            metrics={[
              { label: '시간', value: formatTogetherDuration(session.elapsedSec) },
              { label: '평균 페이스', value: paceSec > 0 ? formatPace(paceSec) : '—', unit: paceSec > 0 ? '/km' : undefined },
              { label: '케이던스', value: cadence ? String(cadence) : '—', unit: cadence ? 'spm' : undefined },
            ]}
          />
        </View>
      ) : <View style={[styles.stats, compact && styles.compactStats]}>
        <View style={styles.cardHeading}>
          <AppText variant="label" color={colors.textMuted}>
            달린 거리
          </AppText>
          <AppText
            variant="label"
            color={colors.primaryInk}
            numberOfLines={1}
            style={styles.contextTitle}
          >
            {contextLabel}
          </AppText>
        </View>
        <View style={styles.heroValue}>
          <AppText
            style={[styles.heroNumber, compact && styles.compactNumber]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {session.distanceKm.toFixed(2)}
          </AppText>
          <AppText style={styles.km} color={colors.primaryInk}>
            km
          </AppText>
        </View>
        <View style={styles.statRow}>
          <Stat
            label="시간"
            value={formatDuration(session.elapsedSec)}
            unit="분:초"
          />
          <Stat
            label="현재 페이스"
            value={currentPaceValue}
            unit={currentPaceSec > 0 ? '/km' : undefined}
          />
          <Stat
            label="평균 페이스"
            value={paceSec > 0 ? formatPace(paceSec) : `—`}
            unit="/km"
          />
          <Stat label="케이던스" value={cadence ? String(cadence) : '—'} unit="spm" />
          <Stat label="칼로리" value={String(session.calories)} unit="kcal" />
        </View>
        {progress !== null && (
          <View style={styles.progress}>
            <View style={styles.cardHeading}>
              <AppText variant="caption" color={colors.textMuted}>
                {progress >= 1
                  ? finishAtGoal
                    ? '목표 달성!'
                    : '목표 달성! 더 달려도 좋아요'
                  : '목표까지 한 걸음씩'}
              </AppText>
              <AppText variant="label" color={colors.primaryInk}>
                {Math.min(100, Math.floor(progress * 100))}%
              </AppText>
            </View>
            <ProgressBar value={progress} height={5} color={colors.primary}
              trackColor={colors.progressTrack} />
          </View>
        )}
      </View>}
      {!!session.error && (
        <View style={styles.sessionError}>
          <AppText color={colors.danger} accessibilityRole="alert">
            {session.error}
          </AppText>
          {session.phase === 'ready' && (
            <Pressable accessibilityRole="button" onPress={() => begin(restore ? 0 : COUNTDOWN_MS)}>
              <AppText color={colors.primaryInk}>다시 시작</AppText>
            </Pressable>
          )}
        </View>
      )}
      {renderTrack ? (
        renderTrack({
          km: session.distanceKm,
          pace: paceSec,
          running: session.phase === 'running',
        })
      ) : (
        <View
          style={styles.ground}
          onLayout={event => setWorldHeight(event.nativeEvent.layout.height)}
        >
          {worldHeight > 0 && (
            <RunningWorld
              speedKmh={session.phase === 'running' ? session.speedKmh : 0}
              height={worldHeight}
              groundTop={0.73}
              cloudsTop={0.08}
              style={StyleSheet.absoluteFill}
            >
              <View
                style={[
                  styles.character,
                  {
                    width: characterSize,
                    height: characterSize,
                    marginTop: -characterSize * 0.82,
                  },
                ]}
              >
                <CharacterView
                  type={characterType}
                  stage={characterStage}
                  motion={motion}
                  equipped={equipped}
                  size={characterSize}
                  dust={session.phase === 'running'}
                />
                {cheer && (
                  <SpeechBubble
                    text={cheer}
                    style={{ bottom: characterSize * 0.98 }}
                  />
                )}
              </View>
            </RunningWorld>
          )}
        </View>
      )}
      <View style={[styles.controlDock, renderTrack && styles.togetherDock, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.dockStatus}>
          {locked ? (
            <AppText variant="caption" color={colors.textMuted}>
              터치 잠금 중 · 달리기는 계속 기록돼요
            </AppText>
          ) : session.gpsStatus === 'denied' || session.gpsStatus === 'error' ? (
            <>
              <MapPinOff size={14} color={colors.danger} />
              <AppText variant="caption" color={colors.danger}>
                {session.gpsStatus === 'denied'
                  ? '위치 권한을 확인해 주세요'
                  : 'GPS 신호를 확인하고 있어요'}
              </AppText>
            </>
          ) : (
            <>
              <Timer size={14} color={colors.textMuted} />
              <AppText variant="caption" color={colors.textMuted}>
                {paused
                  ? '준비되면 다시 이어 달려요'
                  : '화면을 꺼도 달리기는 계속 기록돼요'}
              </AppText>
            </>
          )}
        </View>
        <View style={styles.controls}>
          {locked ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="터치 잠금 해제"
              accessibilityHint="길게 눌러서 잠금 해제"
              accessibilityActions={[{ name: 'activate', label: '잠금 해제' }]}
              onAccessibilityAction={event => {
                if (event.nativeEvent.actionName === 'activate') setLocked(false);
              }}
              onAccessibilityTap={() => setLocked(false)}
              delayLongPress={800}
              onLongPress={() => setLocked(false)}
              style={({ pressed }) => [styles.unlock, {
                backgroundColor: pressed ? colors.primaryBorder : colors.primarySoft,
              }]}
            >
              <LockOpen size={20} color={colors.primaryInk} />
              <AppText variant="subheading" color={colors.primaryInk}>
                길게 눌러 잠금 해제
              </AppText>
            </Pressable>
          ) : paused ? (
            <>
              <Button
                icon={Square}
                label="종료"
                variant="secondary"
                disabled={session.busy}
                onPress={finish}
                style={styles.control}
              />
              <Button
                icon={Play}
                label="계속 달리기"
                disabled={session.busy}
                onPress={session.resume}
                style={styles.control}
              />
            </>
          ) : (
            <>
              <Button
                icon={Pause}
                label={session.phase === 'ready' ? '달리기 준비 중' : '일시정지'}
                disabled={session.phase !== 'running' || session.busy}
                onPress={session.pause}
                style={styles.control}
              />
              {session.phase === 'running' && (
                <IconButton
                  icon={Lock}
                  accessibilityLabel="터치 잠금"
                  variant="surface"
                  size={56}
                  disabled={session.busy}
                  onPress={() => setLocked(true)}
                />
              )}
            </>
          )}
        </View>
      </View>
      {countdown > 0 && (
        <View style={[styles.countdownOverlay, {backgroundColor: colors.primary}]}>
          <AppText style={styles.countdownText} color={colors.textOnPrimary}>
            {countdown}
          </AppText>
          <AppText variant="subheading" color={colors.textOnPrimary}>
            {t('run.countdown')}
          </AppText>
        </View>
      )}
    </View>
  );
}
// 1km를 넘길 때마다, 그리고 목표를 처음 달성했을 때 캐릭터가 잠깐 응원한다
const CHEER_MS = 3500;
function useCheer(
  km: number,
  goalReached: boolean,
  t: ReturnType<typeof useDialect>,
) {
  const [cheer, setCheer] = useState<string | null>(null);
  const goalShown = useRef(false);

  useEffect(() => {
    if (km > 0) setCheer(t('run.cheerKm', { km }));
  }, [km, t]);

  useEffect(() => {
    if (goalReached && !goalShown.current) {
      goalShown.current = true;
      setCheer(t('run.cheerGoal'));
    }
  }, [goalReached, t]);

  useEffect(() => {
    if (!cheer) return undefined;
    const timer = setTimeout(() => setCheer(null), CHEER_MS);
    return () => clearTimeout(timer);
  }, [cheer]);

  return cheer;
}

function Stat({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit?: string;
}) {
  return (
    <View style={styles.stat}>
      <AppText
        variant="label"
        color={colors.textMuted}
        style={styles.statLabel}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {label}
      </AppText>
      <AppText
        style={[styles.statNumber, !unit && styles.statStatus]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </AppText>
      {unit ? (
        <AppText style={styles.statUnit} color={colors.textMuted}>
          {unit}
        </AppText>
      ) : (
        <View style={styles.emptyUnit} />
      )}
    </View>
  );
}

function getGoalLabel(goalType: RunGoalType, goalValue: number | null) {
  if (goalType === 'time') return `${goalValue}분 달리기`;
  if (goalType === 'distance') return `${goalValue}km 달리기`;
  if (goalType === 'calorie') return `${goalValue}kcal 태우기`;
  return '자유 달리기';
}

function getGoalProgress(
  goalType: RunGoalType,
  goalValue: number | null,
  {
    elapsedSec,
    distanceKm,
    calories,
  }: { elapsedSec: number; distanceKm: number; calories: number },
) {
  if (!goalValue || goalType === 'free') return null;
  if (goalType === 'time') return elapsedSec / (goalValue * 60);
  if (goalType === 'distance') return distanceKm / goalValue;
  return calories / goalValue;
}

const styles = themedStyles(() => ({
  contextTitle: { flex: 1, textAlign: 'right' },
  screen: { flex: 1, backgroundColor: colors.sky },
  togetherScreen: { backgroundColor: colors.background },
  togetherHeaderSpace: { width: 44 },
  togetherStats: { paddingHorizontal: 20, paddingTop: 12, gap: 8 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    backgroundColor: colors.surface,
  },
  statusLabel: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stats: {
    backgroundColor: colors.surface,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 20,
  },
  compactStats: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 14 },
  cardHeading: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  heroValue: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    justifyContent: 'center',
    marginVertical: 12,
  },
  heroNumber: {
    fontFamily: fonts.extrabold,
    fontSize: 80,
    lineHeight: 92,
    letterSpacing: -3,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  compactNumber: { fontSize: 66, lineHeight: 78 },
  km: { fontFamily: fonts.medium, fontSize: 22, lineHeight: 30 },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  stat: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 2,
  },
  statLabel: { fontSize: 11, lineHeight: 16, maxWidth: '100%' },
  statNumber: {
    fontFamily: fonts.bold,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
    maxWidth: '100%',
  },
  statUnit: { fontSize: 11, lineHeight: 15 },
  statStatus: { fontSize: 13, letterSpacing: 0, color: colors.textMuted },
  emptyUnit: { height: 15 },
  progress: { marginTop: 18, gap: 9 },
  ground: { flex: 1, minHeight: 0 },
  character: {
    width: CHARACTER_SIZE,
    height: CHARACTER_SIZE,
    marginTop: -CHARACTER_SIZE * 0.82,
  },
  cheer: { bottom: CHARACTER_SIZE * 0.98 },
  controlDock: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 14,
  },
  togetherDock: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  dockStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 12,
  },
  controls: { flexDirection: 'row', gap: 12 },
  control: { flex: 1 },
  lockBadge: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  unlock: {
    flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 8, borderRadius: 14,
  },
  sessionError: { paddingHorizontal: 20, paddingTop: 10 },
  countdownOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  countdownText: { ...typography.display, fontSize: 160, lineHeight: 176 },
}));
