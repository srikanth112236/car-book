import {
  applyBanditOutcome,
  createBanditArm,
  isArmRetired,
  selectBanditArm,
} from './engagement-bandit.rules';

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

describe('engagement-bandit.rules (Phase R5)', () => {
  it('retires arms whose opt-out rate reaches 2% after 20 sends', () => {
    let bad = createBanditArm({
      armId: 'bad',
      copyId: 'c1',
      style: 'big_text',
      sound: 'kwiqdo_chime',
    });
    for (let i = 0; i < 19; i++) bad = applyBanditOutcome(bad, 'ignored');
    bad = applyBanditOutcome(bad, 'opted_out');
    expect(bad.sends).toBe(20);
    expect(isArmRetired(bad)).toBe(true);
  });

  it('favors higher-converting arm over 500 trials and skips retired arm', () => {
    const rng = seededRng(42);
    let winner = createBanditArm({
      armId: 'winner',
      copyId: 'w1',
      style: 'big_text',
      sound: 'kwiqdo_chime',
    });
    let loser = createBanditArm({
      armId: 'loser',
      copyId: 'l1',
      style: 'text',
      sound: 'kwiqdo_chime',
    });
    let retired = createBanditArm({
      armId: 'retired',
      copyId: 'r1',
      style: 'fullscreen',
      sound: 'kwiqdo_urgent_sos',
    });

    for (let i = 0; i < 20; i++) {
      retired = applyBanditOutcome(retired, i === 0 ? 'opted_out' : 'ignored');
    }

    const picks: Record<string, number> = { winner: 0, loser: 0, retired: 0 };
    for (let t = 0; t < 500; t++) {
      const chosen = selectBanditArm([winner, loser, retired], { rng });
      expect(chosen).not.toBeNull();
      picks[chosen!.armId] += 1;

      const convProb = chosen!.armId === 'winner' ? 0.35 : 0.05;
      const outcome = rng() < convProb ? 'booked' : 'ignored';
      if (chosen!.armId === 'winner') winner = applyBanditOutcome(winner, outcome);
      else if (chosen!.armId === 'loser') loser = applyBanditOutcome(loser, outcome);
    }

    expect(picks.retired).toBe(0);
    expect(picks.winner).toBeGreaterThan(picks.loser * 2);
  });
});
