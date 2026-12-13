import type { PaidPlanId, PlanId, QuotaWindow } from '../config/plans.js';
import type {
  HistoryTone,
  PaymentRecordStatus,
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
  readonly monthlyWordLimit: number;
  readonly currentPeriodStart: string;
  readonly currentPeriodEnd: string | null;
  readonly cancelAtCycleEnd: boolean;
  readonly cancelledAt: string | null;
  readonly pendingPlan: PlanId | null;
  readonly hasActiveRazorpaySubscription: boolean;
}

export interface BillingPlanDto {
  readonly id: PlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly quotaWindow: QuotaWindow;
  readonly pricePaise: number;
  readonly currency: string;
  readonly displayPrice: string;
  readonly checkoutAvailable: boolean;
}

export interface PaymentHistoryItemDto {
  readonly id: string;
  readonly plan: PaidPlanId;
  readonly amountPaise: number;
  readonly currency: string;
  readonly status: PaymentRecordStatus;
  readonly signatureVerified: boolean;
  readonly failureReason: string | null;
  readonly createdAt: string;
}

export interface BillingStatusDto {
  readonly subscription: SubscriptionSummaryDto;
  readonly payments: readonly PaymentHistoryItemDto[];
  readonly paymentsConfigured: boolean;
}

export interface BillingCheckoutDto {
  readonly keyId: string;
  readonly subscriptionId: string;
  readonly plan: PaidPlanId;
  readonly planName: string;
  readonly amountPaise: number;
  readonly currency: string;
  readonly wordLimit: number;
  readonly customerPrefill: {
    readonly name: string;
    readonly email: string;
  };
}

export interface BillingVerificationResultDto {
  readonly verificationStatus: 'active' | 'pending' | 'failed';
  readonly plan: PlanId;
  readonly wordLimit: number;
  readonly subscription: SubscriptionSummaryDto;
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
