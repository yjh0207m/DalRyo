import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, NativeModules, PermissionsAndroid, Platform} from 'react-native';
import {requestLocationPermission, useGPS, type GpsStatus} from './useGPS';
import {commandRun, nativeRunTracker, readActiveRun, startNativeRun, writeFallbackSession} from '../services/runJournal.service';
import {RunAccumulator, sessionResult} from '../utils/runSession';
import type {RunContext, RunSessionSnapshot} from '../types/runSession';
import {estimateCalories} from '../utils/distance';
import {calculateCurrentPace} from '../utils/pace';
export type {RunResult} from '../types/runSession';
export type RunPhase = 'ready' | 'running' | 'paused' | 'finished';

type IosCadence = {
  start(earliestSampleMs: number): void;
  stop(): void;
  current(): Promise<number | null>;
  summary?(): Promise<{total: number; samples: number}>;
};
type IosRunActivity = {
  update(
    sessionKey: string, updatedAtMs: number, distanceKm: number,
    cadenceSpm: number, paceSec: number, paused: boolean,
  ): void;
  end(sessionKey: string): void;
};

function iosRunActivity(): IosRunActivity | undefined {
  return Platform.OS === 'ios' ? NativeModules.RunLiveActivity : undefined;
}

let askedForMotionPermission = false;

export function useRunSession({context, restore}: {context: RunContext; restore?: RunSessionSnapshot}) {
  const [snapshot, setSnapshot] = useState<RunSessionSnapshot | null>(restore ?? null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [iosCadence, setIosCadence] = useState<number | null>(null);
  const liveCadence = useRef<number | null>(null);
  const current = useRef<RunSessionSnapshot | null>(restore ?? null);
  const accumulator = useRef<RunAccumulator | null>(null);
  const cadenceSummary = useRef({total: 0, samples: 0});
  const contextRef = useRef(context); contextRef.current = context;
  const lock = useRef(false), alive = useRef(true), begun = useRef(false);
  const commit = useCallback((next: RunSessionSnapshot) => {
    current.current = next;
    if (!alive.current) return;
    setSnapshot(next);
    const activity = iosRunActivity();
    if (next.phase === 'finished') activity?.end(next.context.sessionKey);
    else activity?.update(
      next.context.sessionKey, next.updatedAtMs, next.distanceKm,
      liveCadence.current ?? 0, calculateCurrentPace(next.speedKmh), next.phase === 'paused',
    );
  }, []);
  const {status: fallbackStatus, start: startGPS, stop: stopGPS} = useGPS(fix => {
    if (!accumulator.current) return;
    accumulator.current.fix(fix);
    const next = accumulator.current.snapshot(); commit(next);
    writeFallbackSession(next, next.context.uid).catch(() => {if (alive.current) setError('기기에 기록을 보관하지 못했어요. 저장 공간을 확인해 주세요.');});
  });
  const collectIosCadence = useCallback(async () => {
    const pedometer = Platform.OS === 'ios' ? NativeModules.RunCadence as IosCadence | undefined : undefined;
    const previous = cadenceSummary.current;
    try {
      const summary = await pedometer?.summary?.();
      if (!summary || cadenceSummary.current !== previous || summary.samples <= previous.samples ||
          !Number.isFinite(summary.total) || summary.total <= previous.total) return;
      accumulator.current?.recordCadence(summary.total - previous.total, summary.samples - previous.samples);
      previous.total = summary.total;
      previous.samples = summary.samples;
    } catch { /* Cadence readings are optional. */ }
  }, []);
  const begin = useCallback(async (countdownMs = 0) => {
    if (begun.current || lock.current) return;
    const isBackgrounded = () => AppState.currentState === 'background' || AppState.currentState === 'inactive';
    if (!restore && isBackgrounded()) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const granted = await requestLocationPermission();
      if (!granted) throw new Error('정확한 위치 권한을 허용한 뒤 다시 시작해 주세요.');
      if (!alive.current || (!restore && isBackgrounded())) return;
      if (Platform.OS === 'android') {
        if (!restore && Number(Platform.Version) >= 33) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (!restore && !isBackgrounded() && Number(Platform.Version) >= 29 && !askedForMotionPermission) {
          askedForMotionPermission = true;
          try {
            if (await nativeRunTracker?.supportsCadence?.() && !isBackgrounded() && alive.current) {
              await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION);
            }
          } catch { /* Motion permission does not gate GPS recording. */ }
        }
        if (!alive.current || (!restore && isBackgrounded())) return;
        const next = restore ? await readActiveRun(contextRef.current.uid) : await startNativeRun(contextRef.current, countdownMs);
        if (!next) throw new Error('복구할 달리기를 찾지 못했어요.');
        if (!alive.current) {if (next.phase === 'running') await commandRun(next, 'pause'); return;}
        commit(next);
      } else {
        if (!restore && isBackgrounded()) return;
        const now = Date.now();
        const saved = restore ?? {version: 1, context: contextRef.current, phase: 'running', startedAtMs: now + countdownMs, updatedAtMs: now,
          elapsedMs: 0, distanceKm: 0, speedKmh: 0, route: [], gpsStatus: 'tracking'} satisfies RunSessionSnapshot;
        accumulator.current = new RunAccumulator(saved, !!restore, saved.startedAtMs);
        const next = accumulator.current.snapshot(now);
        const stored = writeFallbackSession(next, next.context.uid);
        await Promise.all([stored, next.phase === 'running' ? startGPS(true) : undefined]);
        commit(accumulator.current.snapshot());
      }
      begun.current = true;
    } catch (failure) {
      if (accumulator.current) {
        stopGPS();
        accumulator.current = null;
      }
      if (alive.current) setError(failure instanceof Error ? failure.message : '달리기를 시작하지 못했어요.');
    }
    finally {lock.current = false; if (alive.current) setBusy(false);}
  }, [commit, restore, startGPS, stopGPS]);

  const change = useCallback(async (action: 'pause' | 'resume' | 'finish' | 'clear') => {
    if (lock.current || !current.current) return null;
    lock.current = true; setBusy(true); setError('');
    try {
      let next: RunSessionSnapshot | null;
      if (nativeRunTracker) next = await commandRun(current.current, action);
      else {
        if (action === 'resume') {if (!await startGPS()) throw new Error('위치 권한을 확인해 주세요.');}
        else {
          stopGPS();
          if (action === 'pause' || action === 'finish') await collectIosCadence();
        }
        next = action === 'clear' ? null : accumulator.current!.change(action === 'finish' ? 'finished' : action === 'resume' ? 'running' : 'paused');
        await writeFallbackSession(next, contextRef.current.uid);
      }
      if (next) commit(next);
      else {
        iosRunActivity()?.end(contextRef.current.sessionKey);
        current.current = null;
      }
      return next;
    } catch (failure) {if (alive.current) setError(failure instanceof Error ? failure.message : '기록을 변경하지 못했어요.'); return null;}
    finally {lock.current = false; if (alive.current) setBusy(false);}
  }, [collectIosCadence, commit, startGPS, stopGPS]);

  useEffect(() => {
    alive.current = true;
    const refresh = async () => {
      if (!current.current || current.current.phase === 'finished' || lock.current) return;
      try {
        const next = nativeRunTracker ? await readActiveRun(contextRef.current.uid) : accumulator.current?.snapshot();
        if (next && alive.current && !lock.current) {commit(next); if (!nativeRunTracker) await writeFallbackSession(next, next.context.uid);}
      } catch {if (alive.current) setError('기기 기록을 확인하지 못했어요.');}
    };
    const timer = setInterval(refresh, 1000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' || (state === 'background' && !nativeRunTracker)) refresh();
    });
    return () => {
      alive.current = false;
      clearInterval(timer);
      listener.remove();
      if (current.current) iosRunActivity()?.end(current.current.context.sessionKey);
    };
  }, [commit]);
  const countdownEndsAt = !restore && snapshot?.phase === 'running' ? snapshot.startedAtMs : null;
  const phase: RunPhase = countdownEndsAt && countdownEndsAt > Date.now()
    ? 'ready'
    : snapshot?.phase ?? 'ready';
  const cadenceStartsAt = snapshot?.phase === 'running' ? snapshot.startedAtMs : null;
  useEffect(() => {
    const pedometer = Platform.OS === 'ios' ? NativeModules.RunCadence as IosCadence | undefined : undefined;
    if (!pedometer || cadenceStartsAt === null) {
      setIosCadence(null);
      return;
    }
    let active = true;
    let started = false;
    const start = () => {
      if (started || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      started = true;
      cadenceSummary.current = {total: 0, samples: 0};
      pedometer.start(cadenceStartsAt);
    };
    start();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') start();
    });
    const timer = setInterval(async () => {
      if (!started) return;
      await collectIosCadence();
      try {
        const value = await pedometer.current();
        if (active) {
          liveCadence.current = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
          setIosCadence(liveCadence.current);
        }
      } catch {
        if (active) {
          liveCadence.current = null;
          setIosCadence(null);
        }
      }
    }, 1000);
    return () => {
      active = false;
      liveCadence.current = null;
      clearInterval(timer);
      listener.remove();
      if (started) pedometer.stop();
    };
  }, [collectIosCadence, cadenceStartsAt]);
  return {
    phase, countdownEndsAt,
    elapsedSec: Math.floor((snapshot?.elapsedMs ?? 0) / 1000), distanceKm: snapshot?.distanceKm ?? 0, speedKmh: snapshot?.speedKmh ?? 0,
    cadenceSpm: phase === 'running' ? snapshot?.cadenceSpm ?? iosCadence : null,
    calories: estimateCalories(snapshot?.distanceKm ?? 0, context.weightKg),
    gpsStatus: (nativeRunTracker ? snapshot?.gpsStatus ?? fallbackStatus : fallbackStatus) as GpsStatus, error, busy, begin,
    pause: () => change('pause'), resume: () => change('resume'),
    cancel: async () => {if (!current.current) return true; return (await change('clear')) === null && current.current === null;},
    finish: async () => {
      if (current.current?.phase === 'finished') {
        stopGPS();
        await collectIosCadence();
        return sessionResult(accumulator.current?.snapshot() ?? current.current);
      }
      const final = await change('finish');
      return final ? sessionResult(final) : null;
    },
  };
}
