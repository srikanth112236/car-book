import DOMPurify from 'dompurify';

/**
 * Sanitize operator-authored campaign HTML before it is rendered in the
 * preview or inserted anywhere with dangerouslySetInnerHTML.
 *
 * The content is untrusted: it can arrive from a tenant admin or a copied
 * email template. Scripts, event handlers, embedded frames and javascript:
 * URLs are removed; ordinary formatting, links and inline styles survive.
 */
export function sanitizeCampaignHtml(html: string): string {
  if (!html) return '';
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button'],
    FORBID_ATTR: ['srcdoc'],
    ALLOW_DATA_ATTR: false,
  });
}
