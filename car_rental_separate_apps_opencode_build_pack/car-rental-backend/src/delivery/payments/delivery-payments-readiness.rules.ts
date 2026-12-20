import { isDeliveryCodEnabled } from '../cod/cod.rules';
import { resolveUpiQrAdapter } from '../cod/upi-qr.adapter';
import { resolveRiderPayoutAdapter } from '../finance/rider-payout.adapter';
import { createDeliveryProviders } from '../providers/delivery-provider-config';

/**
 * Delivery payments/finance readiness rules (Chunk 8.1).
 *
 * Pure/env-only checks and invoice reconciliation math. Never fabricates
 * credentials, finance/GST approvals or live sandbox evidence: missing
 * external references are reported as blockers and `liveReady` stays false
 * until payment, payout, COD (when enabled), finance reconciliation, finance
 * sign-off and GST approval checks all pass.
 */

function roundMoney(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return NaN;
  return Math.round((numeric + Number.EPSILON) * 100) / 100;
}

function looksPlaceholder(value: unknown): boolean {
  const text = String(value ?? '').trim().toLowerCase();
  return (
    !text ||
    text === 'pending' ||
    text === 'tbd' ||
    text === 'none' ||
    text === 'n/a' ||
    text.includes('change-me') ||
    text.includes('change_me') ||
    text.includes('placeholder')
  );
}

function validRef(value: unknown): boolean {
  return !looksPlaceholder(value);
}

export interface GstInvoiceCheckInput {
  invoiceId?: string;
  invoiceNumber?: string;
  currency?: string;
  baseAmount?: number;
  gstPct?: number;
  taxAmount?: number;
  totalAmount?: number;
}

export interface GstInvoiceMismatch {
  invoiceId: string;
  reasons: string[];
}

export interface GstReconciliationResult {
  invoicesChecked: number;
  matchedCount: number;
  mismatchCount: number;
  totalBaseAmount: number;
  totalTaxAmount: number;
  totalInvoiceAmount: number;
  mismatches: GstInvoiceMismatch[];
}

/**
 * Verifies GST math on invoice snapshots: tax = round(base * gstPct / 100),
 * total = round(base + expected tax), INR only, non-negative amounts and
 * gstPct within 0..100. Duplicate invoice numbers/ids are outside this pure
 * per-row audit and are enforced by DB unique indexes.
 */
export function reconcileGstInvoices(invoices: GstInvoiceCheckInput[]): GstReconciliationResult {
  const rows = Array.isArray(invoices) ? invoices : [];
  const mismatches: GstInvoiceMismatch[] = [];
  let totalBaseAmount = 0;
  let totalTaxAmount = 0;
  let totalInvoiceAmount = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] || {};
    const invoiceId = String(row.invoiceId || row.invoiceNumber || `row_${index + 1}`);
    const reasons: string[] = [];
    const currency = String(row.currency ?? 'INR').trim().toUpperCase();
    if (currency !== 'INR') reasons.push('CURRENCY_NOT_INR');
    const base = roundMoney(row.baseAmount);
    const gstPctRaw = Number(row.gstPct);
    const tax = roundMoney(row.taxAmount);
    const total = roundMoney(row.totalAmount);
    if (!Number.isFinite(base) || base < 0) reasons.push('BASE_AMOUNT_INVALID');
    if (!Number.isFinite(gstPctRaw) || gstPctRaw < 0 || gstPctRaw > 100) reasons.push('GST_PCT_INVALID');
    if (!Number.isFinite(tax) || tax < 0) reasons.push('TAX_AMOUNT_INVALID');
    if (!Number.isFinite(total) || total < 0) reasons.push('TOTAL_AMOUNT_INVALID');
    let expectedTax = NaN;
    let expectedTotal = NaN;
    if (Number.isFinite(base) && base >= 0 && Number.isFinite(gstPctRaw) && gstPctRaw >= 0 && gstPctRaw <= 100) {
      expectedTax = roundMoney((base * gstPctRaw) / 100);
      expectedTotal = roundMoney(base + expectedTax);
      if (Number.isFinite(tax) && Math.abs(tax - expectedTax) >= 0.005) reasons.push('TAX_MISMATCH');
      if (Number.isFinite(total) && Math.abs(total - expectedTotal) >= 0.005) reasons.push('TOTAL_MISMATCH');
    }
    if (reasons.length) {
      mismatches.push({ invoiceId, reasons });
      continue;
    }
    totalBaseAmount = roundMoney(totalBaseAmount + base);
    totalTaxAmount = roundMoney(totalTaxAmount + tax);
    totalInvoiceAmount = roundMoney(totalInvoiceAmount + total);
  }
  return {
    invoicesChecked: rows.length,
    matchedCount: rows.length - mismatches.length,
    mismatchCount: mismatches.length,
    totalBaseAmount,
    totalTaxAmount,
    totalInvoiceAmount,
    mismatches,
  };
}

export interface DeliveryPaymentsReadinessCheck {
  id: string;
  ok: boolean;
  required: boolean;
  detail: string;
  missingEnv?: string[];
}

export interface DeliveryPaymentsReadinessReport {
  checkedAt: string;
  production: boolean;
  ok: boolean;
  liveReady: boolean;
  deliveryEnabled: boolean;
  codEnabled: boolean;
  checks: DeliveryPaymentsReadinessCheck[];
  blockers: string[];
  warnings: string[];
  externalEvidence: {
    financeSignoff: boolean;
    gstApproval: boolean;
    financeReconciliation: boolean;
    escrowPolicy: boolean;
    refundPolicy: boolean;
    codRemittanceOwner: boolean;
  };
  gst: GstReconciliationResult;
  note: string;
}

export interface DeliveryPaymentsReadinessInput {
  env?: NodeJS.ProcessEnv;
  now?: Date;
  gstInvoices?: GstInvoiceCheckInput[];
}

export function buildDeliveryPaymentsReadiness(
  input: DeliveryPaymentsReadinessInput = {},
): DeliveryPaymentsReadinessReport {
  const env = input.env ?? process.env;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const production = String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
  const bundle = createDeliveryProviders(env);
  const deliveryEnabled = bundle.flags.deliveryEnabled;
  const codEnabled = isDeliveryCodEnabled(env);
  const paymentStatus = bundle.statuses.find((status) => status.key === 'payment');
  const paymentReady = Boolean(paymentStatus?.ready);
  const paymentLive = Boolean(paymentStatus?.live && paymentStatus?.mode === 'live');
  const paymentDetail = paymentStatus
    ? `selected=${paymentStatus.selected}; mode=${paymentStatus.mode}; provider=${paymentStatus.providerName}; ready=${paymentStatus.ready}; live=${paymentStatus.live}; reason=${paymentStatus.reason || 'none'}`
    : 'payment provider status missing';
  const checks: DeliveryPaymentsReadinessCheck[] = [];

  checks.push({
    id: 'delivery_enabled',
    ok: deliveryEnabled,
    required: production,
    detail: deliveryEnabled ? 'DELIVERY_ENABLED=true' : 'DELIVERY_ENABLED is false',
  });
  checks.push({
    id: 'payment_provider',
    ok: production ? paymentReady && paymentLive : paymentReady,
    required: production,
    detail: paymentDetail,
    ...(paymentStatus?.missingEnv?.length ? { missingEnv: [...paymentStatus.missingEnv] } : {}),
  });

  const webhookSecretConfigured = validRef(env?.RAZORPAY_WEBHOOK_SECRET);
  checks.push({
    id: 'payment_webhook_secret',
    ok: production ? webhookSecretConfigured && paymentReady && paymentLive : webhookSecretConfigured || bundle.payment.devMode,
    required: production,
    detail: webhookSecretConfigured
      ? 'RAZORPAY_WEBHOOK_SECRET configured (non-placeholder)'
      : 'RAZORPAY_WEBHOOK_SECRET missing/placeholder',
    ...(!webhookSecretConfigured ? { missingEnv: ['RAZORPAY_WEBHOOK_SECRET'] } : {}),
  });

  const refundCapable =
    paymentReady && typeof (bundle.payment as any).createRefund === 'function' && (!production || paymentLive);
  checks.push({
    id: 'refund_capability',
    ok: refundCapable,
    required: production,
    detail: refundCapable
      ? 'payment adapter supports refunds (verified webhook capture still required for settlement)'
      : 'payment adapter does not have a live refund-capable provider',
  });

  const upiAdapter = resolveUpiQrAdapter(env);
  const upiReady = Boolean(
    (upiAdapter as any).live === true || (!production && (upiAdapter as any).devMode === true),
  );
  if (codEnabled) {
    checks.push({
      id: 'cod_upi_qr_provider',
      ok: upiReady && (production ? (upiAdapter as any).live === true : true),
      required: production,
      detail: `DELIVERY_UPI_QR_PROVIDER=${String(env?.DELIVERY_UPI_QR_PROVIDER || 'dev').trim().toLowerCase()}; adapter=${upiAdapter.name}; live=${Boolean((upiAdapter as any).live)}; devMode=${Boolean((upiAdapter as any).devMode)}`,
    });
    const owner = String(env?.DELIVERY_COD_REMITTANCE_OWNER || '').trim();
    checks.push({
      id: 'cod_remittance_owner',
      ok: validRef(owner),
      required: production,
      detail: validRef(owner)
        ? 'DELIVERY_COD_REMITTANCE_OWNER supplied (owner still requires sign-off)'
        : 'DELIVERY_COD_REMITTANCE_OWNER missing/placeholder',
      ...(!validRef(owner) ? { missingEnv: ['DELIVERY_COD_REMITTANCE_OWNER'] } : {}),
    });
  } else {
    checks.push({
      id: 'cod_upi_qr_provider',
      ok: true,
      required: false,
      detail: 'COD disabled (DELIVERY_COD_ENABLED=false, D7 default); UPI QR/payout unchanged',
    });
    checks.push({
      id: 'cod_remittance_owner',
      ok: true,
      required: false,
      detail: 'COD disabled; remittance owner not required until COD is enabled',
    });
  }

  const payoutAdapter = resolveRiderPayoutAdapter(env);
  const payoutLive = Boolean((payoutAdapter as any).live === true);
  checks.push({
    id: 'payout_provider',
    ok: payoutLive,
    required: production,
    detail: `DELIVERY_PAYOUT_PROVIDER=${String(env?.DELIVERY_PAYOUT_PROVIDER || 'dev').trim().toLowerCase()}; adapter=${payoutAdapter.name}; live=${payoutLive}; devMode=${Boolean((payoutAdapter as any).devMode)}${(payoutAdapter as any).reason ? `; reason=${String((payoutAdapter as any).reason)}` : ''}`,
  });

  const financeSignoffRef = String(env?.DELIVERY_FINANCE_SIGNOFF_REF || '').trim();
  const gstApprovalRef = String(env?.DELIVERY_GST_APPROVAL_REF || '').trim();
  const financeReconRef = String(env?.DELIVERY_FINANCE_RECON_REF || '').trim();
  const escrowPolicyRef = String(env?.DELIVERY_ESCROW_POLICY_REF || '').trim();
  const refundPolicyRef = String(env?.DELIVERY_REFUND_POLICY_REF || '').trim();
  const codOwner = String(env?.DELIVERY_COD_REMITTANCE_OWNER || '').trim();
  checks.push({
    id: 'finance_signoff',
    ok: validRef(financeSignoffRef),
    required: production,
    detail: validRef(financeSignoffRef)
      ? 'DELIVERY_FINANCE_SIGNOFF_REF supplied (reference only; owner approval must be verified by Finance)'
      : 'DELIVERY_FINANCE_SIGNOFF_REF missing/placeholder',
    ...(!validRef(financeSignoffRef) ? { missingEnv: ['DELIVERY_FINANCE_SIGNOFF_REF'] } : {}),
  });
  checks.push({
    id: 'finance_reconciliation',
    ok: validRef(financeReconRef),
    required: production,
    detail: validRef(financeReconRef)
      ? 'DELIVERY_FINANCE_RECON_REF supplied (reference only; scheduled reconciliation evidence still to be attached)'
      : 'DELIVERY_FINANCE_RECON_REF missing/placeholder',
    ...(!validRef(financeReconRef) ? { missingEnv: ['DELIVERY_FINANCE_RECON_REF'] } : {}),
  });
  checks.push({
    id: 'gst_approval',
    ok: validRef(gstApprovalRef),
    required: production,
    detail: validRef(gstApprovalRef)
      ? 'DELIVERY_GST_APPROVAL_REF supplied (reference only; GST approval must be verified by Finance/Tax)'
      : 'DELIVERY_GST_APPROVAL_REF missing/placeholder',
    ...(!validRef(gstApprovalRef) ? { missingEnv: ['DELIVERY_GST_APPROVAL_REF'] } : {}),
  });

  checks.push({
    id: 'escrow_policy',
    ok: validRef(escrowPolicyRef),
    required: production,
    detail: validRef(escrowPolicyRef)
      ? 'DELIVERY_ESCROW_POLICY_REF supplied (reference only; escrow/reserve policy sign-off must be verified by Finance/Legal)'
      : 'DELIVERY_ESCROW_POLICY_REF missing/placeholder',
    ...(!validRef(escrowPolicyRef) ? { missingEnv: ['DELIVERY_ESCROW_POLICY_REF'] } : {}),
  });
  checks.push({
    id: 'refund_policy',
    ok: validRef(refundPolicyRef),
    required: production,
    detail: validRef(refundPolicyRef)
      ? 'DELIVERY_REFUND_POLICY_REF supplied (reference only; refund/dispute auto-refund policy sign-off must be verified by Finance/Legal)'
      : 'DELIVERY_REFUND_POLICY_REF missing/placeholder',
    ...(!validRef(refundPolicyRef) ? { missingEnv: ['DELIVERY_REFUND_POLICY_REF'] } : {}),
  });

  const gstEvaluated = Array.isArray(input.gstInvoices);
  const gst = reconcileGstInvoices(input.gstInvoices ?? []);
  checks.push({
    id: 'gst_invoice_integrity',
    ok: gstEvaluated ? gst.mismatchCount === 0 : true,
    required: gstEvaluated && production,
    detail: gstEvaluated
      ? `${gst.matchedCount}/${gst.invoicesChecked} invoices matched; mismatches=${gst.mismatchCount}`
      : 'no invoice sample supplied to env-only readiness check (run GST reconciliation against invoice rows separately)',
  });

  const blockers = checks
    .filter((check) => check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const warnings = checks
    .filter((check) => !check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const allChecksOk = checks.every((check) => check.ok);
  return {
    checkedAt: now.toISOString(),
    production,
    ok: blockers.length === 0,
    liveReady: paymentLive && allChecksOk,
    deliveryEnabled,
    codEnabled,
    checks,
    blockers,
    warnings,
    externalEvidence: {
      financeSignoff: validRef(financeSignoffRef),
      gstApproval: validRef(gstApprovalRef),
      financeReconciliation: validRef(financeReconRef),
      escrowPolicy: validRef(escrowPolicyRef),
      refundPolicy: validRef(refundPolicyRef),
      codRemittanceOwner: validRef(codOwner),
    },
    gst,
    note: 'This report checks code/env readiness and optional invoice math only. It is not finance/GST/escrow/refund-policy sign-off or live sandbox evidence; owner references and real provider smoke/sandbox tests must still be attached. Razorpay test-mode keys are permitted only outside production and never count as live readiness.',
  };
}
