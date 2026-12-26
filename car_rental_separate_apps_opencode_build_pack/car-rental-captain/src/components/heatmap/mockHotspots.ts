export type DemandLevel = 'low' | 'medium' | 'high';

export type HeatmapCell = {
  cellId: string;
  demandLevel: DemandLevel;
  demandCount: number;
  projectedEarningsPaise?: number;
  earningsBand?: DemandLevel;
  polygon: { latitude: number; longitude: number }[];
  label?: string;
};

export type HeatmapZoneSummary = {
  zoneId: string;
  demandCount: number;
  completedCount: number;
  avgNetEarningsPaise: number;
  projectedEarningsPaise: number;
  label?: string;
  demandLevel?: DemandLevel;
  center?: { latitude: number; longitude: number };
};

export type HeatmapResponse = {
  ttlSec: number;
  cells: HeatmapCell[];
  zoneSummaries?: HeatmapZoneSummary[];
  minCellCount?: number;
  suppressedCellCount?: number;
};

function hexAround(
  lat: number,
  lng: number,
  rLat = 0.011,
  rLng = 0.012,
): { latitude: number; longitude: number }[] {
  const pts: { latitude: number; longitude: number }[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i;
    pts.push({
      latitude: lat + rLat * Math.sin(angle),
      longitude: lng + rLng * Math.cos(angle),
    });
  }
  return pts;
}

/**
 * __DEV__ mock hotspot dataset for visual testing when live demand is quiet.
 */
export function buildMockHeatmap(): HeatmapResponse {
  const specs: {
    id: string;
    label: string;
    lat: number;
    lng: number;
    level: DemandLevel;
    count: number;
    projPaise: number;
    avgPaise: number;
  }[] = [
    { id: 'hitec-core', label: 'HITEC City Core', lat: 17.448, lng: 78.374, level: 'high', count: 28, projPaise: 46500, avgPaise: 24500 },
    { id: 'gachibowli-dlf', label: 'Gachibowli DLF', lat: 17.440, lng: 78.349, level: 'high', count: 21, projPaise: 39200, avgPaise: 22100 },
    { id: 'jubilee-rd36', label: 'Jubilee Hills Rd 36', lat: 17.432, lng: 78.404, level: 'medium', count: 14, projPaise: 28400, avgPaise: 19800 },
    { id: 'madhapur-metro', label: 'Madhapur Metro', lat: 17.454, lng: 78.393, level: 'medium', count: 11, projPaise: 24600, avgPaise: 17200 },
    { id: 'kondapur-jn', label: 'Kondapur Junction', lat: 17.466, lng: 78.362, level: 'low', count: 7, projPaise: 17800, avgPaise: 14200 },
    { id: 'financial-dist', label: 'Financial District', lat: 17.422, lng: 78.336, level: 'low', count: 6, projPaise: 16500, avgPaise: 13900 },
  ];

  return {
    ttlSec: 180,
    suppressedCellCount: 3,
    cells: specs.map((s) => ({
      cellId: s.id,
      label: s.label,
      demandLevel: s.level,
      demandCount: s.count,
      projectedEarningsPaise: s.projPaise,
      earningsBand: s.level,
      polygon: hexAround(s.lat, s.lng),
    })),
    zoneSummaries: specs.map((s) => ({
      zoneId: s.id,
      label: s.label,
      demandLevel: s.level,
      demandCount: s.count,
      completedCount: Math.max(1, Math.round(s.count * 0.7)),
      avgNetEarningsPaise: s.avgPaise,
      projectedEarningsPaise: s.projPaise,
      center: { latitude: s.lat, longitude: s.lng },
    })),
  };
}
