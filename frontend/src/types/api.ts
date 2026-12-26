import type { BillingInterval, PlanId, QuotaWindow } from "@/lib/plans";

export type DependencyStatus = "not_configured" | "configured" | "connected" | "degraded";

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface HealthCheckData {
  status: "ok";
  service: string;
  version: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
  modules: {
    database: DependencyStatus;
    auth: DependencyStatus;
    aiService: DependencyStatus;
    payments: DependencyStatus;
  };
}

export interface UserProfileDto {
  id: string;
  email: string;
  name: string;
  plan: PlanId;
  wordsUsed: number;
  freeWordLimit: number;
  wordLimit: number;
  remainingWords: number;
  usagePercentage: number;
  isAdmin?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UsageSummaryDto {
  totalWordsUsed: number;
  requestCount: number;
  billingPeriod: string;
  updatedAt: string;
}

export type SubscriptionStatus =
  | "active"
  | "inactive"
  | "pending"
  | "past_due"
  | "cancelled"
  | "expired";

export interface SubscriptionSummaryDto {
  plan: PlanId;
  status: SubscriptionStatus;
  monthlyWordLimit: number;
  currentPeriodStart: string;
  currentPeriodEnd: string | null;
  billingInterval?: BillingInterval | null;
  paymentSource?: "free" | "manual" | "cashfree" | "razorpay";
  cancelAtCycleEnd?: boolean;
  cancelledAt?: string | null;
  pendingPlan?: PlanId | null;
  lastOrderId?: string | null;
  lastPaymentId?: string | null;
}

export type PaidPlanId = Exclude<PlanId, "free">;

export interface BillingPlanDto {
  id: PlanId;
  name: string;
  wordLimit: number;
  quotaWindow: QuotaWindow;
  pricePaise: number;
  yearlyPricePaise?: number;
  currency: string;
  displayPrice: string;
  yearlyDisplayPrice?: string;
  checkoutAvailable: boolean;
  yearlyCheckoutAvailable?: boolean;
}

export type PaymentRecordStatus = "created" | "pending" | "captured" | "failed" | "refunded";
export type PaymentRefundStatus = "none" | "pending" | "partial" | "processed" | "failed";
export type BillingProviderName = "cashfree" | "razorpay";

export interface PaymentHistoryItemDto {
  id: string;
  plan: PaidPlanId;
  billingInterval: BillingInterval;
  billingProvider: BillingProviderName;
  amountPaise: number;
  currency: string;
  status: PaymentRecordStatus;
  signatureVerified: boolean;
  cashfreeOrderId: string | null;
  cashfreePaymentId: string | null;
  failureReason: string | null;
  refundStatus: PaymentRefundStatus;
  refundedAmountPaise: number;
  paidAt: string | null;
  createdAt: string;
}

export interface BillingStatusDto {
  subscription: SubscriptionSummaryDto;
  payments: PaymentHistoryItemDto[];
  paymentsConfigured: boolean;
  cashfreeEnvironment: "sandbox" | "production";
}

export interface BillingCheckoutDto {
  environment: "sandbox" | "production";
  orderId: string;
  cfOrderId: string | null;
  paymentSessionId: string;
  receipt: string;
  plan: PaidPlanId;
  planName: string;
  billingInterval: BillingInterval;
  amountPaise: number;
  currency: string;
  wordLimit: number;
  returnUrl: string;
}

export interface BillingVerifyPayload {
  order_id: string;
}

export interface BillingVerificationResultDto {
  verificationStatus: "active" | "pending" | "failed";
  plan: PlanId;
  wordLimit: number;
  subscription: SubscriptionSummaryDto;
  paymentId?: string | null;
  orderId?: string | null;
  alreadyProcessed?: boolean;
  message: string;
}

export interface HumanizationHistoryItemDto {
  id: string;
  originalText: string;
  rewrittenText: string;
  tone: "Natural" | "Professional" | "Academic" | "Friendly";
  wordCount: number;
  createdAt: string;
}

export type HumanizeTone = "natural" | "professional" | "academic" | "friendly";
export type HumanizeLength = "concise" | "balanced" | "expanded";

export interface HumanizeRequestPayload {
  text: string;
  tone: HumanizeTone;
  length: HumanizeLength;
}

export interface HumanizeQuotaSnapshot {
  plan: PlanId;
  billingPeriod: string;
  wordsUsed: number;
  wordLimit: number;
  remainingWords: number;
}

export interface HumanizeResponseDto {
  historyId: string;
  originalText: string;
  humanizedText: string;
  tone: HumanizeTone;
  length: HumanizeLength;
  originalWordCount: number;
  outputWordCount: number;
  provider: string;
  model: string;
  quota: HumanizeQuotaSnapshot;
  createdAt: string;
}

export interface PaginatedHistoryDto {
  items: HumanizationHistoryItemDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface DashboardDataDto {
  user: UserProfileDto;
  subscription: SubscriptionSummaryDto;
  usage: UsageSummaryDto;
  history: HumanizationHistoryItemDto[];
}

export interface AdminPaymentOverviewDto {
  cashfreeEnvironment: "sandbox" | "production";
  paymentsConfigured: boolean;
  webhookConfigured: boolean;
  totalSuccessfulPayments: number;
  totalRevenuePaise: number;
  totalRefundedPaise: number;
  netRevenuePaise: number;
  successfulTransactions: number;
  failedTransactions: number;
  pendingTransactions: number;
  refundedTransactions: number;
  activePaidSubscriptions: number;
  expiredSubscriptions: number;
  proCustomerCount: number;
  premiumCustomerCount: number;
}

export interface AdminTransactionItemDto {
  id: string;
  userId: string;
  clerkUserId: string;
  customerEmail: string;
  customerName: string;
  plan: PaidPlanId;
  billingInterval: BillingInterval;
  billingProvider: BillingProviderName;
  mode: "sandbox" | "production" | "test" | "live";
  amountPaise: number;
  currency: string;
  receipt: string | null;
  cashfreeOrderId: string | null;
  cashfreeCfOrderId: string | null;
  cashfreePaymentId: string | null;
  status: PaymentRecordStatus;
  rawGatewayStatus: string | null;
  signatureVerified: boolean;
  activationApplied: boolean;
  refundStatus: PaymentRefundStatus;
  refundId: string | null;
  refundedAmountPaise: number;
  refundedAt: string | null;
  failureReason: string | null;
  paidAt: string | null;
  billingCycleStart: string | null;
  billingCycleEnd: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminTransactionListDto {
  items: AdminTransactionItemDto[];
  counts: {
    all: number;
    captured: number;
    pending: number;
    failed: number;
    refunded: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AdminSubscriptionItemDto {
  id: string;
  userId: string;
  clerkUserId: string;
  customerEmail: string;
  customerName: string;
  plan: PlanId;
  status: SubscriptionStatus;
  billingInterval: BillingInterval | null;
  paymentSource: "free" | "manual" | "cashfree" | "razorpay";
  monthlyWordLimit: number;
  currentPeriodStart: string;
  currentPeriodEnd: string | null;
  lastOrderId: string | null;
  lastPaymentId: string | null;
  lastEventAt: string | null;
  cancelAtCycleEnd: boolean;
  cancelledAt: string | null;
}

export interface AdminSubscriptionListDto {
  items: AdminSubscriptionItemDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export type PaymentAuditAction =
  | "order_created"
  | "payment_verified"
  | "payment_failed"
  | "payment_refunded"
  | "subscription_activated"
  | "subscription_renewed"
  | "subscription_upgraded"
  | "subscription_expired"
  | "subscription_revoked_admin"
  | "payment_reconciled_admin"
  | "request_submitted"
  | "request_approved"
  | "request_rejected"
  | "email_notification_retried"
  | "email_notification_failed";

export interface PaymentAuditLogDto {
  id: string;
  action: PaymentAuditAction;
  paymentId: string | null;
  clerkUserId: string;
  actorClerkUserId: string;
  actorRole: "customer" | "admin" | "system" | "webhook";
  actorEmail: string | null;
  plan: PlanId;
  billingInterval: BillingInterval | null;
  amountPaise: number;
  cashfreeOrderId: string | null;
  cashfreePaymentId: string | null;
  webhookEventId: string | null;
  previousPlan: PlanId | null;
  previousPeriodEnd: string | null;
  newPeriodStart: string | null;
  newPeriodEnd: string | null;
  reason: string | null;
  createdAt: string;
}

export interface AdminTransactionDetailDto {
  transaction: AdminTransactionItemDto;
  subscription: SubscriptionSummaryDto | null;
  auditLogs: PaymentAuditLogDto[];
}

export interface AdminSubscriptionDetailDto {
  subscription: AdminSubscriptionItemDto;
  payments: AdminTransactionItemDto[];
  auditLogs: PaymentAuditLogDto[];
}

export interface AdminAuditLogListDto {
  items: PaymentAuditLogDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
