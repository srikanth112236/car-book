export interface LegalSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface LegalDoc {
  slug: string;
  title: string;
  eyebrow: string;
  description: string;
  updated: string;
  sections: LegalSection[];
}

const CONTACT =
  'For questions about this policy, contact hello@wheelhouse.example or call +91 90000 12345.';

export const LEGAL_DOCS: LegalDoc[] = [
  {
    slug: 'privacy-policy',
    title: 'Privacy Policy',
    eyebrow: 'Legal',
    description:
      'How WheelHouse Mobility collects, uses, stores and protects personal information when you browse the website, request a quote or rent a vehicle.',
    updated: '6 November 2026',
    sections: [
      {
        heading: '1. Who we are',
        paragraphs: [
          'WheelHouse Mobility ("WheelHouse", "we", "us") operates this website and provides self-drive rentals, chauffeur services, corporate mobility and car subscriptions.',
          'This policy explains what personal data we collect, why we collect it and the choices available to you. It applies to our website, enquiry forms, booking desk and customer communications.',
        ],
      },
      {
        heading: '2. Information we collect',
        bullets: [
          'Contact details: name, mobile number, email address and city.',
          'Journey details: pickup and drop locations, dates, times, passenger count and vehicle preference.',
          'Identity and eligibility documents required for a rental, such as driving licence and government-issued ID.',
          'Payment and billing information, including transaction references and invoice details. We do not store full card numbers on our servers.',
          'Technical data: browser type, device type, approximate location, IP address and pages visited.',
          'Communications: enquiries, support messages, feedback and consent preferences.',
        ],
      },
      {
        heading: '3. How we use your information',
        bullets: [
          'To respond to enquiries and prepare quotes.',
          'To create and manage bookings, handovers, rentals and subscriptions.',
          'To verify identity, eligibility and payment status.',
          'To provide customer support, roadside assistance and safety notifications.',
          'To issue invoices, process refunds and maintain accounting records.',
          'To improve the website, services and customer experience.',
          'To send service updates and, where you have opted in, marketing communications.',
          'To prevent fraud, enforce our terms and comply with legal obligations.',
        ],
      },
      {
        heading: '4. Legal bases',
        paragraphs: [
          'We process personal data because it is necessary to perform a contract with you, to take steps at your request before entering a contract, to comply with legal obligations, to protect vital interests, or because we or a partner have a legitimate interest in operating and improving the service.',
          'Where consent is required, we ask for it separately and you can withdraw it at any time without affecting the lawfulness of processing carried out before withdrawal.',
        ],
      },
      {
        heading: '5. Sharing your information',
        paragraphs: [
          'We share only what is necessary with service partners such as payment processors, insurers, roadside assistance providers, technology vendors and professional advisers. We require those partners to protect the information and use it only for the agreed purpose.',
          'We may disclose information where required by law, regulation, court order or a lawful government request, or where necessary to protect our rights, customers or the public.',
          'We do not sell personal information.',
        ],
      },
      {
        heading: '6. Retention',
        paragraphs: [
          'We keep booking and transaction records for as long as required for accounting, tax, insurance and dispute-resolution purposes. Enquiry records are kept for a reasonable period so that we can follow up and improve our service. Consent records are kept to demonstrate compliance.',
          'When information is no longer needed, we delete it or anonymise it securely.',
        ],
      },
      {
        heading: '7. Security',
        paragraphs: [
          'We use access controls, encrypted connections, role-based permissions and operational safeguards to protect personal data. No method of transmission or storage is completely secure, but we work to reduce risk and review our controls regularly.',
        ],
      },
      {
        heading: '8. Your rights',
        bullets: [
          'Access the personal data we hold about you.',
          'Request correction of inaccurate or incomplete data.',
          'Request deletion where we no longer have a lawful reason to keep it.',
          'Withdraw marketing consent or unsubscribe from marketing messages.',
          'Object to or restrict certain processing.',
          'Ask for a copy of data you provided to us in a portable format.',
        ],
        paragraphs: [CONTACT],
      },
      {
        heading: '9. Children',
        paragraphs: [
          'Our services are intended for adults who are legally able to enter a rental agreement. We do not knowingly collect personal information from children. A parent or guardian must make any booking that involves a child passenger.',
        ],
      },
      {
        heading: '10. Changes to this policy',
        paragraphs: [
          'We may update this policy from time to time. The updated version will be posted on this page with a new effective date. Material changes will be communicated where appropriate.',
        ],
      },
    ],
  },
  {
    slug: 'terms-and-conditions',
    title: 'Terms & Conditions',
    eyebrow: 'Legal',
    description:
      'The terms that apply when you use the WheelHouse website, request a quote or rent a vehicle from us.',
    updated: '6 November 2026',
    sections: [
      {
        heading: '1. Agreement',
        paragraphs: [
          'By using this website or making a booking, you agree to these terms and to the rental agreement you receive at handover. If you do not agree, please do not use the service.',
          'These terms are governed by the laws of India. Any dispute is subject to the jurisdiction of the courts at Hyderabad, Telangana, unless applicable law requires otherwise.',
        ],
      },
      {
        heading: '2. Eligibility',
        bullets: [
          'You must be at least 21 years old for most self-drive categories and hold a valid driving licence. Some premium categories may require a higher minimum age.',
          'You must provide accurate identity, licence and payment information.',
          'You must not be under the influence of alcohol or drugs while driving.',
          'Additional drivers must be declared and verified before driving.',
        ],
      },
      {
        heading: '3. Quotes and bookings',
        paragraphs: [
          'Quotes are based on the information you provide and are valid for the period stated in the quote. A booking is confirmed only after availability is checked, required documents are verified and any deposit or advance is received.',
          'We may decline a booking where a vehicle is unavailable, documents cannot be verified, payment fails or we reasonably believe the rental would be unsafe or unlawful.',
        ],
      },
      {
        heading: '4. Payments, deposits and taxes',
        bullets: [
          'Rental charges, taxes, deposits and optional add-ons are shown on your quote or invoice.',
          'A refundable security deposit may be authorised or collected at pickup.',
          'Fuel, tolls, parking, traffic fines and challans are your responsibility unless expressly included.',
          'Extra kilometres, late returns, cleaning and damage charges may apply as stated in your rental agreement.',
        ],
      },
      {
        heading: '5. Vehicle use',
        bullets: [
          'Use the vehicle only for lawful private or business purposes.',
          'Do not sub-let, sell, pledge or allow an undeclared driver to operate the vehicle.',
          'Do not use the vehicle for racing, off-road driving, driving lessons, transporting hazardous goods or any prohibited activity.',
          'Do not take the vehicle outside the permitted geographic area without written approval.',
          'Return the vehicle in the same condition, with the same fuel level, at the agreed time and place.',
        ],
      },
      {
        heading: '6. Damage, breakdown and accidents',
        paragraphs: [
          'You must report any accident, breakdown, theft or damage immediately to our support desk and follow the instructions provided. Do not arrange repairs without authorisation.',
          'You are responsible for damage caused by negligence, unauthorised use or breach of these terms, subject to the insurance cover and excess stated in your rental agreement.',
        ],
      },
      {
        heading: '7. Cancellations and refunds',
        paragraphs: [
          'Cancellation and refund rules are set out in our Refund & Cancellation Policy. That policy forms part of these terms.',
        ],
      },
      {
        heading: '8. Limitation of liability',
        paragraphs: [
          'To the extent permitted by law, WheelHouse is not liable for indirect or consequential loss, loss of profit, loss of opportunity or personal belongings left in a vehicle. Nothing in these terms excludes liability that cannot lawfully be excluded.',
        ],
      },
      {
        heading: '9. Website use',
        paragraphs: [
          'You may use the website for lawful purposes only. You must not attempt to gain unauthorised access, interfere with the service, scrape content at scale or submit false or misleading information.',
          'Content on the website is provided for general information. Vehicle images, prices and availability are indicative and may change.',
        ],
      },
      {
        heading: '10. Contact',
        paragraphs: [CONTACT],
      },
    ],
  },
  {
    slug: 'refund-cancellation-policy',
    title: 'Refund & Cancellation Policy',
    eyebrow: 'Legal',
    description:
      'How cancellations, rescheduling, no-shows and refunds work for rentals, chauffeur bookings and subscriptions.',
    updated: '6 November 2026',
    sections: [
      {
        heading: '1. Free cancellation window',
        paragraphs: [
          'Most bookings can be cancelled free of charge up to 24 hours before the scheduled pickup time. The exact cutoff is shown on your quote and booking confirmation.',
        ],
      },
      {
        heading: '2. Late cancellation',
        bullets: [
          'Cancellations within 24 hours of pickup may be charged one day’s rental or the equivalent of the first day of the booking.',
          'Cancellations after the vehicle has been dispatched may also incur a delivery charge.',
          'For multi-day and outstation bookings, charges may apply to committed partner costs where stated at the time of booking.',
        ],
      },
      {
        heading: '3. No-show',
        paragraphs: [
          'If you do not arrive at the pickup point within the agreed waiting period and cannot be reached, the booking may be treated as a no-show. A no-show may be charged the full first day or the amount stated in your confirmation.',
        ],
      },
      {
        heading: '4. Rescheduling',
        paragraphs: [
          'Where availability allows, we will move your booking to a new date at no extra charge if the request is made before the cancellation cutoff. A fare difference may apply if the new dates or vehicle category are priced differently.',
        ],
      },
      {
        heading: '5. Refundable security deposit',
        paragraphs: [
          'The security deposit is refundable after the vehicle is returned and inspected, subject to deductions for damage, fuel shortfall, tolls, fines, extra kilometres, late return or cleaning. Refunds are usually processed within 3–5 working days after reconciliation, depending on your bank or payment provider.',
        ],
      },
      {
        heading: '6. Vehicle substitution',
        paragraphs: [
          'If the reserved vehicle is unavailable, we may offer a comparable or higher category at no additional cost. If no acceptable substitute is available, you may cancel the booking and receive a refund of amounts paid for the unused rental.',
        ],
      },
      {
        heading: '7. Subscriptions',
        paragraphs: [
          'Monthly subscriptions follow the notice period stated in the subscription plan. Prepaid subscription amounts may be adjusted against future invoices or refunded pro rata where required by the plan terms or applicable law.',
        ],
      },
      {
        heading: '8. How refunds are processed',
        paragraphs: [
          'Approved refunds are returned to the original payment method where possible. Cash refunds may be made through a bank transfer after identity verification. We will confirm the refund amount and expected timeline in writing.',
          CONTACT,
        ],
      },
    ],
  },
  {
    slug: 'data-protection-policy',
    title: 'Data Protection Policy',
    eyebrow: 'Legal',
    description:
      'Our approach to data protection, including the principles we follow, how we handle sensitive documents and how to exercise your rights.',
    updated: '6 November 2026',
    sections: [
      {
        heading: '1. Scope',
        paragraphs: [
          'This policy applies to personal data processed by WheelHouse Mobility through the website, booking systems, customer communications and operational platforms. It supplements our Privacy Policy and Cookie Policy.',
        ],
      },
      {
        heading: '2. Principles',
        bullets: [
          'Lawfulness, fairness and transparency.',
          'Purpose limitation: we collect data for specified, legitimate purposes.',
          'Data minimisation: we collect only what is needed for the service.',
          'Accuracy: we take reasonable steps to keep records correct.',
          'Storage limitation: we retain data only as long as necessary.',
          'Integrity and confidentiality: we apply appropriate security safeguards.',
        ],
      },
      {
        heading: '3. Identity documents',
        paragraphs: [
          'Driving licences and identity documents are collected for eligibility, insurance and legal compliance. Access is limited to authorised staff and partners who need it for the rental. Documents are stored securely and are not used for unrelated purposes.',
        ],
      },
      {
        heading: '4. Roles and responsibilities',
        paragraphs: [
          'WheelHouse acts as a data controller for customer and website data. Our staff are trained to handle personal data responsibly. Vendors that process data on our behalf are bound by confidentiality and security obligations.',
        ],
      },
      {
        heading: '5. Your rights',
        bullets: [
          'Request access, correction or deletion of your data.',
          'Withdraw consent for marketing or optional analytics.',
          'Object to processing based on legitimate interests.',
          'Request a portable copy of data you provided.',
          'Raise a complaint with us or with the relevant data protection authority.',
        ],
        paragraphs: [CONTACT],
      },
      {
        heading: '6. Security incidents',
        paragraphs: [
          'We maintain procedures to detect, investigate and respond to security incidents. Where an incident is likely to result in a risk to your rights, we will notify affected individuals and the relevant authority as required by applicable law.',
        ],
      },
      {
        heading: '7. International transfers',
        paragraphs: [
          'Some technology or payment partners may process data outside India. Where that happens, we use contractual and organisational safeguards designed to protect the data to a comparable standard.',
        ],
      },
      {
        heading: '8. Updates',
        paragraphs: [
          'We review this policy periodically and publish the current version on this page.',
        ],
      },
    ],
  },
  {
    slug: 'cookie-policy',
    title: 'Cookie Policy',
    eyebrow: 'Legal',
    description:
      'What cookies and similar technologies we use, why we use them and how you can manage your preferences.',
    updated: '6 November 2026',
    sections: [
      {
        heading: '1. What are cookies?',
        paragraphs: [
          'Cookies are small text files placed on your device by a website. They help the site remember your preferences, keep you signed in and understand how the site is used. Similar technologies such as local storage and pixels are covered by this policy.',
        ],
      },
      {
        heading: '2. Categories we use',
        bullets: [
          'Strictly necessary: required for the website to function, security and basic preferences. These cannot be switched off.',
          'Analytics: help us understand which pages are used and where the experience can improve. These are optional.',
          'Marketing: used to measure campaigns and show relevant messages. These are optional and are only used with consent where required.',
        ],
      },
      {
        heading: '3. Current cookie use',
        paragraphs: [
          'The public website stores your cookie choice in your browser so that the banner does not reappear on every visit. If you sign in to the staff console or customer portal, authentication tokens are stored to keep the session active.',
          'We may also use privacy-respecting analytics to understand aggregate traffic. We do not use cookies to sell personal information.',
        ],
      },
      {
        heading: '4. Managing your preferences',
        paragraphs: [
          'You can change your choice at any time using the “Cookie settings” link in the footer. You can also clear cookies and site data through your browser settings. Blocking strictly necessary cookies may affect how the site works.',
        ],
      },
      {
        heading: '5. Third parties',
        paragraphs: [
          'Some embedded content, maps, fonts or payment pages may set their own cookies. Those providers are responsible for their own cookie notices and controls.',
        ],
      },
      {
        heading: '6. Contact',
        paragraphs: [CONTACT],
      },
    ],
  },
];

export function getLegalDoc(slug: string) {
  return LEGAL_DOCS.find((doc) => doc.slug === slug);
}
