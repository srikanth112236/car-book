import { useCallback, useState } from 'react';
import { AlertCircle, CheckCircle2, MessageSquare, Phone } from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderJobFlowApi,
} from '../api/rider-job-flow.api';
import {
  RIDER_MASKED_CONTACT_DISCLOSURE,
  isRiderChatStatusOpen,
  maskedCallPurposeForStatus,
  riderChatSenderLabel,
  type RiderCallSessionView,
  type RiderChatMessageView,
} from '../lib/rider-job-flow-view';

const QUICK_REPLIES = ['At the gate', 'Call me', 'Where are you?', 'Received'] as const;

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Masked contact request failed. Please retry.';
}

function telHref(phone: string): string | undefined {
  const digits = String(phone ?? '').replace(/[^\d+]/g, '');
  return digits.length >= 8 ? `tel:${digits}` : undefined;
}

export interface RiderCommunicationPanelProps {
  token: string;
  jobId: string;
  jobStatus: string;
}

/**
 * Masked chat + masked call panel for the active rider job (gap closure for
 * GET/POST /rider/jobs/:id/chat and POST /rider/jobs/:id/call-session).
 * No raw customer/rider phone is supplied or rendered here; the call action
 * returns only a masked relay number (dev placeholder is clearly labelled and
 * never made dialable).
 */
export function RiderCommunicationPanel({
  token,
  jobId,
  jobStatus,
}: RiderCommunicationPanelProps) {
  const open = isRiderChatStatusOpen(jobStatus);
  const [chatVisible, setChatVisible] = useState(false);
  const [messages, setMessages] = useState<RiderChatMessageView[]>([]);
  const [text, setText] = useState('');
  const [quickReply, setQuickReply] = useState('');
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [calling, setCalling] = useState(false);
  const [callSession, setCallSession] = useState<RiderCallSessionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadThread = useCallback(async () => {
    if (!token || !open) return;
    setLoadingThread(true);
    setError(null);
    try {
      const thread = await riderJobFlowApi.getChatThread(token, jobId);
      setMessages(Array.isArray(thread?.messages) ? thread.messages : []);
      setChatVisible(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingThread(false);
    }
  }, [token, jobId, open]);

  const sendMessage = async () => {
    if (!token || !open || sending) return;
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Message text is required.');
      return;
    }
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const message = await riderJobFlowApi.sendChatMessage(
        token,
        jobId,
        { text: trimmed, ...(quickReply ? { quickReply } : {}) },
        newRiderIdempotencyKey('rider-chat-send'),
      );
      setMessages((current) => [...current, message]);
      setText('');
      setQuickReply('');
      setChatVisible(true);
      setNotice('Message sent over masked chat.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const createCall = async () => {
    if (!token || !open || calling) return;
    setCalling(true);
    setError(null);
    setNotice(null);
    try {
      const session = await riderJobFlowApi.createCallSession(
        token,
        jobId,
        { purpose: maskedCallPurposeForStatus(jobStatus) },
        newRiderIdempotencyKey('rider-call-session'),
      );
      setCallSession(session);
      setNotice(
        session.devMode
          ? 'Dev masked relay session created (placeholder number; no live call provider).'
          : 'Masked call session created.',
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCalling(false);
    }
  };

  const dialHref = callSession && !callSession.devMode ? telHref(callSession.maskedNumber) : undefined;

  return (
    <section
      data-testid="rider-comm-panel"
      data-job-id={jobId}
      data-job-status={jobStatus}
      aria-label="Masked chat and call"
      className="rounded-2xl border border-[#e5e2dc] bg-white p-4 text-sm text-[#1f1f1f] shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            Masked contact
          </p>
          <h3 className="mt-1 flex items-center gap-1.5 text-base font-bold">
            <MessageSquare size={16} aria-hidden /> Chat &amp; call
          </h3>
          <p data-testid="rider-masked-contact-disclosure" className="mt-1 text-xs text-[#6c655c]">
            {RIDER_MASKED_CONTACT_DISCLOSURE}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="rider-chat-open"
            disabled={!token || !open || loadingThread}
            onClick={() => void loadThread()}
            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-3 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <MessageSquare size={13} aria-hidden />
            {loadingThread ? 'Loading chat…' : chatVisible ? 'Refresh chat' : 'Open masked chat'}
          </button>
          <button
            type="button"
            data-testid="rider-call-masked"
            disabled={!token || !open || calling}
            onClick={() => void createCall()}
            className="inline-flex items-center gap-1 rounded-xl bg-[#1f6b3a] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-45"
          >
            <Phone size={13} aria-hidden />
            {calling ? 'Creating masked call…' : 'Call customer (masked)'}
          </button>
        </div>
      </div>

      {!open ? (
        <p data-testid="rider-comm-closed" className="mt-3 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-xs text-[#7a5714]">
          Masked chat and call sessions are available only while this delivery job is active.
        </p>
      ) : null}

      {notice ? (
        <p
          role="status"
          data-testid="rider-comm-notice"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
        >
          <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{notice}</span>
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          data-testid="rider-comm-error"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      {callSession ? (
        <div
          data-testid="rider-call-session"
          data-dev-mode={callSession.devMode ? 'true' : 'false'}
          data-provider={callSession.provider ?? ''}
          className="mt-3 rounded-xl border border-[#c8d7ef] bg-[#eef4fc] p-3 text-xs text-[#274c7a]"
        >
          <p className="font-bold">
            Masked relay number:{' '}
            <span data-testid="rider-call-masked-number">{callSession.maskedNumber}</span>
          </p>
          <p className="mt-1">
            Session {callSession.callSessionId} · purpose {callSession.purpose ?? 'pickup'} · expires{' '}
            {callSession.expiresAt}
          </p>
          {callSession.devMode ? (
            <p className="mt-1 font-semibold">
              Dev placeholder relay number — not dialable and not a live call provider.
            </p>
          ) : dialHref ? (
            <a
              data-testid="rider-call-dial-link"
              href={dialHref}
              className="mt-2 inline-flex items-center gap-1 rounded-lg bg-[#274c7a] px-3 py-1.5 font-bold text-white"
            >
              <Phone size={12} aria-hidden /> Dial masked relay
            </a>
          ) : null}
        </div>
      ) : null}

      {chatVisible ? (
        <div data-testid="rider-chat-thread" className="mt-3 rounded-xl border border-[#e5e2dc] p-3">
          {loadingThread ? (
            <p data-testid="rider-chat-loading" className="text-xs text-[#6c655c]">
              Loading masked chat…
            </p>
          ) : messages.length === 0 ? (
            <p data-testid="rider-chat-empty" className="text-xs text-[#6c655c]">
              No messages yet. Send a masked message to the customer.
            </p>
          ) : (
            <ul data-testid="rider-chat-messages" className="space-y-2">
              {messages.map((message, index) => (
                <li
                  key={message.messageId ?? `${index}-${message.createdAt ?? 'msg'}`}
                  data-testid="rider-chat-message"
                  data-sender-role={message.senderRole ?? 'system'}
                  className="rounded-lg border border-[#efece6] bg-[#faf9f6] px-2.5 py-2 text-xs"
                >
                  <p className="font-semibold text-[#555]">
                    {riderChatSenderLabel(message.senderRole)}
                    {message.quickReply ? (
                      <span className="ml-1 font-normal text-[#837b6f]">· {message.quickReply}</span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-[#1f1f1f]">{message.text}</p>
                  {message.createdAt ? (
                    <p className="mt-0.5 text-[10px] text-[#837b6f]">{message.createdAt}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          <form
            data-testid="rider-chat-form"
            className="mt-3 space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              void sendMessage();
            }}
          >
            <label className="block text-xs font-semibold text-[#555]">
              Message customer (masked)
              <textarea
                aria-label="Masked chat message"
                data-testid="rider-chat-input"
                value={text}
                onChange={(event) => setText(event.target.value)}
                maxLength={1000}
                rows={2}
                disabled={!open || sending}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm disabled:opacity-50"
                placeholder="Type a message (max 1000 chars)"
              />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REPLIES.map((label) => (
                <button
                  key={label}
                  type="button"
                  data-testid="rider-quick-reply"
                  disabled={!open || sending}
                  onClick={() => setQuickReply((current) => (current === label ? '' : label))}
                  aria-pressed={quickReply === label}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45 ${
                    quickReply === label
                      ? 'border-[#1f6b3a] bg-[#1f6b3a] text-white'
                      : 'border-[#e5e2dc] bg-white text-[#555]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="submit"
              data-testid="rider-chat-send"
              disabled={!token || !open || sending || !text.trim()}
              className="rounded-xl bg-[#1f6b3a] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
            >
              {sending ? 'Sending…' : 'Send masked message'}
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
