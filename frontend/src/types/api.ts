import type { PlanId, QuotaWindow } from "@/lib/plans";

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
  currency: string;
  displayPrice: string;
  checkoutAvailable: boolean;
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
