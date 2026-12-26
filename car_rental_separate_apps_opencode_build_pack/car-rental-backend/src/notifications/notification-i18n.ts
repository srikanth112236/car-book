export type SupportedNotificationLocale = 'en-IN' | 'hi-IN' | 'te-IN' | 'ta-IN' | 'kn-IN';

const SHORT_TO_LOCALE: Record<string, SupportedNotificationLocale> = {
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
};

/**
 * Normalizes short codes (`te`, `hi`) or full tags (`te-IN`, `en_IN`)
 * to canonical Indian locale codes used by notification templates.
 */
export function normalizeNotificationLocale(raw?: string | null): SupportedNotificationLocale {
  const cleaned = String(raw || '').trim().replace('_', '-');
  if (!cleaned) return 'en-IN';
  const lower = cleaned.toLowerCase();
  if (lower.startsWith('hi')) return 'hi-IN';
  if (lower.startsWith('te')) return 'te-IN';
  if (lower.startsWith('ta')) return 'ta-IN';
  if (lower.startsWith('kn')) return 'kn-IN';
  if (SHORT_TO_LOCALE[lower]) return SHORT_TO_LOCALE[lower];
  return 'en-IN';
}

const LOCALIZED_TITLES: Record<
  SupportedNotificationLocale,
  Record<string, string>
> = {
  'en-IN': {
    'marketplace.ride.created': 'New ride request',
    'ride.started': 'Your Kwiqdo ride has started',
    'ride.completed': 'Ride completed — view receipt',
    'booking.confirmed': 'Booking confirmed',
    'booking.cancelled': 'Booking cancelled',
    'support.ticket.created': 'Support ticket received',
    'support.ticket.replied': 'New reply on your support ticket',
    'payout.settled': 'Payout settled to your bank',
  },
  'hi-IN': {
    'marketplace.ride.created': 'नया राइड अनुरोध',
    'ride.started': 'आपकी Kwiqdo राइड शुरू हो गई है',
    'ride.completed': 'राइड पूर्ण हुई — रसीद देखें',
    'booking.confirmed': 'बुकिंग पक्की हो गई',
    'booking.cancelled': 'बुकिंग रद्द कर दी गई',
    'support.ticket.created': 'सपोर्ट टिकट प्राप्त हुआ',
    'support.ticket.replied': 'आपके सपोर्ट टिकट पर नया जवाब',
    'payout.settled': 'आपके बैंक खाते में भुगतान भेजा गया',
  },
  'te-IN': {
    'marketplace.ride.created': 'కొత్త రైడ్ అభ్యర్థన',
    'ride.started': 'మీ Kwiqdo రైడ్ ప్రారంభమైంది',
    'ride.completed': 'రైడ్ పూర్తయింది — రసీదు చూడండి',
    'booking.confirmed': 'బుకింగ్ నిర్ధారించబడింది',
    'booking.cancelled': 'బుకింగ్ రద్దు చేయబడింది',
    'support.ticket.created': 'సపోర్ట్ టికెట్ అందింది',
    'support.ticket.replied': 'మీ సపోర్ట్ టికెట్‌పై కొత్త సమాధానం',
    'payout.settled': 'మీ బ్యాంక్ ఖాతాకు పేఅవుట్ జమ అయింది',
  },
  'ta-IN': {
    'marketplace.ride.created': 'புதிய பயணக் கோரிக்கை',
    'ride.started': 'உங்கள் Kwiqdo பயணம் தொடங்கியது',
    'ride.completed': 'பயணம் முடிந்தது — ரசீதைப் பார்க்கவும்',
    'booking.confirmed': 'முன்பதிவு உறுதி செய்யப்பட்டது',
    'booking.cancelled': 'முன்பதிவு ரத்து செய்யப்பட்டது',
    'support.ticket.created': 'ஆதரவு டிக்கெட் பெறப்பட்டது',
    'support.ticket.replied': 'உங்கள் ஆதரவு டிக்கெட்டுக்கு புதிய பதில்',
    'payout.settled': 'உங்கள் வங்கிக் கணக்கில் தொகை வரவு வைக்கப்பட்டது',
  },
  'kn-IN': {
    'marketplace.ride.created': 'ಹೊಸ ರೈಡ್ ವಿನಂತಿ',
    'ride.started': 'ನಿಮ್ಮ Kwiqdo ರೈಡ್ ಪ್ರಾರಂಭವಾಗಿದೆ',
    'ride.completed': 'ರೈಡ್ ಪೂರ್ಣಗೊಂಡಿದೆ — ರಸೀದಿ ನೋಡಿ',
    'booking.confirmed': 'ಬುಕಿಂಗ್ ಖಚಿತವಾಗಿದೆ',
    'booking.cancelled': 'ಬುಕಿಂಗ್ ರದ್ದಾಗಿದೆ',
    'support.ticket.created': 'ಸಪೋರ್ಟ್ ಟಿಕೆಟ್ ಸ್ವೀಕರಿಸಲಾಗಿದೆ',
    'support.ticket.replied': 'ನಿಮ್ಮ ಸಪೋರ್ಟ್ ಟಿಕೆಟ್‌ಗೆ ಹೊಸ ಉತ್ತರ',
    'payout.settled': 'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪೇಔಟ್ ಜಮೆಯಾಗಿದೆ',
  },
};

export function localizedBuiltInTitle(
  key: string,
  fallbackTitle: string,
  locale?: string | null,
): string {
  const canonical = normalizeNotificationLocale(locale);
  return LOCALIZED_TITLES[canonical]?.[key] ?? LOCALIZED_TITLES['en-IN'][key] ?? fallbackTitle;
}
