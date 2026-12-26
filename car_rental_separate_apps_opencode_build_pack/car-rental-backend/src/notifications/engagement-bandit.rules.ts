export type BanditOutcome = 'booked' | 'dismissed' | 'ignored' | 'opted_out';

export interface BanditArm {
  armId: string;
  copyId: string;
  style: string;
  sound: string;
  incentiveRs: number;
  alpha: number;
  beta: number;
  sends: number;
  conversions: number;
  dismissals: number;
  optOuts: number;
}

export function createBanditArm(init: {
  armId: string;
  copyId: string;
  style: string;
  sound: string;
  incentiveRs?: number;
}): BanditArm {
  return {
    armId: init.armId,
    copyId: init.copyId,
    style: init.style,
    sound: init.sound,
    incentiveRs: init.incentiveRs ?? 0,
    alpha: 1,
    beta: 1,
    sends: 0,
    conversions: 0,
    dismissals: 0,
    optOuts: 0,
  };
}

export function isArmRetired(arm: BanditArm): boolean {
  if (arm.sends < 20) return false;
  return arm.optOuts / arm.sends >= 0.02;
}

export function applyBanditOutcome(arm: BanditArm, outcome: BanditOutcome): BanditArm {
  const next: BanditArm = { ...arm, sends: arm.sends + 1 };
  switch (outcome) {
    case 'booked':
      next.alpha += 1.0;
      next.conversions += 1;
      break;
    case 'dismissed':
      next.beta += 0.35;
      next.dismissals += 1;
      break;
    case 'ignored':
      next.beta += 0.15;
      break;
    case 'opted_out':
      next.beta += 2.0;
      next.optOuts += 1;
      break;
  }
  return next;
}

function sampleStandardNormal(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function sampleGamma(shape: number, rng: () => number): number {
  if (shape < 1) {
    const u = Math.max(1e-9, rng());
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = sampleStandardNormal(rng);
    let v = 1 + c * x;
    if (v <= 0) continue;
    v = v * v * v;
    const u = Math.max(1e-9, rng());
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

function sampleBeta(alpha: number, beta: number, rng: () => number): number {
  const x = sampleGamma(Math.max(0.05, alpha), rng);
  const y = sampleGamma(Math.max(0.05, beta), rng);
  return x + y === 0 ? 0.5 : x / (x + y);
}

export function selectBanditArm(
  arms: BanditArm[],
  options: { rng?: () => number; exploreRate?: number } = {},
): BanditArm | null {
  const active = arms.filter((a) => !isArmRetired(a));
  if (active.length === 0) return null;

  const rng = options.rng ?? Math.random;
  const exploreRate = options.exploreRate ?? 0.1;

  if (rng() < exploreRate) {
    const idx = Math.min(active.length - 1, Math.floor(rng() * active.length));
    return active[idx];
  }

  let best = active[0];
  let bestSample = -1;
  for (const arm of active) {
    const draw = sampleBeta(arm.alpha, arm.beta, rng);
    if (draw > bestSample) {
      bestSample = draw;
      best = arm;
    }
  }
  return best;
}
