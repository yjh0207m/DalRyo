import React from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../../components/ui';
import { colors, fonts, spacing, themedStyles } from '../../theme';
import { formatClock, formatDuration } from '../../utils/pace';

type Metric = { label: string; value: string; unit?: string };

export function formatTogetherDuration(seconds: number) {
  return seconds >= 3600 ? formatClock(seconds).replace(/^0/, '') : formatDuration(seconds);
}

export function TogetherRunMetrics({
  distanceKm,
  highlight,
  metrics,
}: {
  distanceKm: number;
  highlight: Metric;
  metrics: Metric[];
}) {
  return (
    <View style={styles.summary} testID="together-run-metrics">
      <View style={styles.hero}>
        <View style={styles.distance}>
          <AppText variant="label" color={colors.textMuted}>달린 거리</AppText>
          <MetricValue
            metric={{ label: '달린 거리', value: distanceKm.toFixed(2), unit: 'km' }}
            size="distance"
          />
        </View>
        <View style={styles.highlight}>
          <AppText variant="label" color={colors.textMuted}>{highlight.label}</AppText>
          <MetricValue metric={highlight} size="highlight" />
        </View>
      </View>
      <View style={styles.metrics}>
        {metrics.map(metric => (
          <View key={metric.label} style={styles.metric}>
            <AppText variant="label" color={colors.textMuted} numberOfLines={1} adjustsFontSizeToFit>
              {metric.label}
            </AppText>
            <MetricValue metric={metric} size="detail" />
          </View>
        ))}
      </View>
    </View>
  );
}

function MetricValue({ metric, size }: { metric: Metric; size: 'distance' | 'highlight' | 'detail' }) {
  const numberColor = size === 'highlight' ? colors.primaryInk : colors.text;
  return (
    <AppText
      color={numberColor}
      style={[styles.number, styles[size === 'distance' ? 'distanceNumber' : size === 'highlight' ? 'highlightNumber' : 'detailNumber']]}
      numberOfLines={1}
      adjustsFontSizeToFit
    >
      {metric.value}
      {!!metric.unit && (
        <AppText style={styles.unit} color={size === 'detail' ? colors.textMuted : colors.primaryInk}>
          {' '}{metric.unit}
        </AppText>
      )}
    </AppText>
  );
}

const styles = themedStyles(() => ({
  summary: { gap: spacing.md, paddingBottom: spacing.lg },
  hero: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  distance: { flex: 1.4, minWidth: 0 },
  highlight: {
    flex: 1,
    minWidth: 0,
    alignSelf: 'stretch',
    paddingStart: spacing.md,
    borderStartWidth: StyleSheet.hairlineWidth,
    borderStartColor: colors.border,
  },
  metrics: { flexDirection: 'row', gap: spacing.sm },
  metric: { flex: 1, minWidth: 0, gap: 2 },
  number: { fontVariant: ['tabular-nums'] },
  distanceNumber: { fontFamily: fonts.extrabold, fontSize: 54, lineHeight: 60, letterSpacing: -2.7 },
  highlightNumber: { fontFamily: fonts.extrabold, fontSize: 31, lineHeight: 47, letterSpacing: -0.8 },
  detailNumber: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 23, letterSpacing: -0.25 },
  unit: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 0 },
}));
