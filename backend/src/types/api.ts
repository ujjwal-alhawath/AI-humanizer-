import type { BillingInterval, PaidPlanId, PlanId, QuotaWindow } from '../config/plans.js';
import type {
  BillingProviderName,
  HistoryTone,
  PaymentAuditAction,
  PaymentAuditActorRole,
  PaymentRecordStatus,
  PaymentRefundStatus,
  SubscriptionPaymentSource,
  SubscriptionStatus,
} from '../models/index.js';
import type { HumanizeLength, HumanizeTone } from '../services/ai/humanizer.interface.js';

export type DependencyStatus = 'not_configured' | 'configured' | 'connected' | 'degraded';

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
  status: 'ok';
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

export interface AuthenticatedContext {
  readonly clerkUserId: string;
  readonly sessionId?: string;
  readonly emailFromClaims?: string;
  readonly nameFromClaims?: string;
}

export interface UserProfileDto {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly plan: PlanId;
  readonly wordsUsed: number;
  readonly freeWordLimit: number;
  readonly wordLimit: number;
  readonly remainingWords: number;
  readonly usagePercentage: number;
  readonly isAdmin?: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface UsageSummaryDto {
  readonly totalWordsUsed: number;
  readonly requestCount: number;
  readonly billingPeriod: string;
  readonly updatedAt: string;
}

export interface SubscriptionSummaryDto {
  readonly plan: PlanId;
  readonly status: SubscriptionStatus;
  readonly billingInterval?: BillingInterval | null;
  readonly paymentSource?: SubscriptionPaymentSource;
  readonly monthlyWordLimit: number;
  readonly currentPeriodStart: string;
  readonly currentPeriodEnd: string | null;
  readonly cancelAtCycleEnd: boolean;
  readonly cancelledAt: string | null;
  readonly pendingPlan: PlanId | null;
  readonly lastOrderId?: string | null;
  readonly lastPaymentId?: string | null;
}

export interface BillingPlanDto {
  readonly id: PlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly quotaWindow: QuotaWindow;
  readonly pricePaise: number;
  readonly yearlyPricePaise: number;
  readonly currency: string;
  readonly displayPrice: string;
  readonly yearlyDisplayPrice: string;
  readonly checkoutAvailable: boolean;
  readonly yearlyCheckoutAvailable: boolean;
}

export interface PaymentHistoryItemDto {
  readonly id: string;
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly billingProvider: BillingProviderName;
  readonly amountPaise: number;
  readonly currency: string;
  readonly status: PaymentRecordStatus;
  readonly signatureVerified: boolean;
  readonly cashfreeOrderId: string | null;
  readonly cashfreePaymentId: string | null;
  readonly failureReason: string | null;
  readonly refundStatus: PaymentRefundStatus;
  readonly refundedAmountPaise: number;
  readonly paidAt: string | null;
  readonly createdAt: string;
}

export interface BillingStatusDto {
  readonly subscription: SubscriptionSummaryDto;
  readonly payments: readonly PaymentHistoryItemDto[];
  readonly paymentsConfigured: boolean;
  readonly cashfreeEnvironment: 'sandbox' | 'production';
}

export interface BillingCheckoutDto {
  readonly environment: 'sandbox' | 'production';
  readonly orderId: string;
  readonly cfOrderId: string | null;
  readonly paymentSessionId: string;
  readonly receipt: string;
  readonly plan: PaidPlanId;
  readonly planName: string;
  readonly billingInterval: BillingInterval;
  readonly amountPaise: number;
  readonly currency: string;
  readonly wordLimit: number;
  readonly returnUrl: string;
}

export interface BillingVerificationResultDto {
  readonly verificationStatus: 'active' | 'pending' | 'failed';
  readonly plan: PlanId;
  readonly wordLimit: number;
  readonly subscription: SubscriptionSummaryDto;
  readonly paymentId?: string | null;
  readonly orderId?: string | null;
  readonly alreadyProcessed?: boolean;
  readonly message: string;
}

export interface HumanizationHistoryItemDto {
  readonly id: string;
  readonly originalText: string;
  readonly rewrittenText: string;
  readonly tone: HistoryTone;
  readonly wordCount: number;
  readonly createdAt: string;
}

export interface DashboardDataDto {
  readonly user: UserProfileDto;
  readonly subscription: SubscriptionSummaryDto;
  readonly usage: UsageSummaryDto;
  readonly history: readonly HumanizationHistoryItemDto[];
}

export interface HumanizeResponseDto {
  readonly historyId: string;
  readonly originalText: string;
  readonly humanizedText: string;
  readonly tone: HumanizeTone;
  readonly length: HumanizeLength;
  readonly originalWordCount: number;
  readonly outputWordCount: number;
  readonly provider: string;
  readonly model: string;
  readonly quota: {
    readonly plan: PlanId;
    readonly billingPeriod: string;
    readonly wordsUsed: number;
    readonly wordLimit: number;
    readonly remainingWords: number;
  };
  readonly createdAt: string;
}

export interface AdminPaymentOverviewDto {
  readonly cashfreeEnvironment: 'sandbox' | 'production';
  readonly paymentsConfigured: boolean;
  readonly webhookConfigured: boolean;
  readonly totalSuccessfulPayments: number;
  readonly totalRevenuePaise: number;
  readonly totalRefundedPaise: number;
  readonly netRevenuePaise: number;
  readonly successfulTransactions: number;
  readonly failedTransactions: number;
  readonly pendingTransactions: number;
  readonly refundedTransactions: number;
  readonly activePaidSubscriptions: number;
  readonly expiredSubscriptions: number;
  readonly proCustomerCount: number;
  readonly premiumCustomerCount: number;
}

export interface AdminTransactionItemDto {
  readonly id: string;
  readonly userId: string;
  readonly clerkUserId: string;
  readonly customerEmail: string;
  readonly customerName: string;
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly billingProvider: BillingProviderName;
  readonly mode: 'sandbox' | 'production' | 'test' | 'live';
  readonly amountPaise: number;
  readonly currency: string;
  readonly receipt: string | null;
  readonly cashfreeOrderId: string | null;
  readonly cashfreeCfOrderId: string | null;
  readonly cashfreePaymentId: string | null;
  readonly status: PaymentRecordStatus;
  readonly rawGatewayStatus: string | null;
  readonly signatureVerified: boolean;
  readonly activationApplied: boolean;
  readonly refundStatus: PaymentRefundStatus;
  readonly refundId: string | null;
  readonly refundedAmountPaise: number;
  readonly refundedAt: string | null;
  readonly failureReason: string | null;
  readonly paidAt: string | null;
  readonly billingCycleStart: string | null;
  readonly billingCycleEnd: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AdminSubscriptionItemDto {
  readonly id: string;
  readonly userId: string;
  readonly clerkUserId: string;
  readonly customerEmail: string;
  readonly customerName: string;
  readonly plan: PlanId;
  readonly status: SubscriptionStatus;
  readonly billingInterval: BillingInterval | null;
  readonly paymentSource: SubscriptionPaymentSource;
  readonly monthlyWordLimit: number;
  readonly currentPeriodStart: string;
  readonly currentPeriodEnd: string | null;
  readonly lastOrderId: string | null;
  readonly lastPaymentId: string | null;
  readonly lastEventAt: string | null;
  readonly cancelAtCycleEnd: boolean;
  readonly cancelledAt: string | null;
}

export interface PaymentAuditLogDto {
  readonly id: string;
  readonly action: PaymentAuditAction;
  readonly paymentId: string | null;
  readonly clerkUserId: string;
  readonly actorClerkUserId: string;
  readonly actorRole: PaymentAuditActorRole;
  readonly actorEmail: string | null;
  readonly plan: PlanId;
  readonly billingInterval: BillingInterval | null;
  readonly amountPaise: number;
  readonly cashfreeOrderId: string | null;
  readonly cashfreePaymentId: string | null;
  readonly webhookEventId: string | null;
  readonly previousPlan: PlanId | null;
  readonly previousPeriodEnd: string | null;
  readonly newPeriodStart: string | null;
  readonly newPeriodEnd: string | null;
  readonly reason: string | null;
  readonly createdAt: string;
}
