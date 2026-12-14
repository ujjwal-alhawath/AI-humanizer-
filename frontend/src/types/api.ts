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
  paymentSource?: "free" | "manual" | "razorpay";
  cancelAtCycleEnd?: boolean;
  cancelledAt?: string | null;
  pendingPlan?: PlanId | null;
  hasActiveRazorpaySubscription?: boolean;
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

export interface PaymentHistoryItemDto {
  id: string;
  plan: PaidPlanId;
  amountPaise: number;
  currency: string;
  status: "created" | "pending" | "captured" | "failed" | "refunded";
  signatureVerified: boolean;
  failureReason: string | null;
  createdAt: string;
}

export interface BillingStatusDto {
  subscription: SubscriptionSummaryDto;
  payments: PaymentHistoryItemDto[];
  paymentsConfigured: boolean;
}

export interface BillingCheckoutDto {
  keyId: string;
  subscriptionId: string;
  plan: PaidPlanId;
  planName: string;
  billingInterval?: BillingInterval;
  amountPaise: number;
  currency: string;
  wordLimit: number;
  customerPrefill: {
    name: string;
    email: string;
  };
}

export interface BillingVerifyPayload {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

export interface BillingVerificationResultDto {
  verificationStatus: "active" | "pending" | "failed";
  plan: PlanId;
  wordLimit: number;
  subscription: SubscriptionSummaryDto;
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

export type EmailDeliveryStatus = "pending" | "sent" | "failed" | "skipped";

export interface EmailDeliverySummaryDto {
  status: EmailDeliveryStatus;
  attempts: number;
  lastAttemptAt: string | null;
  sentAt: string | null;
  lastError: string | null;
}

export interface ManualPaymentConfigDto {
  customerEmail: string;
  customerName: string;
  currentPlan: PlanId;
  upiId: string | null;
  upiConfigured: boolean;
  qrImageAvailable: boolean;
  bankDetailsConfigured: boolean;
  bankDetails: {
    accountName: string | null;
    accountNumber: string | null;
    ifsc: string | null;
    bankName: string | null;
  } | null;
  plans: BillingPlanDto[];
}

export type ManualPaymentRequestStatus = "pending" | "approved" | "rejected";

export interface ManualPaymentRequestDto {
  id: string;
  customerEmail: string;
  customerName: string;
  plan: PaidPlanId;
  billingInterval: BillingInterval;
  expectedAmountPaise: number;
  expectedAmountInr: number;
  currency: string;
  monthlyWordAllowance: number;
  transactionId: string;
  paymentDate: string;
  customerNote: string | null;
  status: ManualPaymentRequestStatus;
  screenshotUrl: string;
  screenshotMimeType: string;
  screenshotSizeBytes: number;
  reviewedByAdminEmail: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  adminNotes: string | null;
  activatedStartAt: string | null;
  activatedExpiresAt: string | null;
  emailNotifications: {
    adminAlert: EmailDeliverySummaryDto;
    customerAcknowledgement: EmailDeliverySummaryDto;
    decisionEmail: EmailDeliverySummaryDto;
  };
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentListDto {
  items: ManualPaymentRequestDto[];
  counts: {
    all: number;
    pending: number;
    approved: number;
    rejected: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface PaymentAuditLogDto {
  id: string;
  action:
    | "request_submitted"
    | "request_approved"
    | "request_rejected"
    | "email_notification_retried"
    | "subscription_expired";
  paymentRequestId: string | null;
  clerkUserId: string;
  actorClerkUserId: string;
  actorRole: "customer" | "admin" | "system";
  actorEmail: string | null;
  plan: PlanId;
  billingInterval: BillingInterval | null;
  amountPaise: number;
  transactionId: string | null;
  previousPlan: PlanId | null;
  previousPeriodEnd: string | null;
  newPeriodStart: string | null;
  newPeriodEnd: string | null;
  reason: string | null;
  createdAt: string;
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
