import { api, newIdempotencyKey } from '../api/client';
import { FAQ_ITEMS, type FaqItem } from '../components/training/trainingContent';

export type HelpSource = 'faq' | 'llm' | 'escalate';

export type FaqMatch = {
  item: FaqItem;
  score: number;
  confidence: 'high' | 'medium';
};

export type HelpAssistantReply = {
  source: HelpSource;
  text: string;
  matchedFaq?: FaqItem;
  relatedFaqs?: FaqItem[];
  suggestedCategory?: 'ride' | 'payment' | 'kyc' | 'safety' | 'app';
  escalateRecommended?: boolean;
};

type ServerAssistResponse = {
  answer?: string;
  text?: string;
  category?: 'ride' | 'payment' | 'kyc' | 'safety' | 'app';
  escalate?: boolean;
};

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'my',
  'me',
  'to',
  'for',
  'of',
  'in',
  'on',
  'at',
  'and',
  'or',
  'how',
  'what',
  'why',
  'when',
  'can',
  'do',
  'i',
  'it',
  'not',
]);

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

export function matchFaqAnswers(query: string, limit = 3): FaqMatch[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];

  const scored: FaqMatch[] = [];
  for (const item of FAQ_ITEMS) {
    const qText = item.q.toLowerCase();
    const aText = item.a.toLowerCase();
    const cText = item.category.toLowerCase();
    let score = 0;

    for (const t of tokens) {
      if (qText.includes(t)) score += 3;
      if (cText.includes(t)) score += 2;
      if (aText.includes(t)) score += 1;
    }

    if (score >= 2) {
      scored.push({
        item,
        score,
        confidence: score >= 5 ? 'high' : 'medium',
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

function inferTicketCategory(query: string): 'ride' | 'payment' | 'kyc' | 'safety' | 'app' {
  const s = query.toLowerCase();
  if (s.includes('sos') || s.includes('safe') || s.includes('accident') || s.includes('emergency')) {
    return 'safety';
  }
  if (
    s.includes('payout') ||
    s.includes('paid') ||
    s.includes('slab') ||
    s.includes('commission') ||
    s.includes('free day') ||
    s.includes('advance') ||
    s.includes('qr') ||
    s.includes('cash')
  ) {
    return 'payment';
  }
  if (s.includes('kyc') || s.includes('dl') || s.includes('rc') || s.includes('doc') || s.includes('vehicle')) {
    return 'kyc';
  }
  if (s.includes('app') || s.includes('gps') || s.includes('notif') || s.includes('login')) {
    return 'app';
  }
  return 'ride';
}

/**
 * FAQ-first help resolver with future self-hosted LLM server hook.
 * 1. Returns instant verified FAQ answers when confidence is high.
 * 2. Calls POST /rider/rides/support/assist (future LLM endpoint) otherwise.
 * 3. Falls back cleanly to a one-tap server-synced support ticket escalation.
 */
export async function askHelpAssistant(query: string): Promise<HelpAssistantReply> {
  const clean = query.trim();
  const matches = matchFaqAnswers(clean, 3);
  const top = matches[0];

  if (top && top.confidence === 'high') {
    return {
      source: 'faq',
      text: top.item.a,
      matchedFaq: top.item,
      relatedFaqs: matches.slice(1).map((m) => m.item),
      suggestedCategory: inferTicketCategory(clean),
      escalateRecommended: false,
    };
  }

  // Server hook: ready for self-hosted LLM support responder.
  try {
    const serverRes = await api<ServerAssistResponse>('/rider/rides/support/assist', {
      method: 'POST',
      idempotencyKey: newIdempotencyKey(),
      body: {
        question: clean,
        faqContextIds: matches.map((m) => m.item.id),
      },
    });
    const text = String(serverRes?.answer ?? serverRes?.text ?? '').trim();
    if (text) {
      return {
        source: 'llm',
        text,
        ...(top ? { matchedFaq: top.item } : {}),
        suggestedCategory: serverRes.category ?? inferTicketCategory(clean),
        escalateRecommended: Boolean(serverRes.escalate),
      };
    }
  } catch {
    // Endpoint not enabled yet — fall through gracefully to FAQ + server ticket escalation.
  }

  if (top) {
    return {
      source: 'faq',
      text: top.item.a,
      matchedFaq: top.item,
      relatedFaqs: matches.slice(1).map((m) => m.item),
      suggestedCategory: inferTicketCategory(clean),
      escalateRecommended: true,
    };
  }

  return {
    source: 'escalate',
    text: 'I could not find an exact FAQ answer for this yet. Tap below to raise a support ticket — it syncs directly to our 24×7 team.',
    suggestedCategory: inferTicketCategory(clean),
    escalateRecommended: true,
  };
}
