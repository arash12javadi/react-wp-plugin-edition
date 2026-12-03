import { useState } from 'react';
import {
  REFUND_OPEN, REFUND_TEXT, cancelOrderRefund, escalateBuyerTicket, escalateOrderRefund, loadBuyerThread, openBuyerTicket, replyBuyerTicket,
  requestOrderRefund,
  type BuyerOverview, type BuyerThread,
} from '../lib/buyerApi';
import styles from './MyPurchases.module.css';

/**
 * Under one purchase on Plugins → My Purchases: write to the seller, ask for a refund, and follow both, as the buyer on
 * react-wp.com (`src/lib/buyerApi.ts`). A plugin sold by react-wp.com (or by a developer through it) is refunded through its order;
 * a plugin bought on a developer's own shop through a refund conversation that the developer carries out. Within 28 days of the
 * payment a refund needs no reason and is not argued about; after that the seller answers, and the buyer may ask react-wp.com to
 * decide. Nothing here is shown for a purchase react-wp.com does not know about (a key typed in by hand).
 */
export default function PurchaseHelp({ pluginId, name, overview, onChanged }: {
  pluginId: string;
  name: string;
  overview: BuyerOverview;
  onChanged: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'' | 'message' | 'refund' | 'escalate'>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [thread, setThread] = useState<BuyerThread | null>(null);
  const [reply, setReply] = useState('');

  const developer = overview.developer.find((row) => row.slug === pluginId) || null;
  const order = overview.orders.find((row) => row.plugin_slug === pluginId && row.status === 'paid') || null;
  if (!developer && !order) return null;

  const marketplaceId = developer?.plugin_id || order?.plugin_id || '';
  const tickets = overview.tickets.filter((row) => row.plugin_id === marketplaceId || row.plugin_slug === pluginId);
  const refundTicket = developer
    ? tickets.find((row) => row.kind === 'refund' && row.external_purchase_id === developer.id && REFUND_OPEN.includes(row.refund_status)) || null
    : null;
  const refundRequest = order
    ? overview.refunds.find((row) => row.transaction_id === order.id && REFUND_OPEN.includes(row.status)) || null
    : null;
  const refundStatus = refundTicket?.refund_status || refundRequest?.status || '';
  const windowDays = developer?.refund_days || 28;
  // A developer who sells without refunds, or refunds on request only inside a period that has passed, is not asked: the message button stays.
  const sellerRefunds = !developer || developer.refund_mode !== 'none';
  const canRefund = !refundStatus && sellerRefunds && (developer ? developer.status === 'active' : Boolean(order));
  const withinWindow = developer ? developer.within_refund_window : Boolean(order?.within_refund_window);
  const canEscalate = refundStatus === 'declined' || (!withinWindow && refundStatus === 'requested');
  const seller = developer?.seller_domain || 'the seller';

  const run = async (action: () => Promise<string>, fallback: string) => {
    setBusy(true);
    setNote(null);
    try {
      setNote({ ok: true, text: await action() });
      setMode('');
      setText('');
      await onChanged();
    } catch (failure) {
      setNote({ ok: false, text: failure instanceof Error ? failure.message : fallback });
    } finally {
      setBusy(false);
    }
  };

  const sendMessage = () => run(async () => {
    await openBuyerTicket({ kind: 'support', plugin_id: marketplaceId, subject: `About ${name}`, message: text.trim() });
    return `Sent to ${seller}. Their answer appears below and on react-wp.com under My purchases.`;
  }, 'The message could not be sent.');

  const askRefund = () => {
    if (!window.confirm(`Ask for a refund of ${name}? When it is refunded, its licence ends and the plugin is switched off on your sites.`)) return;
    void run(async () => {
      if (developer) {
        await openBuyerTicket({ kind: 'refund', purchase_id: developer.id, message: text.trim() });
        return withinWindow
          ? `Within ${windowDays} days the refund is owed to you: ${seller} has been told to send it back to how you paid.`
          : `Your request was sent to ${seller}. If they decline, you can ask react-wp.com to decide.`;
      }
      const answer = await requestOrderRefund(order!.id, text.trim());
      if (answer.automatic) {
        return answer.sent === false
          ? 'Refund approved (within 28 days). The marketplace owner sends it back to how you paid.'
          : 'Refund approved and sent (within 28 days). It reaches your account in a few days.';
      }
      return 'Your request was sent to the seller. If they decline, you can ask react-wp.com to decide.';
    }, 'The refund could not be requested.');
  };

  const escalate = () => run(async () => {
    if (refundTicket) await escalateBuyerTicket(refundTicket.id, text.trim());
    else if (refundRequest) await escalateOrderRefund(refundRequest.id, text.trim());
    return 'The marketplace owner will read the conversation and decide. Their decision is final.';
  }, 'The request could not be sent to the marketplace owner.');

  const withdraw = () => {
    if (!refundRequest || !window.confirm('Withdraw your refund request?')) return;
    void run(async () => { await cancelOrderRefund(refundRequest.id); return 'Refund request withdrawn.'; }, 'The request could not be withdrawn.');
  };

  const openThread = async (ticketId: string) => {
    setNote(null);
    try {
      setThread(await loadBuyerThread(ticketId));
    } catch (failure) {
      setNote({ ok: false, text: failure instanceof Error ? failure.message : 'The conversation could not be opened.' });
    }
  };

  const sendReply = async () => {
    if (!thread || !reply.trim()) return;
    setBusy(true);
    try {
      await replyBuyerTicket(thread.ticket.id, reply.trim());
      setReply('');
      setThread(await loadBuyerThread(thread.ticket.id));
      await onChanged();
    } catch (failure) {
      setNote({ ok: false, text: failure instanceof Error ? failure.message : 'The reply could not be sent.' });
    } finally {
      setBusy(false);
    }
  };

  const minimum = mode === 'refund' ? (withinWindow ? 0 : 10) : 10;
  const formLabel = mode === 'message' ? `Message to ${seller}` : mode === 'refund' ? 'Why do you want a refund?' : 'Why should react-wp.com decide for you?';

  return (
    <div className={styles.help}>
      {refundStatus && <p className={styles.muted} role="status">{REFUND_TEXT[refundStatus] || `Refund: ${refundStatus}`}</p>}
      <div className={styles.rowActions}>
        <button type="button" className={styles.secondary} disabled={busy} aria-expanded={mode === 'message'}
          onClick={() => { setMode(mode === 'message' ? '' : 'message'); setNote(null); }}>
          Message the seller
        </button>
        {canRefund && (
          <button type="button" className={styles.secondary} disabled={busy} aria-expanded={mode === 'refund'}
            onClick={() => { setMode(mode === 'refund' ? '' : 'refund'); setNote(null); }}>
            Ask for a refund
          </button>
        )}
        {canEscalate && (
          <button type="button" className={styles.secondary} disabled={busy} aria-expanded={mode === 'escalate'}
            onClick={() => { setMode(mode === 'escalate' ? '' : 'escalate'); setNote(null); }}>
            Ask react-wp.com to decide
          </button>
        )}
        {refundRequest?.status === 'requested' && (
          <button type="button" className={styles.secondary} disabled={busy} onClick={withdraw}>Withdraw refund request</button>
        )}
      </div>

      {mode && (
        <div className={styles.helpForm}>
          <label htmlFor={`help-${pluginId}`} className={styles.muted}>{formLabel}</label>
          {mode === 'refund' && (
            <p className={styles.muted}>
              {withinWindow
                ? `Within ${windowDays} days of the purchase you get your money back without discussion: a reason is optional.`
                : `More than ${windowDays} days have passed: say why (at least 10 characters). The seller answers; if they decline, react-wp.com can decide.`}
            </p>
          )}
          <textarea id={`help-${pluginId}`} className={styles.textarea} rows={4} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} />
          <div className={styles.rowActions}>
            <button type="button" className={styles.primary} disabled={busy || text.trim().length < minimum}
              onClick={() => void (mode === 'message' ? sendMessage() : mode === 'refund' ? askRefund() : escalate())}>
              {busy ? 'Sending…' : mode === 'refund' ? 'Ask for a refund' : 'Send'}
            </button>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setMode(''); setText(''); }}>Cancel</button>
          </div>
        </div>
      )}

      {note?.text && <p className={note.ok ? styles.notice : styles.error} role="status">{note.text}</p>}

      {tickets.length > 0 && (
        <details className={styles.helpThreads}>
          <summary>Conversations with the seller ({tickets.length})</summary>
          <ul className={styles.list}>
            {tickets.map((ticket) => (
              <li key={ticket.id} className={styles.row}>
                <div className={styles.rowMain}>
                  <span className={styles.title}>{ticket.subject}</span>
                  <span className={styles.muted}>
                    {ticket.status === 'answered' ? 'New answer' : ticket.status}
                    {ticket.kind === 'refund' && ticket.refund_status ? ` · ${REFUND_TEXT[ticket.refund_status] || ticket.refund_status}` : ''}
                  </span>
                </div>
                <div className={styles.rowActions}>
                  <button type="button" className={styles.secondary} onClick={() => void openThread(ticket.id)}>Open</button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}

      {thread && (
        <div className={styles.helpForm} role="region" aria-label={`Conversation: ${thread.ticket.subject}`}>
          <p className={styles.title}>{thread.ticket.subject}</p>
          <ul className={styles.thread}>
            {thread.messages.map((message) => (
              <li key={message.id} className={message.author_role === 'buyer' ? styles.mine : styles.theirs}>
                <span className={styles.muted}>
                  {message.author_role === 'buyer' ? 'You' : message.author_role === 'seller' ? 'Seller' : message.author_role === 'owner' ? 'react-wp.com' : 'Note'}
                  {' · '}{new Date(message.created_at).toLocaleString()}
                </span>
                <span className={styles.messageBody}>{message.body}</span>
              </li>
            ))}
          </ul>
          {thread.ticket.status !== 'closed' && (
            <>
              <label htmlFor={`reply-${thread.ticket.id}`} className={styles.muted}>Your reply</label>
              <textarea id={`reply-${thread.ticket.id}`} className={styles.textarea} rows={3} maxLength={4000} value={reply} onChange={(event) => setReply(event.target.value)} />
            </>
          )}
          <div className={styles.rowActions}>
            {thread.ticket.status !== 'closed' && (
              <button type="button" className={styles.primary} disabled={busy || !reply.trim()} onClick={() => void sendReply()}>
                {busy ? 'Sending…' : 'Reply'}
              </button>
            )}
            <button type="button" className={styles.secondary} onClick={() => { setThread(null); setReply(''); }}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
