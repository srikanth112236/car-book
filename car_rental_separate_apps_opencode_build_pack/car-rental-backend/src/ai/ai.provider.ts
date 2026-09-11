export interface LeadExtraction {
  intent: string;
  confidence: number;
  trip: {
    pickup?: string;
    drop?: string;
    passengers?: number;
    travelDate?: string;
  };
  summary: string;
  suggestedResponse?: string;
  leadScore?: number;
}

export interface AiProvider {
  readonly name: string;
  extractLead(conversation: string): Promise<LeadExtraction>;
  summarize(text: string): Promise<string>;
  suggestReply(context: string): Promise<string>;
}

/** Strict schema validation — backend never trusts raw AI output. */
export function validateExtraction(raw: any): LeadExtraction {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid AI output');
  const intent = String(raw.intent ?? 'unknown');
  const confidence = Number(raw.confidence ?? 0);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error('Invalid confidence');
  }
  const trip = raw.trip && typeof raw.trip === 'object' ? raw.trip : {};
  const out: LeadExtraction = {
    intent,
    confidence,
    trip: {
      pickup: trip.pickup ? String(trip.pickup) : undefined,
      drop: trip.drop ? String(trip.drop) : undefined,
      passengers: trip.passengers ? Number(trip.passengers) : undefined,
      travelDate: trip.travelDate ? String(trip.travelDate) : undefined,
    },
    summary: String(raw.summary ?? ''),
    suggestedResponse: raw.suggestedResponse ? String(raw.suggestedResponse) : undefined,
    leadScore: raw.leadScore !== undefined ? Number(raw.leadScore) : undefined,
  };
  if (!out.summary) throw new Error('Missing summary');
  if (out.leadScore !== undefined && (!Number.isFinite(out.leadScore) || out.leadScore < 0 || out.leadScore > 100)) {
    throw new Error('Invalid leadScore');
  }
  return out;
}
