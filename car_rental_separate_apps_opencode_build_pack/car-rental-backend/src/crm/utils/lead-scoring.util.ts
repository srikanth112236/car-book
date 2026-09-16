export interface LeadScoringRules {
  // Priority points
  priorityUrgent: number;
  priorityHigh: number;
  priorityMedium: number;
  priorityLow: number;

  // Budget / Estimated Value points
  valueTierHighMin: number;
  valueTierHighPoints: number;
  valueTierMidMin: number;
  valueTierMidPoints: number;
  valueTierBasePoints: number;

  // Completeness points
  hasEmailPoints: number;
  hasTripLocationsPoints: number;
  hasTravelDatePoints: number;
  hasVehicleCategoryPoints: number;
  hasPassengersPoints: number;

  // Status & Engagement points
  statusQualifiedPoints: number;
  statusQuoteSentPoints: number;
  statusContactedPoints: number;
  statusNewPoints: number;

  // Grade thresholds
  hotThreshold: number;
  warmThreshold: number;
}

export const DEFAULT_LEAD_SCORING_RULES: LeadScoringRules = {
  priorityUrgent: 25,
  priorityHigh: 18,
  priorityMedium: 10,
  priorityLow: 5,

  valueTierHighMin: 10000,
  valueTierHighPoints: 25,
  valueTierMidMin: 3000,
  valueTierMidPoints: 15,
  valueTierBasePoints: 8,

  hasEmailPoints: 10,
  hasTripLocationsPoints: 15,
  hasTravelDatePoints: 12,
  hasVehicleCategoryPoints: 8,
  hasPassengersPoints: 5,

  statusQualifiedPoints: 15,
  statusQuoteSentPoints: 20,
  statusContactedPoints: 10,
  statusNewPoints: 5,

  hotThreshold: 75,
  warmThreshold: 45,
};

export interface LeadScoreResult {
  score: number;
  scoreGrade: 'Hot' | 'Warm' | 'Cold';
  breakdown: Record<string, number>;
}

export function computeLeadScore(lead: any, customRules?: Partial<LeadScoringRules>): LeadScoreResult {
  const rules: LeadScoringRules = {
    ...DEFAULT_LEAD_SCORING_RULES,
    ...(customRules || {}),
  };

  const breakdown: Record<string, number> = {};
  let totalScore = 0;

  // 1. Priority evaluation
  const priority = String(lead?.priority || 'medium').toLowerCase();
  if (priority === 'urgent') {
    breakdown['Urgent Priority'] = rules.priorityUrgent;
    totalScore += rules.priorityUrgent;
  } else if (priority === 'high') {
    breakdown['High Priority'] = rules.priorityHigh;
    totalScore += rules.priorityHigh;
  } else if (priority === 'medium') {
    breakdown['Medium Priority'] = rules.priorityMedium;
    totalScore += rules.priorityMedium;
  } else {
    breakdown['Low Priority'] = rules.priorityLow;
    totalScore += rules.priorityLow;
  }

  // 2. Budget / Estimated Value evaluation
  const estVal = Number(lead?.estimatedValue || 0);
  if (estVal >= rules.valueTierHighMin) {
    breakdown['High Budget Value'] = rules.valueTierHighPoints;
    totalScore += rules.valueTierHighPoints;
  } else if (estVal >= rules.valueTierMidMin) {
    breakdown['Moderate Budget Value'] = rules.valueTierMidPoints;
    totalScore += rules.valueTierMidPoints;
  } else if (estVal > 0) {
    breakdown['Standard Budget Value'] = rules.valueTierBasePoints;
    totalScore += rules.valueTierBasePoints;
  }

  // 3. Completeness: Email
  if (lead?.email && typeof lead.email === 'string' && lead.email.includes('@')) {
    breakdown['Verified Contact Email'] = rules.hasEmailPoints;
    totalScore += rules.hasEmailPoints;
  }

  // 4. Completeness: Trip Locations (Pickup & Drop)
  if (lead?.pickup && lead?.drop) {
    breakdown['Pickup & Drop Defined'] = rules.hasTripLocationsPoints;
    totalScore += rules.hasTripLocationsPoints;
  } else if (lead?.pickup || lead?.drop) {
    const half = Math.round(rules.hasTripLocationsPoints / 2);
    breakdown['Partial Location Details'] = half;
    totalScore += half;
  }

  // 5. Completeness: Travel Date & Urgency
  if (lead?.travelDate) {
    breakdown['Scheduled Travel Date'] = rules.hasTravelDatePoints;
    totalScore += rules.hasTravelDatePoints;
  }

  // 6. Completeness: Vehicle category & Passengers
  if (lead?.vehicleCategory) {
    breakdown['Vehicle Category Selected'] = rules.hasVehicleCategoryPoints;
    totalScore += rules.hasVehicleCategoryPoints;
  }
  if (lead?.passengers && Number(lead.passengers) > 0) {
    breakdown['Passenger Count Stated'] = rules.hasPassengersPoints;
    totalScore += rules.hasPassengersPoints;
  }

  // 7. Status & Sales Engagement
  const status = String(lead?.status || 'New');
  if (status === 'Quote Sent' || status === 'Negotiation') {
    breakdown['Quotation / Negotiation Stage'] = rules.statusQuoteSentPoints;
    totalScore += rules.statusQuoteSentPoints;
  } else if (status === 'Qualified') {
    breakdown['Qualified Lead Stage'] = rules.statusQualifiedPoints;
    totalScore += rules.statusQualifiedPoints;
  } else if (status === 'Contacted') {
    breakdown['Active Communication'] = rules.statusContactedPoints;
    totalScore += rules.statusContactedPoints;
  } else if (status === 'New') {
    breakdown['Initial Inflow'] = rules.statusNewPoints;
    totalScore += rules.statusNewPoints;
  }

  // Normalize score between 0 and 100
  const finalScore = Math.min(100, Math.max(0, Math.round(totalScore)));

  // Determine grade
  let scoreGrade: 'Hot' | 'Warm' | 'Cold' = 'Cold';
  if (finalScore >= rules.hotThreshold) {
    scoreGrade = 'Hot';
  } else if (finalScore >= rules.warmThreshold) {
    scoreGrade = 'Warm';
  }

  return {
    score: finalScore,
    scoreGrade,
    breakdown,
  };
}
