import React from 'react';
import { AppState, NativeModules, Platform } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import Geolocation from '@react-native-community/geolocation';
import { useRunSession } from '../src/hooks/useRunSession';
import { writeFallbackSession } from '../src/services/runJournal.service';
import type { RunContext } from '../src/types/runSession';

jest.mock('@react-native-community/geolocation', () => ({
  setRNConfiguration: jest.fn(),
  watchPosition: jest.fn(() => 1),
  clearWatch: jest.fn(),
}));
jest.mock('../src/services/locationPermission.service', () => ({
  requestIosLocationPermission: jest.fn(async () => true),
}));
jest.mock('../src/services/runJournal.service', () => ({
  nativeRunTracker: undefined,
  writeFallbackSession: jest.fn(async () => {}),
}));

const context: RunContext = {
  uid: 'runner',
  sessionKey: 'gps-test',
  goal: { goalType: 'free', goalValue: null },
  before: { stageBefore: 'baby', totalKmBefore: 0, wasFrozen: false },
  weightKg: 60,
};

beforeEach(() => jest.clearAllMocks());

test('iOS uses the live GPS status after a session starts and recovers on an accurate fix', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  let session!: ReturnType<typeof useRunSession>;
  function Probe() {
    session = useRunSession({ context });
    return null;
  }
  let tree: Renderer.ReactTestRenderer | undefined;
  try {
    await act(() => {
      tree = Renderer.create(<Probe />);
    });
    await act(() => session.begin());
    expect(session.phase).toBe('running');
    expect(session.gpsStatus).toBe('requesting');
    const [fix, fail] = jest.mocked(Geolocation.watchPosition).mock.calls[0];
    await act(() =>
      fail?.({
        code: 2,
        message: 'No fix',
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      }),
    );
    expect(session.gpsStatus).toBe('error');
    const received = {
      coords: {
        latitude: 37,
        longitude: 127,
        accuracy: 30,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: 3,
      },
      timestamp: Date.now(),
    };
    await act(() => fix(received));
    expect(session.gpsStatus).toBe('error');
    await act(() =>
      fix({ ...received, coords: { ...received.coords, accuracy: 5 } }),
    );
    expect(session.gpsStatus).toBe('tracking');
  } finally {
    await act(() => tree?.unmount());
    platform.restore();
  }
});

test('iOS watches before the countdown and saves fixes measured after it while in the background', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const originalActivity = NativeModules.RunLiveActivity;
  const activity = { update: jest.fn(), end: jest.fn() };
  NativeModules.RunLiveActivity = activity;
  const originalAppState = AppState.currentState;
  AppState.currentState = 'active';
  const startedAt = new Date('2026-12-17T10:00:00Z').getTime();
  jest.useFakeTimers({ now: startedAt - 3000 });
  let session!: ReturnType<typeof useRunSession>;
  function Probe() {
    session = useRunSession({ context });
    return null;
  }

  let tree: Renderer.ReactTestRenderer | undefined;
  try {
    await act(() => {
      tree = Renderer.create(<Probe />);
    });
    await act(() => session.begin(3000));
    expect(session.phase).toBe('ready');
    expect(session.countdownEndsAt).toBe(startedAt);
    expect(Geolocation.watchPosition).toHaveBeenCalledTimes(1);
    expect(activity.update).toHaveBeenCalledWith(
      context.sessionKey, startedAt - 3000, 0, 0, 0, false,
    );

    AppState.currentState = 'background';
    const [receiveFix] = jest.mocked(Geolocation.watchPosition).mock.calls[0];
    const position = (timestamp: number, latitude: number) => ({
      timestamp,
      coords: {
        latitude, longitude: 127, accuracy: 5, altitude: null,
        altitudeAccuracy: null, heading: null, speed: 3,
      },
    });
    jest.setSystemTime(startedAt + 8000);
    await act(() => {
      receiveFix(position(startedAt - 500, 37));
      receiveFix(position(startedAt + 1000, 37.0001));
      receiveFix(position(startedAt + 5000, 37.0002));
    });
    expect(writeFallbackSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ elapsedMs: 8000, distanceKm: expect.closeTo(0.011, 3) }),
      context.uid,
    );
    expect(activity.update).toHaveBeenLastCalledWith(
      context.sessionKey, startedAt + 8000, expect.closeTo(0.011, 3), 0, 833, false,
    );

    AppState.currentState = 'active';
    await act(async () => {
      const result = await session.finish();
      expect(result).toMatchObject({ durationSec: 8, distanceKm: 0.011 });
      expect(result?.route.map(point => point.timestamp)).toEqual([
        startedAt + 1000, startedAt + 5000,
      ]);
    });
    expect(Geolocation.clearWatch).toHaveBeenCalledWith(1);
    expect(activity.end).toHaveBeenCalledWith(context.sessionKey);
  } finally {
    await act(() => tree?.unmount());
    jest.useRealTimers();
    AppState.currentState = originalAppState;
    NativeModules.RunLiveActivity = originalActivity;
    platform.restore();
  }
});

test('iOS displays motion cadence during a run and drops it on pause', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const original = NativeModules.RunCadence;
  const pedometer = { start: jest.fn(), stop: jest.fn(), current: jest.fn(async () => 172) };
  NativeModules.RunCadence = pedometer;
  jest.useFakeTimers();
  let session!: ReturnType<typeof useRunSession>;
  let tree: Renderer.ReactTestRenderer | undefined;
  function Probe() {
    session = useRunSession({ context });
    return null;
  }
  try {
    await act(() => { tree = Renderer.create(<Probe />); });
    await act(() => session.begin());
    expect(pedometer.start).toHaveBeenCalledTimes(1);
    expect(session.cadenceSpm).toBeNull();
    await act(() => jest.advanceTimersByTimeAsync(1000));
    expect(session.cadenceSpm).toBe(172);
    await act(async () => { await session.pause(); });
    expect(pedometer.stop).toHaveBeenCalledTimes(1);
    expect(session.cadenceSpm).toBeNull();
  } finally {
    await act(() => tree?.unmount());
    jest.useRealTimers();
    NativeModules.RunCadence = original;
    platform.restore();
  }
});
