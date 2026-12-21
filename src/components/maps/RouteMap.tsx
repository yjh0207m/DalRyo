import React, { useEffect, useMemo, useState } from 'react';
import {Linking, View} from 'react-native';
import { WebView } from 'react-native-webview';
import Svg, { Circle, Polyline } from 'react-native-svg';
import type { GpsPoint } from '../../types/run.types';
import { FINISH_COLOR, START_COLOR, routeMapHtml, routeSegments } from '../../utils/routeMap';
import { projectRunRoute } from '../../utils/runRecords';
import { AppText, Button } from '../ui';
import { colors, themedStyles } from '../../theme';

// compact: 완료 화면용 작은 미리보기 (움직이지 않고 설명 문구 없음)
export function RouteMap({
  route,
  compact = false,
  offline = false,
}: {
  route: readonly GpsPoint[];
  compact?: boolean;
  offline?: boolean;
}) {
  const html = useMemo(() => routeMapHtml(route, !compact), [route, compact]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    setStatus('loading');
    if (offline) return;
    const timer = setTimeout(
      () => setStatus(s => (s === 'loading' ? 'error' : s)),
      15000,
    );
    return () => clearTimeout(timer);
  }, [html, offline, revision]);
  if (!html)
    return (
      <View style={[styles.empty, compact && styles.compactEmpty]}>
        <AppText color={colors.textMuted}>저장된 GPS 위치가 없어요.</AppText>
      </View>
    );
  if (offline || status === 'error') {
    const projected = projectRunRoute([...route]);
    const points = projected.length ? projected : [{x: 150, y: 80}];
    const first = points[0], last = points.at(-1);
    return (
      <View style={styles.wrapper}>
        <View style={[styles.map, compact && styles.compactMap]}>
          <Svg width="100%" height="100%" viewBox="-8 -8 316 176"
            accessible accessibilityLabel="기기에 저장된 달리기 경로">
            {routeSegments(points.map(point => [point.x, point.y])).map((line, index) => (
              <Polyline key={index} points={line.points.map(point => point.join(',')).join(' ')}
                stroke={line.color} strokeWidth={5} strokeLinecap="round" fill="none" />
            ))}
            {first && <Circle cx={first.x} cy={first.y} r={5} fill={START_COLOR} />}
            {last && points.length > 1 && <Circle cx={last.x} cy={last.y} r={5} fill={FINISH_COLOR} />}
          </Svg>
        </View>
        <AppText variant="caption" color={colors.textMuted}>GPS 경로 미리보기</AppText>
        {!offline && <Button label="지도 다시 불러오기" size="md" variant="secondary"
          onPress={() => {setStatus('loading'); setRevision(value => value + 1);}} />}
      </View>
    );
  }
  return (
    <View style={styles.wrapper}>
      <View style={[styles.map, compact && styles.compactMap]}>
        <WebView
          scrollEnabled={!compact}
          key={revision}
          source={{ html, baseUrl: 'https://dalryo-dev.firebaseapp.com/' }}
          originWhitelist={['*']}
          applicationNameForUserAgent="DalRyo/0.1 (com.dalryo.app)"
          cacheEnabled
          mixedContentMode="never"
          javaScriptEnabled
          domStorageEnabled={false}
          setSupportMultipleWindows={false}
          onMessage={event =>
            setStatus(event.nativeEvent.data === 'ready' ? 'ready' : 'error')
          }
          onError={() => setStatus('error')}
          onHttpError={() => setStatus('error')}
          onShouldStartLoadWithRequest={request => {
            if (
              request.url === 'about:blank' ||
              request.url.startsWith('https://dalryo-dev.firebaseapp.com/')
            )
              return true;
            if (request.url === 'https://www.openstreetmap.org/copyright')
              Linking.openURL(request.url).catch(() => undefined);
            return false;
          }}
        />
      </View>
      {status === 'loading' && !compact && (
        <AppText variant="caption" color={colors.textMuted}>
          지도를 불러오고 있어요…
        </AppText>
      )}
      {!compact && (
        <AppText variant="label" color={colors.textMuted}>
          지도를 확대해 경로를 확인하세요.
        </AppText>
      )}
    </View>
  );
}
const styles = themedStyles(() => ({
  wrapper: { gap: 10 },
  map: {
    height: 300,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  empty: { padding: 24, alignItems: 'center' },
  compactMap: { height: 150, borderRadius: 14 },
  compactEmpty: {
    padding: 0,
    height: 150,
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: colors.primarySoft,
  },
}));
