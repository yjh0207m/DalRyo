import React from 'react';
import { Text } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { RunningScreen } from '../src/screens/run/RunningScreen';
import type { RunContext, RunSessionSnapshot } from '../src/types/runSession';
const mockSession = {
  phase: 'running',
  elapsedSec: 600,
  distanceKm: 2,
  speedKmh: 10,
  calories: 120,
  gpsStatus: 'tracking',
  error: '',
  busy: false,
  countdownEndsAt: null as number | null,
  cadenceSpm: null as number | null,
  begin: jest.fn(),
  pause: jest.fn(),
  resume: jest.fn(),
  cancel: jest.fn(),
  finish: jest.fn(),
};
jest.mock('../src/hooks/useRunSession', () => ({
  useRunSession: () => mockSession,
}));
jest.mock('../src/components/character/CharacterView', () => ({
  CharacterView: () => null,
}));
jest.mock('../src/components/character/SpeechBubble', () => ({
  SpeechBubble: () => null,
}));
jest.mock('../src/components/scene/RunningWorld', () => ({
  RunningWorld: () => null,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock(
  'lucide-react-native',
  () => new Proxy({}, { get: () => () => null }),
);
const context = {
  uid: 'test',
  sessionKey: 'test-run',
  goal: { goalType: 'free', goalValue: null },
  before: { stageBefore: 'baby', totalKmBefore: 0, wasFrozen: false },
  weightKg: 60,
} as RunContext;
const restore = { context, phase: 'running' } as RunSessionSnapshot;
let tree: Renderer.ReactTestRenderer;
function screen(
  overrides: Partial<React.ComponentProps<typeof RunningScreen>> = {},
) {
  return (
    <RunningScreen
      context={context}
      restore={restore}
      goalType="free"
      goalValue={null}
      characterType="rabbit"
      characterStage="baby"
      weightKg={60}
      onFinish={jest.fn()}
      onCancel={jest.fn()}
      {...overrides}
    />
  );
}
async function render() {
  await act(async () => {
    tree = Renderer.create(screen());
  });
}
function value(label: string) {
  return tree.root.findByProps({ label }).props.value;
}
beforeEach(() => {
  mockSession.begin.mockClear();
  Object.assign(mockSession, {
    phase: 'running',
    speedKmh: 10,
    gpsStatus: 'tracking',
    countdownEndsAt: null,
    cadenceSpm: null,
  });
});

test('a new run arms tracking before showing the three-second countdown', async () => {
  jest.useFakeTimers();
  try {
    const preparing = screen({ restore: undefined });
    await act(() => {
      tree = Renderer.create(preparing);
    });
    expect(mockSession.begin).toHaveBeenCalledTimes(1);
    expect(mockSession.begin).toHaveBeenCalledWith(3000);

    const hasCountdown = () =>
      tree.root.findAllByType(Text).some(node => node.props.children === 3);
    expect(hasCountdown()).toBe(false);
    mockSession.countdownEndsAt = Date.now() + 3000;
    await act(() => tree.update(screen({ restore: undefined })));
    expect(hasCountdown()).toBe(true);

    await act(() => {
      jest.setSystemTime(Date.now() + 5000);
      jest.advanceTimersByTime(1000);
    });
    expect(hasCountdown()).toBe(false);
    expect(mockSession.begin).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
afterEach(async () => {
  await act(() => tree?.unmount());
});

test('the row presents time, current pace, average pace, cadence and calories in order', async () => {
  mockSession.cadenceSpm = 167.6;
  await render();
  const labels = ['시간', '현재 페이스', '평균 페이스', '케이던스', '칼로리'];
  expect(
    tree.root
      .findAll(node => labels.includes(node.props.label))
      .map(node => node.props.label),
  ).toEqual(labels);
  expect(value('시간')).toBe('10:00');
  expect(value('현재 페이스')).toBe('6\'00"');
  expect(value('평균 페이스')).toBe('5\'00"');
  expect(value('케이던스')).toBe('168');
  mockSession.speedKmh = 15;
  await act(() => tree.update(screen()));
  expect(value('현재 페이스')).toBe('4\'00"');
  expect(value('평균 페이스')).toBe('5\'00"');
});

test('touch lock removes manual run controls until the runner holds unlock', async () => {
  await render();
  const buttons = (label: string) =>
    tree.root.findAll(node => node.props.accessibilityLabel === label);
  const lock = buttons('터치 잠금').find(node => node.props.onPress);
  await act(() => lock?.props.onPress());

  expect(buttons('달리기 그만두기')).toHaveLength(0);
  expect(tree.root.findAll(node => node.props.onPress === mockSession.pause)).toHaveLength(0);
  expect(value('시간')).toBe('10:00');
  expect(value('케이던스')).toBe('—');

  const unlock = buttons('터치 잠금 해제').find(node => node.props.onLongPress);
  expect(unlock?.props.delayLongPress).toBe(800);
  await act(() => unlock?.props.onLongPress());
  expect(buttons('달리기 그만두기').length).toBeGreaterThan(0);
  expect(tree.root.findAll(node => node.props.onPress === mockSession.pause).length).toBeGreaterThan(0);
});

test('group running highlights live pace and saves calories for the finish screen', async () => {
  mockSession.cadenceSpm = 172;
  await act(async () => {
    tree = Renderer.create(screen({renderTrack: () => null}));
  });
  const summary = tree.root.findAllByProps({testID: 'together-run-metrics'}).at(-1)!;
  const labels = summary.findAllByType(Text).map(node => node.props.children);
  expect(labels.filter(label => typeof label === 'string')).toEqual(expect.arrayContaining([
    '달린 거리', '현재 페이스', '시간', '평균 페이스', '케이던스',
  ]));
  expect(labels).not.toContain('칼로리');
});
test.each([
  [6, '10\'00"'],
  [12, '5\'00"'],
  [7, '8\'34"'],
])(
  'current %s km/h uses instantaneous speed with rounded seconds',
  async (speed, expected) => {
    mockSession.speedKmh = speed as number;
    await render();
    expect(value('현재 페이스')).toBe(expected);
  },
);
test.each([0, -1, NaN, Infinity])(
  'unavailable speed %s shows measurement status while average remains available',
  async speed => {
    mockSession.speedKmh = speed;
    await render();
    expect(value('현재 페이스')).toBe('측정 중');
    expect(value('평균 페이스')).toBe('5\'00"');
  },
);
test.each([
  { phase: 'paused', gpsStatus: 'tracking', expected: '—' },
  { phase: 'ready', gpsStatus: 'tracking', expected: '—' },
  { phase: 'running', gpsStatus: 'error', expected: '위치 확인 중' },
  { phase: 'running', gpsStatus: 'denied', expected: '위치 꺼짐' },
])('current pace is unavailable for $phase/$gpsStatus', async state => {
  const { expected, ...sessionState } = state;
  Object.assign(mockSession, sessionState);
  await render();
  expect(value('현재 페이스')).toBe(expected);
  expect(value('평균 페이스')).toBe('5\'00"');
});

test('group goal finishes exactly once even if the native tracker already stopped', async () => {
  const onFinish = jest.fn();
  const result = { distanceKm: 2 };
  mockSession.finish.mockClear().mockResolvedValueOnce(result);
  const props = {
    finishAtGoal: true,
    goalType: 'distance' as const,
    goalValue: 2,
    onFinish,
  };
  mockSession.phase = 'finished';
  await act(async () => {
    tree = Renderer.create(screen(props));
  });
  await act(async () => tree.update(screen(props)));
  expect(mockSession.finish).toHaveBeenCalledTimes(1);
  expect(onFinish).toHaveBeenCalledWith(result);
});
