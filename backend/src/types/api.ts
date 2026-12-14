import type { BillingInterval, PaidPlanId, PlanId, QuotaWindow } from '../config/plans.js';
import type {
  EmailDeliveryStatus,
  HistoryTone,
  ManualPaymentRequestStatus,
  PaymentAuditAction,
  PaymentAuditActorRole,
  PaymentRecordStatus,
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
  readonly hasActiveRazorpaySubscription: boolean;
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
  readonly amountPaise: number;
  readonly currency: string;
  readonly status: PaymentRecordStatus;
  readonly signatureVerified: boolean;
  readonly failureReason: string | null;
  readonly createdAt: string;
}

export interface EmailDeliverySummaryDto {
  readonly status: EmailDeliveryStatus;
  readonly attempts: number;
  readonly lastAttemptAt: string | null;
  readonly sentAt: string | null;
  readonly lastError: string | null;
}

export interface ManualPaymentConfigDto {
  readonly customerEmail: string;
  readonly customerName: string;
  readonly currentPlan: PlanId;
  readonly upiId: string | null;
  readonly upiConfigured: boolean;
  readonly qrImageAvailable: boolean;
  readonly bankDetailsConfigured: boolean;
  readonly bankDetails: {
    readonly accountName: string | null;
    readonly accountNumber: string | null;
    readonly ifsc: string | null;
    readonly bankName: string | null;
  } | null;
  readonly plans: readonly BillingPlanDto[];
}

export interface ManualPaymentRequestDto {
  readonly id: string;
  readonly customerEmail: string;
  readonly customerName: string;
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly expectedAmountPaise: number;
  readonly expectedAmountInr: number;
  readonly currency: string;
  readonly monthlyWordAllowance: number;
  readonly transactionId: string;
  readonly paymentDate: string;
  readonly customerNote: string | null;
  readonly status: ManualPaymentRequestStatus;
  readonly screenshotUrl: string;
  readonly screenshotMimeType: string;
  readonly screenshotSizeBytes: number;
  readonly reviewedByAdminEmail: string | null;
  readonly reviewedAt: string | null;
  readonly rejectionReason: string | null;
  readonly adminNotes: string | null;
  readonly activatedStartAt: string | null;
  readonly activatedExpiresAt: string | null;
  readonly emailNotifications: {
    readonly adminAlert: EmailDeliverySummaryDto;
    readonly customerAcknowledgement: EmailDeliverySummaryDto;
    readonly decisionEmail: EmailDeliverySummaryDto;
  };
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PaymentAuditLogDto {
  readonly id: string;
  readonly action: PaymentAuditAction;
  readonly paymentRequestId: string | null;
  readonly clerkUserId: string;
  readonly actorClerkUserId: string;
  readonly actorRole: PaymentAuditActorRole;
  readonly actorEmail: string | null;
  readonly plan: PlanId;
  readonly billingInterval: BillingInterval | null;
  readonly amountPaise: number;
  readonly transactionId: string | null;
  readonly previousPlan: PlanId | null;
  readonly previousPeriodEnd: string | null;
  readonly newPeriodStart: string | null;
  readonly newPeriodEnd: string | null;
  readonly reason: string | null;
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
  readonly billingInterval: BillingInterval;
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

export interface EmailDeliverySummaryDto {
  readonly status: EmailDeliveryStatus;
  readonly attempts: number;
  readonly lastAttemptAt: string | null;
  readonly sentAt: string | null;
  readonly lastError: string | null;
}

export interface ManualPaymentConfigDto {
  readonly customerEmail: string;
  readonly customerName: string;
  readonly currentPlan: PlanId;
  readonly upiId: string | null;
  readonly upiConfigured: boolean;
  readonly qrImageAvailable: boolean;
  readonly bankDetailsConfigured: boolean;
  readonly bankDetails: {
    readonly accountName: string | null;
    readonly accountNumber: string | null;
    readonly ifsc: string | null;
    readonly bankName: string | null;
  } | null;
  readonly plans: readonly BillingPlanDto[];
}

export interface ManualPaymentRequestDto {
  readonly id: string;
  readonly customerEmail: string;
  readonly customerName: string;
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly expectedAmountPaise: number;
  readonly expectedAmountInr: number;
  readonly currency: string;
  readonly monthlyWordAllowance: number;
  readonly transactionId: string;
  readonly paymentDate: string;
  readonly customerNote: string | null;
  readonly status: ManualPaymentRequestStatus;
  readonly screenshotUrl: string;
  readonly screenshotMimeType: string;
  readonly screenshotSizeBytes: number;
  readonly reviewedByAdminEmail: string | null;
  readonly reviewedAt: string | null;
  readonly rejectionReason: string | null;
  readonly adminNotes: string | null;
  readonly activatedStartAt: string | null;
  readonly activatedExpiresAt: string | null;
  readonly emailNotifications: {
    readonly adminAlert: EmailDeliverySummaryDto;
    readonly customerAcknowledgement: EmailDeliverySummaryDto;
    readonly decisionEmail: EmailDeliverySummaryDto;
  };
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PaymentAuditLogDto {
  readonly id: string;
  readonly action: PaymentAuditAction;
  readonly paymentRequestId: string | null;
  readonly clerkUserId: string;
  readonly actorClerkUserId: string;
  readonly actorRole: PaymentAuditActorRole;
  readonly actorEmail: string | null;
  readonly plan: PlanId;
  readonly billingInterval: BillingInterval | null;
  readonly amountPaise: number;
  readonly transactionId: string | null;
  readonly previousPlan: PlanId | null;
  readonly previousPeriodEnd: string | null;
  readonly newPeriodStart: string | null;
  readonly newPeriodEnd: string | null;
  readonly reason: string | null;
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

export interface EmailDeliverySummaryDto {
  readonly status: EmailDeliveryStatus;
  readonly attempts: number;
  readonly lastAttemptAt: string | null;
  readonly sentAt: string | null;
  readonly lastError: string | null;
}

export interface ManualPaymentConfigDto {
  readonly customerEmail: string;
  readonly customerName: string;
  readonly currentPlan: PlanId;
  readonly upiId: string | null;
  readonly upiConfigured: boolean;
  readonly qrImageAvailable: boolean;
  readonly bankDetailsConfigured: boolean;
  readonly bankDetails: {
    readonly accountName: string | null;
    readonly accountNumber: string | null;
    readonly ifsc: string | null;
    readonly bankName: string | null;
  } | null;
  readonly plans: readonly BillingPlanDto[];
}

export interface ManualPaymentRequestDto {
  readonly id: string;
  readonly customerEmail: string;
  readonly customerName: string;
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly expectedAmountPaise: number;
  readonly expectedAmountInr: number;
  readonly currency: string;
  readonly monthlyWordAllowance: number;
  readonly transactionId: string;
  readonly paymentDate: string;
  readonly customerNote: string | null;
  readonly status: ManualPaymentRequestStatus;
  readonly screenshotUrl: string;
  readonly screenshotMimeType: string;
  readonly screenshotSizeBytes: number;
  readonly reviewedByAdminEmail: string | null;
  readonly reviewedAt: string | null;
  readonly rejectionReason: string | null;
  readonly adminNotes: string | null;
  readonly activatedStartAt: string | null;
  readonly activatedExpiresAt: string | null;
  readonly emailNotifications: {
    readonly adminAlert: EmailDeliverySummaryDto;
    readonly customerAcknowledgement: EmailDeliverySummaryDto;
    readonly decisionEmail: EmailDeliverySummaryDto;
  };
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PaymentAuditLogDto {
  readonly id: string;
  readonly action: PaymentAuditAction;
  readonly paymentRequestId: string | null;
  readonly clerkUserId: string;
  readonly actorClerkUserId: string;
  readonly actorRole: PaymentAuditActorRole;
  readonly actorEmail: string | null;
  readonly plan: PlanId;
  readonly billingInterval: BillingInterval | null;
  readonly amountPaise: number;
  readonly transactionId: string | null;
  readonly previousPlan: PlanId | null;
  readonly previousPeriodEnd: string | null;
  readonly newPeriodStart: string | null;
  readonly newPeriodEnd: string | null;
  readonly reason: string | null;
  readonly createdAt: string;
}
