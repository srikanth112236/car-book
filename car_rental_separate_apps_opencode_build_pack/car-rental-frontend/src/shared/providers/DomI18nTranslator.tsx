import { useEffect } from 'react';
import { translatePhrase } from '@/lib/i18n';
import { convertCurrencyText } from '@/lib/money';

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'CODE',
  'PRE',
  'TEXTAREA',
  'INPUT',
  'NOSCRIPT',
  'SVG',
  'PATH',
  'MATH',
]);

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;

function isSkipped(element: Element | null): boolean {
  if (!element) return false;
  if (SKIP_TAGS.has(element.tagName)) return true;
  if (element.closest('[data-no-translate], [translate="no"], .i18n-skip')) return true;
  return false;
}

/**
 * Full-surface DOM bridge for legacy hard-coded English. React remains the
 * source of truth: we store the original node values and restore them when the
 * locale changes or the component unmounts.
 */
export function DomI18nTranslator({
  locale,
  settlementCurrency,
  displayCurrency,
  fxRate,
  children,
}: {
  locale: string;
  settlementCurrency?: string;
  displayCurrency?: string;
  fxRate?: number;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isHindi = String(locale).toLowerCase().startsWith('hi');
    const needsFx = Boolean(
      settlementCurrency &&
        displayCurrency &&
        settlementCurrency.toUpperCase() !== displayCurrency.toUpperCase(),
    );
    if (!isHindi && !needsFx) return;
    let textOriginals = new WeakMap<Text, string>();
    let textTranslations = new WeakMap<Text, string>();
    let attributeRecords = new Map<Element, Map<string, { original: string; translated: string }>>();
    let observer: MutationObserver | null = null;
    let scheduled = false;

    const restore = () => {
      // WeakMaps are not iterable; keep a parallel set for restoration.
      for (const node of trackedText) {
        const original = textOriginals.get(node);
        if (original !== undefined && node.isConnected && node.nodeValue !== original) {
          node.nodeValue = original;
        }
      }
      trackedText.clear();
      for (const [element, attrs] of attributeRecords) {
        if (!element.isConnected) continue;
        for (const [name, record] of attrs) {
          if (element.getAttribute(name) !== record.original) {
            element.setAttribute(name, record.original);
          }
        }
      }
      attributeRecords = new Map();
      textOriginals = new WeakMap();
      textTranslations = new WeakMap();
    };

    const trackedText = new Set<Text>();

    const translateText = (node: Text) => {
      const parent = node.parentElement;
      if (isSkipped(parent)) return;
      const current = node.nodeValue || '';
      if (!current.trim()) return;
      if (textTranslations.get(node) === current) return;
      // Anything that is not our own translated value is a fresh React source.
      textOriginals.set(node, current);
      const original = current;
      const translated = convertCurrencyText(translatePhrase(original, locale), {
        locale,
        baseCurrency: settlementCurrency,
        displayCurrency,
        rate: fxRate,
      });
      if (translated !== original) {
        textTranslations.set(node, translated);
        trackedText.add(node);
        if (node.nodeValue !== translated) node.nodeValue = translated;
      } else {
        textTranslations.delete(node);
        trackedText.delete(node);
      }
    };

    const translateAttribute = (element: Element, name: string) => {
      if (!element.isConnected || isSkipped(element)) return;
      const raw = element.getAttribute(name);
      if (!raw || !raw.trim()) return;
      let attrs = attributeRecords.get(element);
      if (!attrs) {
        attrs = new Map();
        attributeRecords.set(element, attrs);
      }
      const existing = attrs.get(name);
      if (existing && existing.translated === raw) return;
      const original = raw;
      const translated = translatePhrase(original, locale);
      if (translated !== original) {
        attrs.set(name, { original, translated });
        if (element.getAttribute(name) !== translated) element.setAttribute(name, translated);
      } else if (existing) {
        attrs.delete(name);
      }
    };

    const translateElementAttributes = (element: Element) => {
      for (const name of ATTRS) translateAttribute(element, name);
      if (
        element instanceof HTMLInputElement &&
        ['button', 'submit', 'reset'].includes(element.type) &&
        element.value
      ) {
        translateAttribute(element, 'value');
      }
    };

    const walk = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) {
        if (!isSkipped((root as Text).parentElement)) translateText(root as Text);
        return;
      }
      if (root.nodeType !== Node.ELEMENT_NODE) return;
      const element = root as Element;
      if (isSkipped(element)) return;
      translateElementAttributes(element);
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE && isSkipped(node as Element)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let next = walker.nextNode();
      while (next) {
        if (next.nodeType === Node.TEXT_NODE) translateText(next as Text);
        else translateElementAttributes(next as Element);
        next = walker.nextNode();
      }
    };

    const processMutations = (records: MutationRecord[]) => {
      scheduled = false;
      for (const mutation of records) {
        if (mutation.type === 'characterData') {
          translateText(mutation.target as Text);
        } else if (mutation.type === 'attributes' && mutation.attributeName) {
          translateAttribute(mutation.target as Element, mutation.attributeName);
        } else {
          mutation.addedNodes.forEach((node) => walk(node));
        }
      }
    };

    {
      walk(document.documentElement);
      observer = new MutationObserver((records) => {
        if (scheduled) return;
        scheduled = true;
        window.requestAnimationFrame(() => processMutations(records));
      });
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...ATTRS, 'value'],
      });
    }

    return () => {
      observer?.disconnect();
      restore();
    };
  }, [locale, settlementCurrency, displayCurrency, fxRate]);

  return <>{children}</>;
}
