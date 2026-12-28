export async function apiFetch(url, options = {}) {
  const { timeoutMs, ...fetchOptions } = options;
  const token = localStorage.getItem('ner_token');
  const headers = {
    'Content-Type': 'application/json',
    ...(fetchOptions.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let controller;
  let timerId;
  if (timeoutMs && !fetchOptions.signal) {
    controller = new AbortController();
    timerId = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
  }

  try {
    const res = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: fetchOptions.signal || controller?.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || `Request failed (${res.status})`);
    }
    return data;
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

export function formatDuration(mins) {
  const val = Number(mins || 0);
  if (!Number.isFinite(val) || val <= 0) return '0m';
  if (val < 60) return `${Math.round(val)}m`;
  const totalMins = Math.round(val);
  const days = Math.floor(totalMins / 1440);
  const hours = Math.floor((totalMins % 1440) / 60);
  const remMins = totalMins % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

export function riskScoreToPct(riskScore, isBlocked = false) {
  if (isBlocked) return 95;
  const r = Number(riskScore || 0);
  return Math.round(Math.min(95, Math.max(5, (r / 1.5) * 100)));
}

export function getRiskMeta(tierOrScore, isBlocked = false) {
  let tier = tierOrScore;
  if (typeof tierOrScore === 'number') {
    if (isBlocked) tier = 'blocked';
    else if (tierOrScore >= 1.05) tier = 'high';
    else if (tierOrScore >= 0.65) tier = 'medium';
    else tier = 'low';
  }
  if (isBlocked) tier = 'blocked';

  switch (tier) {
    case 'blocked':
      return {
        tier: 'blocked',
        label: 'Blocked',
        shortLabel: 'BLOCKED',
        color: '#B91C1C',
        bg: '#FEE2E2',
        border: '#FCA5A5',
        halo: 'rgba(185, 28, 28, 0.22)',
        dashArray: '5, 6',
        weight: 6,
      };
    case 'high':
      return {
        tier: 'high',
        label: 'High Risk',
        shortLabel: 'HIGH RISK',
        color: '#B91C1C',
        bg: '#FEE2E2',
        border: '#FCA5A5',
        halo: 'rgba(185, 28, 28, 0.18)',
        dashArray: '10, 4, 2, 4',
        weight: 5,
      };
    case 'medium':
      return {
        tier: 'medium',
        label: 'Warning',
        shortLabel: 'WARNING',
        color: '#B45309',
        bg: '#FEF3C7',
        border: '#FCD34D',
        halo: 'rgba(180, 83, 9, 0.16)',
        dashArray: '9, 6',
        weight: 4.5,
      };
    default:
      return {
        tier: 'low',
        label: 'Safe',
        shortLabel: 'SAFE',
        color: '#15803D',
        bg: '#DCFCE7',
        border: '#86EFAC',
        halo: 'rgba(21, 128, 61, 0.14)',
        dashArray: null,
        weight: 4,
      };
  }
}

export function bearingDeg(lat1, lon1, lat2, lon2) {
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const rLat1 = (lat1 * Math.PI) / 180;
  const rLat2 = (lat2 * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(rLat2);
  const x =
    Math.cos(rLat1) * Math.sin(rLat2) -
    Math.sin(rLat1) * Math.cos(rLat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function shortName(fullName = '') {
  return String(fullName).split(' (')[0].trim();
}
