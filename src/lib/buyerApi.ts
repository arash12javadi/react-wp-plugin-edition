import { callLink } from './licenseLinkApi';

/**
 * Plugins → My Purchases as the buyer on react-wp.com (20261128): the account's purchases with their refunds and conversations,
 * messages to a seller, and refund requests. Every call is `POST /api/admin/license-link/buyer` (platform owner only), which passes
 * the action to react-wp.com over this site's account link; react-wp.com checks that each purchase, thread and request belongs to
 * the account that connected this site.
 */

export interface BuyerOrder {
  id: string;
  plugin_id: string;
  plugin_title: string;
  plugin_slug: string;
  amount: number;
  currency: string;
  gateway: string;
  status: string;
  refunded_amount: number;
  created_at: string;
  within_refund_window: boolean;
}

export interface BuyerDeveloperPurchase {
  id: string;
  plugin_id: string;
  slug: string;
  title: string;
  seller_domain: string;
  source: 'webhook' | 'claim';
  amount: number;
  currency: string;
  status: string;
  refunded_amount: number;
  created_at: string;
  within_refund_window: boolean;
  /** The developer's own refund terms (react-wp.com sends them; an older one does not, which reads as 28 days with refunds on). */
  refund_mode?: 'automatic' | 'review' | 'none';
  refund_days?: number;
}

export interface BuyerRefundRequest {
  id: string;
  transaction_id: string;
  plugin_id: string;
  amount: number;
  currency: string;
  reason: string;
  seller_note: string;
  owner_note: string;
  status: string;
  automatic?: boolean;
  created_at: string;
}

export interface BuyerTicket {
  id: string;
  plugin_id: string;
  kind: 'presale' | 'support' | 'refund';
  subject: string;
  status: string;
  external_purchase_id: string | null;
  refund_status: string;
  decision_reason: string;
  last_message_at: string;
  plugin_title?: string;
  plugin_slug?: string;
  seller_name?: string;
}

export interface BuyerOverview {
  orders: BuyerOrder[];
  developer: BuyerDeveloperPurchase[];
  refunds: BuyerRefundRequest[];
  tickets: BuyerTicket[];
}

export interface BuyerThread {
  ticket: BuyerTicket;
  messages: Array<{ id: string; author_role: 'buyer' | 'seller' | 'owner' | 'system'; body: string; created_at: string }>;
}

async function buyerCall<T>(action: string, fields: Record<string, unknown> = {}): Promise<T> {
  const { status, answer } = await callLink('/buyer', 'POST', { action, ...fields });
  const body = answer as unknown as T & { error?: string };
  if (status < 200 || status >= 300) throw new Error(body?.error || 'react-wp.com could not be reached. Try again in a moment.');
  return body;
}

export const loadBuyerOverview = () => buyerCall<BuyerOverview>('purchases');
export const openBuyerTicket = (input: { kind: 'support' | 'presale' | 'refund'; plugin_id?: string; purchase_id?: string; subject?: string; message: string }) =>
  buyerCall<{ ticket: BuyerTicket }>('ticket-open', input);
export const loadBuyerThread = (ticketId: string) => buyerCall<BuyerThread>('ticket-thread', { ticket_id: ticketId });
export const replyBuyerTicket = (ticketId: string, message: string) => buyerCall<unknown>('ticket-reply', { ticket_id: ticketId, message });
export const escalateBuyerTicket = (ticketId: string, statement: string) => buyerCall<unknown>('ticket-escalate', { ticket_id: ticketId, statement });
export const requestOrderRefund = (transactionId: string, reason: string) =>
  buyerCall<{ request: BuyerRefundRequest; automatic?: boolean; sent?: boolean }>('refund-request', { transaction_id: transactionId, reason });
export const cancelOrderRefund = (requestId: string) => buyerCall<unknown>('refund-cancel', { request_id: requestId });
export const escalateOrderRefund = (requestId: string, note: string) => buyerCall<unknown>('refund-escalate', { request_id: requestId, note });

/** Refund statuses as a buyer reads them. */
export const REFUND_TEXT: Record<string, string> = {
  requested: 'Refund requested: waiting for the seller',
  approved: 'Refund approved',
  processing: 'Refund being sent',
  refunded: 'Refunded',
  declined: 'Refund declined by the seller',
  escalated: 'With the marketplace owner for a decision',
  ruled_buyer: 'Decided for you: the seller must refund you',
  ruled_seller: 'Decided for the seller: no refund',
  cancelled: 'Refund request withdrawn',
  failed: 'Refund could not be sent: the marketplace owner will send it',
  closed: 'Refund request closed',
};

/** A refund that is still going: the buyer cannot open a second one. */
export const REFUND_OPEN = ['requested', 'declined', 'escalated', 'approved', 'processing', 'ruled_buyer'];
