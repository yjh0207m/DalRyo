import React, { useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';
import { Flag } from 'lucide-react-native';
import { CharacterView } from '../../components/character/CharacterView';
import { AppText } from '../../components/ui';
import { RunnerAvatar } from './RunnerAvatar';
import type { RoomMember } from '../../services/room.service';
import { socialRequest, type RunnerProfile } from '../../services/social.service';
import { colors, fonts, spacing, themedStyles } from '../../theme';
import {
  CHARACTER_STAGE_ORDER,
  CHARACTER_TYPES,
  type CharacterDocument,
} from '../../types/character.types';

const LABEL_WIDTH = 68;
const LANE_HEIGHT = 52;
const RUNNER_WIDTH = 48;
const AXIS_INSET = RUNNER_WIDTH / 2;
const MAX_VISIBLE_PEERS = 3;
const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100];

type Props = {
  members: RoomMember[];
  uid: string;
  ownProfile: Pick<RoomMember, 'profile_image'>;
  character: CharacterDocument;
  goalKm: number;
  own: Pick<RoomMember, 'current_km' | 'pace_sec' | 'state'>;
  syncError: boolean;
  embedded?: boolean;
};

function distanceTicks(goalKm: number) {
  const step = TICK_STEPS.find(value => value >= goalKm / 5) ?? goalKm;
  const ticks = [0];
  // Leave enough room for the distance label at the finish on narrow screens.
  for (let value = step; value <= goalKm - step * 0.65; value += step) {
    ticks.push(Number(value.toFixed(2)));
  }
  return [...ticks, goalKm];
}

export function TogetherTrack({
  members,
  uid,
  ownProfile,
  character,
  goalKm,
  own,
  syncError,
  embedded = false,
}: Props) {
  const peers = members.filter(member => member.uid !== uid && member.state !== 'left');
  const ticks = distanceTicks(goalKm);
  const [now, setNow] = useState(Date.now);
  const [firstVisiblePeer, setFirstVisiblePeer] = useState(0);
  const hasPeers = peers.length > 0;
  useEffect(() => {
    if (!hasPeers) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [hasPeers]);

  return (
    <View style={[styles.track, !embedded && styles.activeTrack]} testID="together-track">
      <View style={styles.heading}>
        <AppText variant="subheading">같이 달리기 트랙</AppText>
        <View style={styles.goal}>
          <AppText variant="label" color={colors.textMuted}>{peers.length + 1}명</AppText>
          <Flag size={14} color={colors.primaryInk} />
          <AppText variant="label" color={colors.primaryInk}>목표 {goalKm} km</AppText>
        </View>
      </View>
      {syncError && (
        <AppText variant="caption" color={colors.danger}>진행 상황을 갱신하지 못했어요.</AppText>
      )}
      <TrackLane
        name="나"
        photo={ownProfile.profile_image}
        mine
        progress={own}
        goalKm={goalKm}
        ticks={ticks}
        pet={character}
        showPet
      />
      {hasPeers && (
        <ScrollView
          testID="together-peer-lanes"
          style={[styles.peerScroll, { height: Math.min(peers.length, MAX_VISIBLE_PEERS) * LANE_HEIGHT }]}
          nestedScrollEnabled
          scrollEventThrottle={64}
          onScroll={event => setFirstVisiblePeer(Math.floor(event.nativeEvent.contentOffset.y / LANE_HEIGHT))}
        >
          {peers.map((member, index) => (
            <PeerLane
              key={member.uid}
              member={member}
              goalKm={goalKm}
              ticks={ticks}
              stale={member.state !== 'finished' && (!member.updatedAtMs || now - member.updatedAtMs >= 25000)}
              showPet={index >= firstVisiblePeer - 1 && index <= firstVisiblePeer + MAX_VISIBLE_PEERS}
            />
          ))}
        </ScrollView>
      )}
      <View style={styles.axis} accessibilityLabel={`공통 거리 눈금, 출발부터 ${goalKm}킬로미터까지`}>
        <View style={styles.scale}>
          {ticks.map(km => (
            <View key={km} style={[styles.tick, { left: `${km / goalKm * 100}%` }]}>
              <AppText variant="label" style={styles.axisLabel} color={km === goalKm ? colors.primaryInk : colors.textMuted}>
                {km === goalKm ? `${km} km` : km}
              </AppText>
            </View>
          ))}
        </View>
      </View>
      {peers.length > MAX_VISIBLE_PEERS && (
        <AppText variant="caption" color={colors.textMuted}>레인을 위아래로 밀어서 친구를 더 볼 수 있어요</AppText>
      )}
    </View>
  );
}

function PeerLane({
  member, goalKm, ticks, stale, showPet,
}: {
  member: RoomMember; goalKm: number; ticks: number[]; stale: boolean; showPet: boolean;
}) {
  const [runner, setRunner] = useState<RunnerProfile>();
  const {uid} = member;
  useEffect(() => {
    if (!showPet || runner) return;
    let live = true;
    socialRequest<RunnerProfile>('profile', { uid })
      .then(profile => { if (live) setRunner(profile); })
      .catch(() => {});
    return () => { live = false; };
  }, [runner, showPet, uid]);

  return (
    <TrackLane
      name={runner?.profile?.display_name ?? member.display_name}
      photo={runner?.profile ? runner.profile.profile_image : member.profile_image}
      progress={member}
      stale={stale}
      goalKm={goalKm}
      ticks={ticks}
      pet={runner?.pet}
      showPet={showPet}
    />
  );
}

function TrackLane({
  name, photo, mine = false, stale = false, progress, goalKm, ticks, pet, showPet,
}: {
  name: string;
  photo?: string | null;
  mine?: boolean;
  stale?: boolean;
  progress: Props['own'];
  goalKm: number;
  ticks: number[];
  pet?: Pick<CharacterDocument, 'character_type' | 'stage' | 'pet_name' | 'equipped'> | RunnerProfile['pet'];
  showPet: boolean;
}) {
  const [width, setWidth] = useState(0);
  const position = useRef(new Animated.Value(0)).current;
  const ratio = Math.min(1, Math.max(0, progress.current_km / goalKm));
  const running = progress.state === 'active' && !stale;
  const finished = progress.state === 'finished';
  const reachedGoal = finished && ratio >= 1;
  const distance = `${progress.current_km.toFixed(2)} km`;
  const status = reachedGoal ? '완주' : finished ? '기록 종료' : stale ? '업데이트 대기' : running ? '달리는 중' : '일시정지';
  useEffect(() => {
    const offset = Math.max(0, width - AXIS_INSET * 2) * ratio;
    if (!showPet) {
      position.setValue(offset);
      return;
    }
    const animation = Animated.timing(position, { toValue: offset, duration: 450, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [position, ratio, showPet, width]);
  const hasPet = pet && CHARACTER_TYPES.includes(pet.character_type) && CHARACTER_STAGE_ORDER.includes(pet.stage);
  return (
    <View style={styles.lane} accessible accessibilityLabel={`${name}, ${status}, ${distance}`}>
      <View style={styles.info}>
        <View style={styles.runnerName}>
          <RunnerAvatar uri={photo} size={19} />
          <AppText variant="label" style={styles.name} numberOfLines={1}>{name}</AppText>
        </View>
        <AppText
          variant="label"
          style={styles.distance}
          numberOfLines={1}
          adjustsFontSizeToFit
          color={reachedGoal ? colors.success : stale ? colors.accentInk : colors.textMuted}
        >
          {running ? distance : status}
        </AppText>
      </View>
      <View style={[styles.rail, mine ? styles.ownRail : styles.peerRail]} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
        <View style={styles.scale} pointerEvents="none">
          {ticks.slice(0, -1).map(km => (
            <View key={km} style={[styles.mark, { left: `${km / goalKm * 100}%` }]} />
          ))}
          <View style={styles.finishLine}>
            {Array.from({ length: 16 }, (_, i) => (
              <View key={i} style={[styles.checker, (Math.floor(i / 2) + i) % 2 === 0 && styles.darkChecker]} />
            ))}
          </View>
        </View>
        {showPet && (
          <Animated.View style={[styles.runner, { transform: [{ translateX: position }] }]}>
            {hasPet ? (
              <CharacterView
                type={pet.character_type}
                stage={pet.stage}
                equipped={'equipped' in pet ? pet.equipped : undefined}
                size={RUNNER_WIDTH}
                motion={running ? 'run' : 'idle'}
              />
            ) : (
              <RunnerAvatar uri={photo} size={28} />
            )}
          </Animated.View>
        )}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  track: { minHeight: 0 },
  activeTrack: {
    flex: 1,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  goal: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  peerScroll: { flexGrow: 0, flexShrink: 1 },
  lane: { flexDirection: 'row', height: LANE_HEIGHT, gap: spacing.xs },
  info: { width: LABEL_WIDTH, justifyContent: 'center', gap: 2 },
  runnerName: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  name: { flexShrink: 1, fontFamily: fonts.bold },
  distance: { fontFamily: fonts.semibold, fontVariant: ['tabular-nums'] },
  rail: { flex: 1, overflow: 'hidden' },
  ownRail: { backgroundColor: colors.primarySoft, borderTopLeftRadius: 10, borderTopRightRadius: 10 },
  peerRail: { backgroundColor: colors.surfaceMuted, borderTopWidth: 1, borderTopColor: colors.surface },
  scale: { position: 'absolute', top: 0, bottom: 0, left: AXIS_INSET, right: AXIS_INSET },
  mark: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: colors.border },
  finishLine: { position: 'absolute', right: -3, top: 0, bottom: 0, width: 6, flexDirection: 'row', flexWrap: 'wrap' },
  checker: { width: 3, height: '12.5%', backgroundColor: colors.surface },
  darkChecker: { backgroundColor: colors.primaryInk },
  runner: { width: RUNNER_WIDTH, height: LANE_HEIGHT, justifyContent: 'center', alignItems: 'center' },
  axis: { marginStart: LABEL_WIDTH + spacing.xs, height: 26 },
  tick: { position: 'absolute', top: 3, width: 48, marginStart: -24, alignItems: 'center' },
  axisLabel: { fontSize: 10, fontVariant: ['tabular-nums'] },
}));
