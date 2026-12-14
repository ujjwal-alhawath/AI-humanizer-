import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env.js';
import type { BillingInterval, PaidPlanId } from '../../config/plans.js';
import { logger } from '../../utils/logger.js';

export interface OutboundEmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export interface EmailSendResult {
  readonly ok: boolean;
  readonly error?: string;
}

export interface EmailSender {
  send(message: OutboundEmailMessage): Promise<void>;
}

export interface PaymentEmailRuntimeConfig {
  readonly appBaseUrl: string;
  readonly adminEmail: string | undefined;
  readonly supportEmail: string | undefined;
  readonly smtp: {
    readonly host: string;
    readonly port: number;
    readonly secure: boolean;
    readonly user: string | undefined;
    readonly pass: string | undefined;
    readonly from: string | undefined;
    readonly configured: boolean;
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInrAmount(amountPaise: number): string {
  const rupees = Math.round(amountPaise / 100);
  return `₹${rupees.toLocaleString('en-IN')}`;
}

function formatUtcDateTime(date: Date): string {
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function sanitizeEmailError(error: unknown): string {
  if (error instanceof Error) {
    return error.message.replace(/[\r\n]+/g, ' ').slice(0, 240);
  }
  return 'Unknown SMTP delivery error';
}

export function createSmtpEmailSender(
  smtpConfig: PaymentEmailRuntimeConfig['smtp'] = env.smtp,
): EmailSender {
  let cachedTransport: Transporter | null = null;

  return {
    async send(message) {
      if (!smtpConfig.configured || !smtpConfig.user || !smtpConfig.pass || !smtpConfig.from) {
        throw new Error('Gmail SMTP notification credentials are not configured.');
      }

      if (!cachedTransport) {
        cachedTransport = nodemailer.createTransport({
          host: smtpConfig.host,
          port: smtpConfig.port,
          secure: smtpConfig.secure,
          auth: {
            user: smtpConfig.user,
            pass: smtpConfig.pass,
          },
        });
      }

      await cachedTransport.sendMail({
        from: smtpConfig.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    },
  };
}

export interface PaymentRequestEmailContext {
  readonly requestId: string;
  readonly customerEmail: string;
  readonly customerName: string;
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly amountPaise: number;
  readonly monthlyWordAllowance: number;
  readonly transactionId: string;
  readonly paymentDate: Date;
  readonly submittedAt: Date;
  readonly activatedStartAt?: Date | null;
  readonly activatedExpiresAt?: Date | null;
  readonly rejectionReason?: string | null;
}

export function createPaymentEmailService(overrides?: {
  readonly config?: PaymentEmailRuntimeConfig;
  readonly sender?: EmailSender;
}) {
  const config: PaymentEmailRuntimeConfig = overrides?.config ?? {
    appBaseUrl: env.appBaseUrl,
    adminEmail: env.admin.email,
    supportEmail: env.admin.supportEmail,
    smtp: env.smtp,
  };
  const sender = overrides?.sender ?? createSmtpEmailSender(config.smtp);

  async function trySend(kind: string, message: OutboundEmailMessage): Promise<EmailSendResult> {
    if (!config.smtp.configured) {
      const reason = 'SMTP credentials are not configured on the backend.';
      logger.warn('Skipping email notification because SMTP is unconfigured', { kind });
      return { ok: false, error: reason };
    }

    try {
      await sender.send(message);
      return { ok: true };
    } catch (error) {
      const sanitized = sanitizeEmailError(error);
      logger.error('Failed to deliver email notification', {
        kind,
        error: sanitized,
      });
      return { ok: false, error: sanitized };
    }
  }

  async function sendAdminPaymentSubmittedAlert(
    ctx: PaymentRequestEmailContext,
  ): Promise<EmailSendResult> {
    if (!config.adminEmail) {
      const reason = 'ADMIN_EMAIL is not configured on the backend.';
      logger.warn('Skipping admin payment notification because ADMIN_EMAIL is missing');
      return { ok: false, error: reason };
    }

    const planLabel = ctx.plan === 'pro' ? 'Pro' : 'Premium';
    const intervalLabel = ctx.billingInterval === 'yearly' ? 'Yearly' : 'Monthly';
    const amountLabel = formatInrAmount(ctx.amountPaise);
    const adminReviewUrl = `${config.appBaseUrl}/admin?requestId=${encodeURIComponent(ctx.requestId)}`;

    return trySend('admin_payment_submitted', {
      to: config.adminEmail,
      subject: `[Humanize AI] New Payment Request: ${planLabel} (${intervalLabel}) - ${amountLabel}`,
      text: [
        'A customer submitted a manual payment verification request.',
        '',
        `Customer Email: ${ctx.customerEmail}`,
        `Plan: ${planLabel}`,
        `Duration: ${intervalLabel}`,
        `Amount: ${amountLabel}`,
        `Transaction ID: ${ctx.transactionId}`,
        `Payment Date: ${formatUtcDate(ctx.paymentDate)}`,
        `Submitted At: ${formatUtcDateTime(ctx.submittedAt)}`,
        '',
        `Review in Admin Dashboard: ${adminReviewUrl}`,
      ].join('\n'),
      html: [
        '<div style="font-family:Arial,sans-serif;max-width:600px;color:#1b1f1d;line-height:1.5">',
        '<h2 style="color:#183a2b;margin-bottom:8px;">New Payment Verification Request</h2>',
        '<p>Verify this transaction against your UPI/bank statement before approving access.</p>',
        '<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">',
        `<tr><td style="padding:6px 0;color:#555;">Customer Email</td><td><strong>${escapeHtml(ctx.customerEmail)}</strong></td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Plan &amp; Duration</td><td><strong>${escapeHtml(planLabel)} (${escapeHtml(intervalLabel)})</strong></td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Amount</td><td><strong>${escapeHtml(amountLabel)} INR</strong></td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Transaction ID</td><td><code>${escapeHtml(ctx.transactionId)}</code></td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Payment Date</td><td>${escapeHtml(formatUtcDate(ctx.paymentDate))}</td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Submission Timestamp</td><td>${escapeHtml(formatUtcDateTime(ctx.submittedAt))}</td></tr>`,
        '</table>',
        `<p><a href="${escapeHtml(adminReviewUrl)}" style="display:inline-block;background:#183a2b;color:#faf8f4;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;">Review in Admin Dashboard</a></p>`,
        '</div>',
      ].join(''),
    });
  }

  async function sendCustomerAcknowledgement(
    ctx: PaymentRequestEmailContext,
  ): Promise<EmailSendResult> {
    const planLabel = ctx.plan === 'pro' ? 'Pro' : 'Premium';
    const intervalLabel = ctx.billingInterval === 'yearly' ? 'Yearly' : 'Monthly';
    const amountLabel = formatInrAmount(ctx.amountPaise);

    return trySend('customer_acknowledgement', {
      to: ctx.customerEmail,
      subject: `Humanize AI — Payment Request Received (${planLabel} ${intervalLabel})`,
      text: [
        `Hi ${ctx.customerName},`,
        '',
        'We have received your payment details and screenshot. Your request is currently Pending Verification.',
        '',
        `Plan: ${planLabel} (${intervalLabel})`,
        `Amount: ${amountLabel}`,
        `Transaction ID: ${ctx.transactionId}`,
        `Submitted At: ${formatUtcDateTime(ctx.submittedAt)}`,
        '',
        'Your subscription will activate as soon as an administrator verifies the payment.',
      ].join('\n'),
      html: [
        '<div style="font-family:Arial,sans-serif;max-width:600px;color:#1b1f1d;line-height:1.5">',
        '<h2 style="color:#183a2b;">Payment Request Received</h2>',
        `<p>Hi ${escapeHtml(ctx.customerName)},</p>`,
        '<p>We received your payment request and screenshot. Your request is currently <strong>Pending Verification</strong> and will be reviewed shortly.</p>',
        '<ul style="padding-left:18px;font-size:14px;">',
        `<li><strong>Plan:</strong> ${escapeHtml(planLabel)} (${escapeHtml(intervalLabel)})</li>`,
        `<li><strong>Amount:</strong> ${escapeHtml(amountLabel)}</li>`,
        `<li><strong>Transaction ID:</strong> <code>${escapeHtml(ctx.transactionId)}</code></li>`,
        `<li><strong>Submitted At:</strong> ${escapeHtml(formatUtcDateTime(ctx.submittedAt))}</li>`,
        '</ul>',
        '<p style="color:#555;font-size:13px;">You will receive another email once your subscription is activated.</p>',
        '</div>',
      ].join(''),
    });
  }

  async function sendCustomerApprovedConfirmation(
    ctx: PaymentRequestEmailContext,
  ): Promise<EmailSendResult> {
    const planLabel = ctx.plan === 'pro' ? 'Pro' : 'Premium';
    const intervalLabel = ctx.billingInterval === 'yearly' ? 'Yearly' : 'Monthly';
    const amountLabel = formatInrAmount(ctx.amountPaise);
    const startStr = ctx.activatedStartAt ? formatUtcDateTime(ctx.activatedStartAt) : 'Now';
    const expiryStr = ctx.activatedExpiresAt ? formatUtcDateTime(ctx.activatedExpiresAt) : 'Scheduled';
    const allowanceStr = `${ctx.monthlyWordAllowance.toLocaleString('en-US')} words/month`;
    const dashboardUrl = `${config.appBaseUrl}/dashboard`;

    return trySend('customer_payment_approved', {
      to: ctx.customerEmail,
      subject: `Humanize AI — Your ${planLabel} Subscription is Active`,
      text: [
        `Hi ${ctx.customerName},`,
        '',
        'Your payment has been verified and your Humanize AI subscription is now active.',
        '',
        `Activated Plan: ${planLabel} (${intervalLabel})`,
        `Amount Paid: ${amountLabel}`,
        `Subscription Start Date: ${startStr}`,
        `Subscription Expiry Date: ${expiryStr}`,
        `Monthly Word Allowance: ${allowanceStr}`,
        '',
        `Open Dashboard: ${dashboardUrl}`,
      ].join('\n'),
      html: [
        '<div style="font-family:Arial,sans-serif;max-width:600px;color:#1b1f1d;line-height:1.5">',
        '<h2 style="color:#183a2b;">Subscription Activated</h2>',
        `<p>Hi ${escapeHtml(ctx.customerName)},</p>`,
        '<p>Your payment has been verified and your plan is active now.</p>',
        '<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">',
        `<tr><td style="padding:6px 0;color:#555;">Activated Plan</td><td><strong>${escapeHtml(planLabel)} (${escapeHtml(intervalLabel)})</strong></td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Amount Paid</td><td><strong>${escapeHtml(amountLabel)}</strong></td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Start Date (UTC)</td><td>${escapeHtml(startStr)}</td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Expiry Date (UTC)</td><td><strong>${escapeHtml(expiryStr)}</strong></td></tr>`,
        `<tr><td style="padding:6px 0;color:#555;">Monthly Word Allowance</td><td><strong>${escapeHtml(allowanceStr)}</strong></td></tr>`,
        '</table>',
        `<p><a href="${escapeHtml(dashboardUrl)}" style="display:inline-block;background:#183a2b;color:#faf8f4;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;">Open Your Dashboard</a></p>`,
        '</div>',
      ].join(''),
    });
  }

  async function sendCustomerRejectedNotice(
    ctx: PaymentRequestEmailContext,
  ): Promise<EmailSendResult> {
    const planLabel = ctx.plan === 'pro' ? 'Pro' : 'Premium';
    const intervalLabel = ctx.billingInterval === 'yearly' ? 'Yearly' : 'Monthly';
    const reasonText =
      ctx.rejectionReason?.trim() || 'Transaction could not be matched against bank records.';
    const supportContact =
      config.supportEmail || config.adminEmail || 'our support team via the website';

    return trySend('customer_payment_rejected', {
      to: ctx.customerEmail,
      subject: `Humanize AI — Payment Verification Update (${planLabel} ${intervalLabel})`,
      text: [
        `Hi ${ctx.customerName},`,
        '',
        'We were unable to approve your recent payment verification request.',
        '',
        `Transaction ID: ${ctx.transactionId}`,
        `Plan Requested: ${planLabel} (${intervalLabel})`,
        `Reason: ${reasonText}`,
        '',
        `If you believe this is an error or your bank debited the amount, please reply with your transaction reference to ${supportContact}.`,
      ].join('\n'),
      html: [
        '<div style="font-family:Arial,sans-serif;max-width:600px;color:#1b1f1d;line-height:1.5">',
        '<h2 style="color:#8a2c2c;">Payment Not Approved</h2>',
        `<p>Hi ${escapeHtml(ctx.customerName)},</p>`,
        '<p>We could not verify your recent payment request, so your subscription has not been changed.</p>',
        '<ul style="padding-left:18px;font-size:14px;">',
        `<li><strong>Plan Requested:</strong> ${escapeHtml(planLabel)} (${escapeHtml(intervalLabel)})</li>`,
        `<li><strong>Transaction ID:</strong> <code>${escapeHtml(ctx.transactionId)}</code></li>`,
        `<li><strong>Reason:</strong> ${escapeHtml(reasonText)}</li>`,
        '</ul>',
        `<p style="font-size:13px;color:#555;">Need help? Contact support at <strong>${escapeHtml(supportContact)}</strong> with your transaction reference.</p>`,
        '</div>',
      ].join(''),
    });
  }

  return {
    sendAdminPaymentSubmittedAlert,
    sendCustomerAcknowledgement,
    sendCustomerApprovedConfirmation,
    sendCustomerRejectedNotice,
  };
}

export type PaymentEmailService = ReturnType<typeof createPaymentEmailService>;
