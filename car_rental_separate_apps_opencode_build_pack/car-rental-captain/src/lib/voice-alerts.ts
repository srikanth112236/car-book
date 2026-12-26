/**
 * Pure voice-alert text templates (P1.4). Language-aware strings for the
 * captain's preferred app language; amounts are formatted server-paise.
 */

export type VoiceLanguage = 'en' | 'hi' | 'te' | 'kn' | 'ta';

export type VoiceAlertEvent =
  | { kind: 'offer'; netPaise?: number }
  | { kind: 'slab'; rateBps?: number }
  | { kind: 'freeDayExpiry' }
  | { kind: 'payout'; amountPaise?: number }
  | { kind: 'test' };

function formatAmount(paise?: number): string {
  if (paise === undefined || !Number.isFinite(paise)) return '';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.round(paise)) / 100);
}

function withAmount(template: string, amount: string): string {
  return amount ? template.replace('{amount}', amount) : template.replace(/\s*\{amount\}/g, '').trim();
}

const GENERIC_NO_AMOUNT: Record<VoiceLanguage, Partial<Record<VoiceAlertEvent['kind'], string>>> = {
  en: {
    offer: 'New ride offer received.',
    payout: 'Payout credited to your account.',
  },
  hi: {
    offer: 'नई राइड ऑफर आई है।',
    payout: 'पैसा आपके खाते में जमा हो गया है।',
  },
  te: {
    offer: 'కొత్త రైడ్ ఆఫర్ వచ్చింది.',
    payout: 'చెల్లింపు మీ ఖాతాలో జమ అయింది.',
  },
  kn: {
    offer: 'ಹೊಸ ರೈಡ್ ಆಫರ್ ಬಂದಿದೆ.',
    payout: 'ಪಾವತಿ ನಿಮ್ಮ ಖಾತೆಗೆ ಜಮಾ ಆಗಿದೆ.',
  },
  ta: {
    offer: 'புதிய சவாரி சலுகை வந்துள்ளது.',
    payout: 'பணம் உங்கள் கணக்கில் வரவு வைக்கப்பட்டது.',
  },
};

const TEMPLATES: Record<VoiceLanguage, Record<VoiceAlertEvent['kind'], string>> = {
  en: {
    offer: 'New ride offer. You earn {amount}.',
    slab: 'Commission updated to {rate}.',
    freeDayExpiry: 'Your free day credit expires soon. Use it today.',
    payout: 'Payout credited. {amount} sent to your account.',
    test: 'Voice alerts are working.',
  },
  hi: {
    offer: 'नई राइड ऑफर आई है। आपकी कमाई {amount}।',
    slab: 'कमीशन {rate} में अपडेट हुआ है।',
    freeDayExpiry: 'आपका फ्री डे क्रेडिट जल्द समाप्त हो रहा है। आज ही इस्तेमाल करें।',
    payout: 'पैसा जमा हो गया है। {amount} आपके खाते में भेजा गया है।',
    test: 'वॉयस अलर्ट काम कर रहे हैं।',
  },
  te: {
    offer: 'కొత్త రైడ్ ఆఫర్ వచ్చింది. మీ సంపాదన {amount}.',
    slab: 'కమిషన్ {rate}కి నవీకరించబడింది.',
    freeDayExpiry: 'మీ ఉచిత రోజు క్రెడిట్ త్వరలో ముగుస్తుంది. ఈరోజే వాడండి.',
    payout: 'చెల్లింపు జమైంది. {amount} మీ ఖాతాకు పంపబడింది.',
    test: 'వాయిస్ అలర్ట్‌లు పనిచేస్తున్నాయి.',
  },
  kn: {
    offer: 'ಹೊಸ ರೈಡ್ ಆಫರ್ ಬಂದಿದೆ. ನಿಮ್ಮ ಗಳಿಕೆ {amount}.',
    slab: 'ಕಮಿಷನ್ {rate} ಗೆ ನವೀಕರಿಸಲಾಗಿದೆ.',
    freeDayExpiry: 'ನಿಮ್ಮ ಉಚಿತ ದಿನದ ಕ್ರೆಡಿಟ್ ಶೀಘ್ರದಲ್ಲೇ ಮುಗಿಯುತ್ತದೆ. ಇಂದೇ ಬಳಸಿ.',
    payout: 'ಪಾವತಿ ಜಮಾ ಆಗಿದೆ. {amount} ನಿಮ್ಮ ಖಾತೆಗೆ ಕಳುಹಿಸಲಾಗಿದೆ.',
    test: 'ಧ್ವನಿ ಎಚ್ಚರಿಕೆಗಳು ಕಾರ್ಯನಿರ್ವಹಿಸುತ್ತಿವೆ.',
  },
  ta: {
    offer: 'புதிய சவாரி சலுகை வந்துள்ளது. உங்கள் வருமானம் {amount}.',
    slab: 'கமிஷன் {rate} ஆக புதுப்பிக்கப்பட்டது.',
    freeDayExpiry: 'உங்கள் இலவச நாள் கிரெடிட் விரைவில் முடிகிறது. இன்றே பயன்படுத்தவும்.',
    payout: 'பணம் வரவு வைக்கப்பட்டது. {amount} உங்கள் கணக்கில் அனுப்பப்பட்டது.',
    test: 'குரல் எச்சரிக்கைகள் வேலை செய்கின்றன.',
  },
};

export function buildVoiceText(
  event: VoiceAlertEvent,
  language: VoiceLanguage = 'en',
): string {
  const templates = TEMPLATES[language] ?? TEMPLATES.en;
  const template = templates[event.kind] ?? TEMPLATES.en[event.kind];
  if (event.kind === 'offer') {
    const amount = formatAmount(event.netPaise);
    return amount ? withAmount(template, amount) : GENERIC_NO_AMOUNT[language]?.offer ?? GENERIC_NO_AMOUNT.en.offer!;
  }
  if (event.kind === 'payout') {
    const amount = formatAmount(event.amountPaise);
    return amount ? withAmount(template, amount) : GENERIC_NO_AMOUNT[language]?.payout ?? GENERIC_NO_AMOUNT.en.payout!;
  }
  if (event.kind === 'slab') {
    if (event.rateBps === undefined || !Number.isFinite(event.rateBps)) {
      return language === 'en' ? 'Commission slab updated.' : template.replace(' {rate}', '').replace('{rate}', '').trim();
    }
    const pct = `${(event.rateBps / 100).toFixed(event.rateBps % 100 === 0 ? 0 : 1)}%`;
    return template.replace('{rate}', pct);
  }
  return template;
}

/** BCP-47 locale for expo-speech per captain language code. */
export function voiceLanguageBcp47(language: VoiceLanguage): string {
  switch (language) {
    case 'hi':
      return 'hi-IN';
    case 'te':
      return 'te-IN';
    case 'kn':
      return 'kn-IN';
    case 'ta':
      return 'ta-IN';
    default:
      return 'en-IN';
  }
}

/** Map a push/socket event name + payload to a voice alert (null = stay silent). */
export function voiceEventForPush(
  eventName: string,
  data: Record<string, unknown> = {},
): { event: VoiceAlertEvent; dedupeKey: string } | null {
  const name = String(eventName ?? '').trim().toLowerCase();
  const num = (value: unknown): number | undefined => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  if (name.startsWith('payout.') || name.includes('payout_credited')) {
    const payoutId = String(data.payoutId ?? data.notificationId ?? '');
    return {
      event: { kind: 'payout', amountPaise: num(data.amountPaise ?? data.netPayoutPaise) },
      dedupeKey: payoutId ? `payout:${payoutId}` : `payout:${String(data.amountPaise ?? '')}`,
    };
  }
  if (name.includes('free_day') && (name.includes('expir') || name.includes('reminder'))) {
    const id = String(data.creditId ?? data.activationId ?? data.notificationId ?? '');
    return {
      event: { kind: 'freeDayExpiry' },
      dedupeKey: id ? `freeday:${id}` : 'freeday:expiry',
    };
  }
  if (name.includes('slab')) {
    const rateBps = num(data.rateBps ?? data.newRateBps ?? data.rate_bps);
    return {
      event: { kind: 'slab', rateBps },
      dedupeKey: `slab:${rateBps ?? ''}:${String(data.asOf ?? data.notificationId ?? '')}`,
    };
  }
  return null;
}
