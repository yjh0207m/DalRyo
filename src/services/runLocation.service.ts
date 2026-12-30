import type { RunDocument } from '../types/run.types';
import { regionFromAddressDetail } from '../utils/regions';

const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
const TIMEOUT_MS = 8000;

export function districtLabel(address: unknown): string | null {
  if (address && typeof address === 'object') {
    const fields = address as Record<string, unknown>;
    if (fields.country_code === 'jp') {
      const name = (keys: string[]) => keys
        .map(key => fields[key])
        .find((value): value is string => typeof value === 'string' && !!value.trim())
        ?.trim().replace(/\s+/g, ' ');
      const prefecture = name(['state', 'province', 'region']);
      const city = name(['city', 'municipality', 'town', 'village']);
      return [...new Set(['일본', prefecture, city].filter(Boolean))].join(' ');
    }
  }
  return regionFromAddressDetail(address);
}

// 달리기 출발 지점의 공유용 지역명을 알아낸다.
export async function fetchRunDistrict(
  run: RunDocument,
): Promise<string | null> {
  const start = run.route?.find(
    point => Number.isFinite(point.lat) && Number.isFinite(point.lng),
  );
  if (!start) return null;
  // 정확한 출발 지점이 밖으로 나가지 않도록 약 1km 단위로 뭉갠 좌표만 보낸다
  const lat = start.lat.toFixed(2);
  const lng = start.lng.toFixed(2);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // zoom=12는 구·군 단위까지 돌려준다
    const response = await fetch(
      `${ENDPOINT}?format=jsonv2&lat=${lat}&lon=${lng}&zoom=12&addressdetails=1&accept-language=ko`,
      {
        headers: {
          'User-Agent': 'DalRyo/1.0 (+https://github.com/yjh0207m/DalRyo)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      },
    );
    if (!response.ok) return null;
    const data = await response.json();
    return districtLabel(data?.address);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
