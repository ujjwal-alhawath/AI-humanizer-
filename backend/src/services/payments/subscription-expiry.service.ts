import { getDatabaseHealthStatus } from '../../config/database.js';
import {
  PaymentAuditLogModel,
  SubscriptionModel,
  UserModel,
  type SubscriptionDocument,
  type UserDocument,
} from '../../models/index.js';
import { logger } from '../../utils/logger.js';

/**
 * Atomically transitions an expired paid Subscription (and its parent User) back
 * to the Free tier. Safe against concurrent callers and repeated checks: only the
 * caller whose conditional update matches `plan in ['pro', 'premium']` writes the
 * `subscription_expired` audit log. Free plan's `wordsUsed` and `freeWordLimit`
 * (300) remain intact.
 */
export async function expirePaidSubscriptionAtomically(params: {
  readonly subscription: SubscriptionDocument;
  readonly userDoc?: UserDocument | null;
  readonly now?: Date;
  readonly actorRole?: 'system' | 'customer' | 'admin';
  readonly actorClerkUserId?: string;
}): Promise<{ readonly transitioned: boolean; readonly updatedSubscription: SubscriptionDocument }> {
  const now = params.now ?? new Date();
  const nextStatus = params.subscription.status === 'cancelled' ? 'cancelled' : 'expired';
  const previousPlan = params.subscription.plan;
  const previousInterval = params.subscription.billingInterval ?? null;
  const previousPeriodEnd = params.subscription.currentPeriodEnd ?? null;

  const updatedSubscription = await SubscriptionModel.findOneAndUpdate(
    {
      _id: params.subscription._id,
      plan: { $in: ['pro', 'premium'] },
    },
    {
      $set: {
        plan: 'free',
        status: nextStatus,
        billingInterval: null,
        monthlyWordLimit: 0,
        cancelAtCycleEnd: false,
        billingCycleKey: null,
      },
    },
    { returnDocument: 'after' },
  );

  if (!updatedSubscription) {
    // Another worker or request already transitioned this record (or it is already free)
    await UserModel.updateOne(
      { _id: params.subscription.userId, plan: { $ne: 'free' } },
      { $set: { plan: 'free' } },
    );
    return {
      transitioned: false,
      updatedSubscription: params.subscription,
    };
  }

  const user =
    params.userDoc ??
    (await UserModel.findById(params.subscription.userId));

  await UserModel.updateOne(
    { _id: params.subscription.userId, plan: { $ne: 'free' } },
    { $set: { plan: 'free' } },
  );

  if (user) {
    user.plan = 'free';
  }

  await PaymentAuditLogModel.create({
    action: 'subscription_expired',
    paymentRequestId: updatedSubscription.activePaymentRequestId ?? null,
    userId: params.subscription.userId,
    clerkUserId: user?.clerkUserId ?? params.actorClerkUserId ?? 'unknown',
    actorClerkUserId: params.actorClerkUserId ?? 'system:expiry',
    actorRole: params.actorRole ?? 'system',
    actorEmail: user?.email ?? null,
    plan: 'free',
    billingInterval: previousInterval,
    amountPaise: 0,
    cashfreeOrderId: updatedSubscription.lastOrderId ?? null,
    cashfreePaymentId: updatedSubscription.lastPaymentId ?? null,
    previousPlan,
    previousPeriodEnd,
    newPeriodStart: now,
    newPeriodEnd: null,
    reason: 'Paid subscription billing period expired automatically',
  });

  return {
    transitioned: true,
    updatedSubscription,
  };
}

/**
 * Scans MongoDB for any paid subscriptions whose UTC `currentPeriodEnd <= now`
 * and transitions them idempotently back to Free.
 */
export async function expireDueSubscriptionsSweep(
  now: Date = new Date(),
): Promise<{ readonly scannedCount: number; readonly expiredCount: number }> {
  const dueSubscriptions = await SubscriptionModel.find({
    plan: { $in: ['pro', 'premium'] },
    currentPeriodEnd: { $ne: null, $lte: now },
  });

  let expiredCount = 0;
  for (const sub of dueSubscriptions) {
    const result = await expirePaidSubscriptionAtomically({
      subscription: sub,
      now,
      actorRole: 'system',
      actorClerkUserId: 'system:expiry-job',
    });
    if (result.transitioned) {
      expiredCount += 1;
    }
  }

  return {
    scannedCount: dueSubscriptions.length,
    expiredCount,
  };
}

export function startSubscriptionExpiryScheduler(intervalMs = 15 * 60 * 1000): {
  stop: () => void;
} {
  let stopped = false;
  let running = false;

  async function runSweep(): Promise<void> {
    if (stopped || running || getDatabaseHealthStatus() !== 'connected') {
      return;
    }
    running = true;
    try {
      const result = await expireDueSubscriptionsSweep(new Date());
      if (result.expiredCount > 0) {
        logger.info('Expired due paid subscriptions cleanly', result);
      }
    } catch (error) {
      logger.error('Subscription expiry background sweep failed', {
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      running = false;
    }
  }

  // Run an initial sweep cleanly 10s after server startup, then periodically
  const startupTimer = setTimeout(() => {
    void runSweep();
  }, 10_000);
  startupTimer.unref();

  const periodicTimer = setInterval(() => {
    void runSweep();
  }, intervalMs);
  periodicTimer.unref();

  return {
    stop() {
      stopped = true;
      clearTimeout(startupTimer);
      clearInterval(periodicTimer);
    },
  };
}
