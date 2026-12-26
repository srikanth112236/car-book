import { api } from './client';

export async function getCaptainTipSummary(): Promise<{
  totalTipsPaise: number;
  todayTipsPaise: number;
  tipCount: number;
}> {
  return api('/rides/tips/captain/summary');
}
