import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Types } from 'mongoose';
import { errorHandler } from '../src/middleware/error.middleware.js';
import {
  HumanizationHistoryModel,
  SubscriptionModel,
  UsageModel,
  UserModel,
} from '../src/models/index.js';
import {
  ensureUserInitialized,
  getAuthenticatedDashboard,
  getPaginatedHistory,
} from '../src/services/account.service.js';
import {
  GeminiHumanizerProvider,
  HUMANIZE_LENGTHS,
  HUMANIZE_TONES,
} from '../src/services/ai/index.js';
import { createHumanizeExecutor } from '../src/services/humanize.service.js';
import {
  commitWordCredits,
  refundWordCredits,
  reserveWordCredits,
} from '../src/services/usage.service.js';
import { createHumanizeController } from '../src/controllers/humanize.controller.js';
import { validateNoSpoofedIdentity } from '../src/utils/validation.js';
import { ApiError, FinishReason } from '@google/genai';

interface StoredUser {
  _id: Types.ObjectId;
  clerkUserId: string;
  email: string;
  name: string;
  plan: 'free' | 'pro' | 'premium';
  wordsUsed: number;
  freeWordLimit: number;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredSub {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  plan: 'free' | 'pro' | 'premium';
  status: 'active' | 'inactive' | 'pending' | 'past_due' | 'cancelled' | 'expired';
  monthlyWordLimit: number;
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
  cancelAtCycleEnd?: boolean;
  cancelledAt?: Date | null;
  pendingPlan?: 'free' | 'pro' | 'premium' | null;
  lastOrderId?: string | null;
  lastPaymentId?: string | null;
  billingCycleKey?: string | null;
}

interface StoredUsage {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  totalWordsUsed: number;
  requestCount: number;
  billingPeriod: string;
  updatedAt: Date;
}

interface StoredHistory {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  originalText: string;
  rewrittenText: string;
  tone: 'Natural' | 'Professional' | 'Academic' | 'Friendly';
  wordCount: number;
  createdAt: Date;
}

test('Multi-user isolation, idempotent init, Free 300-word enforcement, failure refunds, all tones/lengths, and pagination', async (t) => {
  const users = new Map<string, StoredUser>();
  const subs = new Map<string, StoredSub>();
  const usages = new Map<string, StoredUsage>();
  const histories: StoredHistory[] = [];
  let seqMs = 1765600000000;

  const origUserFindOne = UserModel.findOne;
  const origUserCreate = UserModel.create;
  const origUserFindById = UserModel.findById;
  const origUserFindOneAndUpdate = UserModel.findOneAndUpdate;
  const origUserUpdateOne = UserModel.updateOne;
  const origSubFindOne = SubscriptionModel.findOne;
  const origSubFindOneAndUpdate = SubscriptionModel.findOneAndUpdate;
  const origUsageFindOne = UsageModel.findOne;
  const origUsageFindOneAndUpdate = UsageModel.findOneAndUpdate;
  const origUsageUpdateOne = UsageModel.updateOne;
  const origHistCreate = HumanizationHistoryModel.create;
  const origHistFind = HumanizationHistoryModel.find;
  const origHistCount = HumanizationHistoryModel.countDocuments;

  t.after(() => {
    UserModel.findOne = origUserFindOne;
    UserModel.create = origUserCreate;
    UserModel.findById = origUserFindById;
    UserModel.findOneAndUpdate = origUserFindOneAndUpdate;
    UserModel.updateOne = origUserUpdateOne;
    SubscriptionModel.findOne = origSubFindOne;
    SubscriptionModel.findOneAndUpdate = origSubFindOneAndUpdate;
    UsageModel.findOne = origUsageFindOne;
    UsageModel.findOneAndUpdate = origUsageFindOneAndUpdate;
    UsageModel.updateOne = origUsageUpdateOne;
    HumanizationHistoryModel.create = origHistCreate;
    HumanizationHistoryModel.find = origHistFind;
    HumanizationHistoryModel.countDocuments = origHistCount;
  });

  UserModel.findOne = (async (filter: { clerkUserId?: string }) => {
    if (!filter?.clerkUserId) return null;
    return users.get(filter.clerkUserId) ?? null;
  }) as unknown as typeof UserModel.findOne;

  UserModel.create = (async (doc: Omit<StoredUser, '_id' | 'createdAt' | 'updatedAt'>) => {
    if (users.has(doc.clerkUserId)) {
      const dup = new Error('E11000 duplicate key') as Error & { code?: number };
      dup.code = 11000;
      throw dup;
    }
    const created: StoredUser = {
      _id: new Types.ObjectId(),
      ...doc,
      createdAt: new Date(seqMs++),
      updatedAt: new Date(seqMs),
    };
    users.set(doc.clerkUserId, created);
    return created;
  }) as unknown as typeof UserModel.create;

  UserModel.findById = ((id: Types.ObjectId) => ({
    async lean() {
      return Array.from(users.values()).find((u) => u._id.equals(id)) ?? null;
    },
  })) as unknown as typeof UserModel.findById;

  UserModel.findOneAndUpdate = (async (
    filter: {
      _id: Types.ObjectId;
      plan?: string;
      $expr?: { $lte?: Array<unknown> };
    },
    update: { $inc?: { wordsUsed?: number } },
  ) => {
    const match = Array.from(users.values()).find((u) => u._id.equals(filter._id));
    if (!match) return null;
    if (filter.plan && match.plan !== filter.plan) return null;
    const addExpr = filter.$expr?.$lte?.[0] as { $add?: Array<unknown> } | undefined;
    const requested = typeof addExpr?.$add?.[1] === 'number' ? addExpr.$add[1] : 0;
    if (match.wordsUsed + requested > match.freeWordLimit) {
      return null;
    }
    if (update.$inc?.wordsUsed) {
      match.wordsUsed += update.$inc.wordsUsed;
      match.updatedAt = new Date();
    }
    return match;
  }) as unknown as typeof UserModel.findOneAndUpdate;

  UserModel.updateOne = (async (
    filter: { _id: Types.ObjectId; wordsUsed?: { $gte?: number } },
    update: { $inc?: { wordsUsed?: number }; $set?: Partial<StoredUser> },
  ) => {
    const match = Array.from(users.values()).find((u) => u._id.equals(filter._id));
    if (!match) return { modifiedCount: 0 };
    if (filter.wordsUsed?.$gte !== undefined && match.wordsUsed < filter.wordsUsed.$gte) {
      return { modifiedCount: 0 };
    }
    if (update.$inc?.wordsUsed) {
      match.wordsUsed += update.$inc.wordsUsed;
    }
    if (update.$set) {
      Object.assign(match, update.$set);
    }
    return { modifiedCount: 1 };
  }) as unknown as typeof UserModel.updateOne;

  SubscriptionModel.findOne = (async (filter: { userId: Types.ObjectId }) => {
    return subs.get(filter.userId.toString()) ?? null;
  }) as unknown as typeof SubscriptionModel.findOne;

  SubscriptionModel.findOneAndUpdate = (async (
    filter: { userId?: Types.ObjectId; _id?: Types.ObjectId },
    update: { $setOnInsert?: Partial<StoredSub>; $set?: Partial<StoredSub> },
  ) => {
    const key = filter.userId?.toString();
    let doc = key ? subs.get(key) : Array.from(subs.values()).find((s) => filter._id && s._id.equals(filter._id));
    if (!doc && update.$setOnInsert && filter.userId) {
      doc = {
        _id: new Types.ObjectId(),
        userId: filter.userId,
        plan: 'free',
        status: 'active',
        monthlyWordLimit: 0,
        currentPeriodStart: new Date(),
        currentPeriodEnd: null,
        ...update.$setOnInsert,
      };
      subs.set(filter.userId.toString(), doc);
    } else if (doc && update.$set) {
      Object.assign(doc, update.$set);
    }
    return doc ?? null;
  }) as unknown as typeof SubscriptionModel.findOneAndUpdate;

  UsageModel.findOne = ((filter: { userId: Types.ObjectId; billingPeriod: string }) => {
    const key = `${filter.userId.toString()}:${filter.billingPeriod}`;
    const result = usages.get(key) ?? null;
    const promise = Promise.resolve(result) as Promise<StoredUsage | null> & {
      lean: () => Promise<StoredUsage | null>;
    };
    promise.lean = async () => result;
    return promise;
  }) as unknown as typeof UsageModel.findOne;

  UsageModel.findOneAndUpdate = (async (
    filter: { userId: Types.ObjectId; billingPeriod: string },
    update: { $setOnInsert?: Partial<StoredUsage>; $inc?: { totalWordsUsed?: number; requestCount?: number } },
  ) => {
    const key = `${filter.userId.toString()}:${filter.billingPeriod}`;
    let doc = usages.get(key);
    if (!doc) {
      doc = {
        _id: new Types.ObjectId(),
        userId: filter.userId,
        totalWordsUsed: 0,
        requestCount: 0,
        billingPeriod: filter.billingPeriod,
        updatedAt: new Date(),
        ...update.$setOnInsert,
      };
      usages.set(key, doc);
    }
    if (update.$inc) {
      doc.totalWordsUsed += update.$inc.totalWordsUsed ?? 0;
      doc.requestCount += update.$inc.requestCount ?? 0;
      doc.updatedAt = new Date();
    }
    return doc;
  }) as unknown as typeof UsageModel.findOneAndUpdate;

  UsageModel.updateOne = (async (
    filter: { userId: Types.ObjectId; billingPeriod: string },
    update: { $inc?: { totalWordsUsed?: number; requestCount?: number } },
  ) => {
    const key = `${filter.userId.toString()}:${filter.billingPeriod}`;
    const doc = usages.get(key);
    if (!doc) return { modifiedCount: 0 };
    if (update.$inc) {
      doc.totalWordsUsed += update.$inc.totalWordsUsed ?? 0;
      doc.requestCount += update.$inc.requestCount ?? 0;
    }
    return { modifiedCount: 1 };
  }) as unknown as typeof UsageModel.updateOne;

  HumanizationHistoryModel.create = (async (entry: Omit<StoredHistory, '_id' | 'createdAt'>) => {
    const created: StoredHistory = {
      _id: new Types.ObjectId(),
      ...entry,
      createdAt: new Date(seqMs++),
    };
    histories.push(created);
    return created;
  }) as unknown as typeof HumanizationHistoryModel.create;

  HumanizationHistoryModel.find = ((filter: { userId: Types.ObjectId }) => {
    let items = histories.filter((h) => h.userId.equals(filter.userId));
    let skipCount = 0;
    let limitCount = items.length;
    const chain = {
      sort() {
        items = [...items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return chain;
      },
      skip(n: number) {
        skipCount = n;
        return chain;
      },
      limit(n: number) {
        limitCount = n;
        return chain;
      },
      async lean() {
        return items.slice(skipCount, skipCount + limitCount);
      },
    };
    return chain;
  }) as unknown as typeof HumanizationHistoryModel.find;

  HumanizationHistoryModel.countDocuments = (async (filter: { userId: Types.ObjectId }) => {
    return histories.filter((h) => h.userId.equals(filter.userId)).length;
  }) as unknown as typeof HumanizationHistoryModel.countDocuments;

  const resolver = async (ctx: { clerkUserId: string }) => ({
    email: `${ctx.clerkUserId}@staging.example.com`,
    name: `Stage ${ctx.clerkUserId}`,
  });

  // 1. Idempotent multi-account initialization
  const initA1 = await ensureUserInitialized({ clerkUserId: 'stage_user_a' }, resolver);
  const initA2 = await ensureUserInitialized({ clerkUserId: 'stage_user_a' }, resolver);
  const initB1 = await ensureUserInitialized({ clerkUserId: 'stage_user_b' }, resolver);
  assert.equal(initA1.created, true);
  assert.equal(initA2.created, false);
  assert.equal(initB1.created, true);
  assert.equal(users.size, 2);
  assert.equal(initA1.user.freeWordLimit, 300);

  // 2. Wire real Gemini provider (mocked SDK) + Express endpoints for Account A and Account B
  let geminiFailureMode: 'none' | 'timeout' | 'rate_limit' | 'unavailable' = 'none';
  const geminiProvider = new GeminiHumanizerProvider(
    {
      apiKey: 'fake-stage-key',
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 25,
      maxInputWords: 3000,
      maxOutputTokens: 12000,
    },
    {
      client: {
        models: {
          async generateContent(params) {
            if (geminiFailureMode === 'timeout') {
              throw new ApiError({ status: 504, message: 'Deadline exceeded' });
            }
            if (geminiFailureMode === 'rate_limit') {
              throw new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED' });
            }
            if (geminiFailureMode === 'unavailable') {
              throw new ApiError({ status: 503, message: 'Backend error' });
            }
            const rawInput = String(params.contents);
            const wordCount = rawInput.split(/\s+/).length;
            return {
              text: `Humanized clean draft (${wordCount} context tokens processed).`,
              modelVersion: 'gemini-3.5-flash-lite',
              candidates: [{ finishReason: FinishReason.STOP }],
              usageMetadata: { promptTokenCount: 110, candidatesTokenCount: 12, totalTokenCount: 122 },
            };
          },
        },
      },
    },
  );

  const executor = createHumanizeExecutor({
    getProvider: () => geminiProvider,
    reserveCredits: (ctx, text) => reserveWordCredits(ctx, text, resolver),
    commitCredits: commitWordCredits,
    refundCredits: refundWordCredits,
    saveHistory: async (entry) => {
      const doc = await HumanizationHistoryModel.create(entry);
      return { id: doc._id.toString(), createdAt: doc.createdAt };
    },
  });

  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers['x-test-user'];
    if (typeof header === 'string') {
      req.authContext = { clerkUserId: header };
    }
    next();
  });
  app.post('/api/v1/humanize', validateNoSpoofedIdentity, createHumanizeController(executor));
  app.get('/api/v1/dashboard', validateNoSpoofedIdentity, (req, res, next) => {
    req.authContext = req.authContext!;
    getAuthenticatedDashboard(req.authContext, 10, resolver)
      .then((data) => res.status(200).json({ success: true, data }))
      .catch(next);
  });
  app.get('/api/v1/history', validateNoSpoofedIdentity, (req, res, next) => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 2);
    getPaginatedHistory(req.authContext!, page, limit, resolver)
      .then((data) => res.status(200).json({ success: true, data }))
      .catch(next);
  });
  app.use(errorHandler);

  const server = app.listen(0);
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // 3. Test all 4 tones x 3 lengths (12 requests x 5 words = 60 words) on Account A
  for (const tone of HUMANIZE_TONES) {
    for (const length of HUMANIZE_LENGTHS) {
      const res = await fetch(`${baseUrl}/api/v1/humanize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-user': 'stage_user_a' },
        body: JSON.stringify({
          text: `Sample ${tone} ${length} passage text.`,
          tone,
          length,
        }),
      });
      assert.equal(res.status, 200);
    }
  }

  // 4. Pagination check on Account A (12 items -> page 1 of 6 with limit 2)
  const histPage1 = await fetch(`${baseUrl}/api/v1/history?page=1&limit=2`, {
    headers: { 'x-test-user': 'stage_user_a' },
  });
  const histPage2 = await fetch(`${baseUrl}/api/v1/history?page=2&limit=2`, {
    headers: { 'x-test-user': 'stage_user_a' },
  });
  assert.equal(histPage1.status, 200);
  assert.equal(histPage2.status, 200);
  const p1Data = (await histPage1.json()) as { data: { items: Array<{ id: string }>; pagination: { total: number; totalPages: number } } };
  const p2Data = (await histPage2.json()) as { data: { items: Array<{ id: string }> } };
  assert.equal(p1Data.data.pagination.total, 12);
  assert.equal(p1Data.data.pagination.totalPages, 6);
  assert.notEqual(p1Data.data.items[0]?.id, p2Data.data.items[0]?.id);

  // 5. Account B runs 1 rewrite (10 words) + verifies isolated dashboard & history
  await fetch(`${baseUrl}/api/v1/humanize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-user': 'stage_user_b' },
    body: JSON.stringify({
      text: 'Ten completely isolated beta account words written by second user.',
      tone: 'natural',
      length: 'balanced',
    }),
  });

  const dashBRes = await fetch(`${baseUrl}/api/v1/dashboard`, {
    headers: { 'x-test-user': 'stage_user_b' },
  });
  const dashB = (await dashBRes.json()) as {
    data: {
      user: { wordsUsed: number; remainingWords: number };
      history: Array<{ originalText: string }>;
    };
  };
  assert.equal(dashB.data.user.wordsUsed, 10);
  assert.equal(dashB.data.user.remainingWords, 290);
  assert.equal(dashB.data.history.length, 1);
  assert.match(dashB.data.history[0]!.originalText, /beta account/);

  // Account B blocked from spoofing Account A userId
  const spoofAttempt = await fetch(`${baseUrl}/api/v1/history?userId=${initA1.user.id}`, {
    headers: { 'x-test-user': 'stage_user_b' },
  });
  assert.equal(spoofAttempt.status, 400);

  // 6. Failed Gemini calls (timeout, rate limit, unavailable) on Account B refund reserved credits cleanly
  for (const mode of ['timeout', 'rate_limit', 'unavailable'] as const) {
    geminiFailureMode = mode;
    const failRes = await fetch(`${baseUrl}/api/v1/humanize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'stage_user_b' },
      body: JSON.stringify({
        text: 'Five words that fail safely.',
        tone: 'friendly',
        length: 'concise',
      }),
    });
    assert.ok([504, 429, 503].includes(failRes.status));
  }
  geminiFailureMode = 'none';
  assert.equal(users.get('stage_user_b')?.wordsUsed, 10);

  // 7. Account A reaches exact 300 lifetime words (60 used + 240 = 300 succeeds; 301 rejects 403)
  const remaining240Words = Array.from({ length: 240 }, (_, i) => `word${i}`).join(' ');
  const boundaryOk = await fetch(`${baseUrl}/api/v1/humanize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-user': 'stage_user_a' },
    body: JSON.stringify({ text: remaining240Words, tone: 'natural', length: 'balanced' }),
  });
  assert.equal(boundaryOk.status, 200);
  assert.equal(users.get('stage_user_a')?.wordsUsed, 300);

  const overFreeLimit = await fetch(`${baseUrl}/api/v1/humanize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-user': 'stage_user_a' },
    body: JSON.stringify({ text: 'One.', tone: 'natural', length: 'balanced' }),
  });
  assert.equal(overFreeLimit.status, 403);
  const overJson = (await overFreeLimit.json()) as { error: { code: string } };
  assert.equal(overJson.error.code, 'WORD_LIMIT_EXCEEDED');
});
