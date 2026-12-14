import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const envPath = path.join(backendRoot, '.env');

if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  dotenv.config();
}

export type NodeEnvironment = 'development' | 'production' | 'test';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AppConfig {
  readonly nodeEnv: NodeEnvironment;
  readonly host: string | undefined;
  readonly port: number;
  readonly apiPrefix: string;
  readonly appVersion: string;
  readonly corsOrigins: readonly string[];
  readonly logLevel: LogLevel;
  readonly trustProxy: number | false;
  readonly mongodb: {
    readonly uri: string | undefined;
    readonly dbName: string;
    readonly configured: boolean;
  };
  readonly clerk: {
    readonly secretKey: string | undefined;
    readonly publishableKey: string | undefined;
    readonly jwtKey: string | undefined;
    readonly authorizedParties: readonly string[];
    readonly configured: boolean;
  };
  readonly rateLimit: {
    readonly windowMs: number;
    readonly maxRequests: number;
    readonly sensitiveMaxRequests: number;
  };
  readonly ai: {
    readonly provider: string;
    readonly timeoutMs: number;
    readonly maxInputWords: number;
    readonly maxOutputTokens: number;
  };
  readonly gemini: {
    readonly apiKey: string | undefined;
    readonly model: string;
    readonly timeoutMs: number;
    readonly maxInputWords: number;
    readonly maxOutputTokens: number;
    readonly configured: boolean;
  };
  readonly openai: {
    readonly apiKey: string | undefined;
    readonly model: string;
    readonly timeoutMs: number;
    readonly maxInputWords: number;
    readonly maxOutputTokens: number;
    readonly configured: boolean;
  };
  readonly readiness: {
    readonly databaseConfigured: boolean;
    readonly authConfigured: boolean;
    readonly aiConfigured: boolean;
    readonly paymentsConfigured: boolean;
  };
  readonly razorpay: {
    readonly keyId: string | undefined;
    readonly keySecret: string | undefined;
    readonly webhookSecret: string | undefined;
    readonly currency: string;
    readonly totalCount: number;
    readonly plans: {
      readonly pro: {
        readonly planId: string | undefined;
        readonly yearlyPlanId: string | undefined;
        readonly pricePaise: number;
        readonly yearlyPricePaise: number;
        readonly wordLimit: number;
      };
      readonly premium: {
        readonly planId: string | undefined;
        readonly yearlyPlanId: string | undefined;
        readonly pricePaise: number;
        readonly yearlyPricePaise: number;
        readonly wordLimit: number;
      };
    };
    readonly configured: boolean;
    readonly webhookConfigured: boolean;
  };
  readonly appBaseUrl: string;
  readonly admin: {
    readonly email: string | undefined;
    readonly userIds: readonly string[];
    readonly supportEmail: string | undefined;
    readonly configured: boolean;
  };
  readonly manualPayments: {
    readonly upiId: string | undefined;
    readonly upiQrImagePath: string | undefined;
    readonly bankAccountName: string | undefined;
    readonly bankAccountNumber: string | undefined;
    readonly bankIfsc: string | undefined;
    readonly bankName: string | undefined;
    readonly screenshotsDir: string;
    readonly maxScreenshotBytes: number;
  };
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

function parseNodeEnv(value: string | undefined): NodeEnvironment {
  if (value === 'production' || value === 'test' || value === 'development') {
    return value;
  }
  return 'development';
}

function parseLogLevel(value: string | undefined): LogLevel {
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') {
    return value;
  }
  return 'info';
}

function parsePositiveInt(value: string | undefined, fallback: number, name: string): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${name} environment variable: "${value}"`);
  }
  return parsed;
}

function parsePort(value: string | undefined): number {
  const parsed = parsePositiveInt(value, 5000, 'PORT');
  if (parsed > 65535) {
    throw new Error(`Invalid PORT environment variable: "${value}"`);
  }
  return parsed;
}

function parseCommaList(value: string | undefined, fallback: string): readonly string[] {
  const raw = value ?? fallback;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function isNonEmpty(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseOptionalString(value: string | undefined): string | undefined {
  return isNonEmpty(value) ? value!.trim() : undefined;
}

function isConfiguredSecret(value: string | undefined): boolean {
  if (!isNonEmpty(value)) {
    return false;
  }
  const trimmed = value!.trim();
  return !/^(YOUR_|replace[-_]?with|<[^>]+>)/i.test(trimmed);
}

function parseTrustProxy(value: string | undefined, environment: NodeEnvironment): number | false {
  const trimmed = value?.trim();
  if (!trimmed) {
    return environment === 'production' ? 1 : false;
  }
  if (trimmed === 'false' || trimmed === '0') {
    return false;
  }
  if (trimmed === 'true') {
    return 1;
  }
  const parsed = Number(trimmed);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 10) {
    return parsed;
  }
  return environment === 'production' ? 1 : false;
}

function parseCorsOriginsForEnv(
  value: string | undefined,
  environment: NodeEnvironment,
): readonly string[] {
  const defaultValue = environment === 'production' ? '' : 'http://localhost:3000';
  const origins = parseCommaList(value, defaultValue);

  if (environment === 'production') {
    if (origins.length === 0) {
      throw new Error(
        'CORS_ORIGINS must explicitly list at least one HTTPS origin when NODE_ENV=production.',
      );
    }

    for (const origin of origins) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(origin);
      } catch {
        throw new Error(`Invalid CORS_ORIGINS URL in production: "${origin}"`);
      }

      if (parsedUrl.protocol !== 'https:') {
        throw new Error(
          `Production CORS_ORIGINS must use HTTPS: "${origin}"`,
        );
      }

      if (
        parsedUrl.hostname === 'localhost' ||
        parsedUrl.hostname === '127.0.0.1' ||
        parsedUrl.hostname === '::1'
      ) {
        throw new Error(
          `Production CORS_ORIGINS must not contain localhost URLs: "${origin}"`,
        );
      }
    }
  }

  return origins;
}

const nodeEnv = parseNodeEnv(process.env.NODE_ENV);
const corsOrigins = parseCorsOriginsForEnv(process.env.CORS_ORIGINS, nodeEnv);
const mongodbUri = parseOptionalString(process.env.MONGODB_URI);
const mongodbDbName = parseOptionalString(process.env.MONGODB_DB_NAME) ?? 'humanizeai';
const clerkSecretKey = parseOptionalString(process.env.CLERK_SECRET_KEY);
const clerkPublishableKey = parseOptionalString(process.env.CLERK_PUBLISHABLE_KEY);
const clerkJwtKey = parseOptionalString(process.env.CLERK_JWT_KEY)?.replace(/\\n/g, '\n');
const authorizedParties = parseCommaList(
  process.env.CLERK_AUTHORIZED_PARTIES,
  corsOrigins.join(','),
);
const aiProvider = (parseOptionalString(process.env.AI_PROVIDER) ?? 'gemini').toLowerCase();

const rawGeminiApiKey = parseOptionalString(process.env.GEMINI_API_KEY);
const geminiConfigured = isConfiguredSecret(rawGeminiApiKey);
const geminiApiKey = geminiConfigured ? rawGeminiApiKey : undefined;
const geminiModel = parseOptionalString(process.env.GEMINI_MODEL) ?? 'gemini-3.5-flash-lite';
const geminiTimeoutMs = parsePositiveInt(
  process.env.GEMINI_TIMEOUT_MS ?? process.env.AI_TIMEOUT_MS,
  60000,
  'GEMINI_TIMEOUT_MS',
);
const geminiMaxInputWords = parsePositiveInt(
  process.env.GEMINI_MAX_INPUT_WORDS ?? process.env.AI_MAX_INPUT_WORDS,
  3000,
  'GEMINI_MAX_INPUT_WORDS',
);
const geminiMaxOutputTokens = parsePositiveInt(
  process.env.GEMINI_MAX_OUTPUT_TOKENS ?? process.env.AI_MAX_OUTPUT_TOKENS,
  12000,
  'GEMINI_MAX_OUTPUT_TOKENS',
);

const rawOpenAiApiKey = parseOptionalString(process.env.OPENAI_API_KEY);
const openaiConfigured = isConfiguredSecret(rawOpenAiApiKey);
const openaiApiKey = openaiConfigured ? rawOpenAiApiKey : undefined;
const openaiModel = parseOptionalString(process.env.OPENAI_MODEL) ?? 'gpt-6.2-sol';
const openaiTimeoutMs = parsePositiveInt(
  process.env.OPENAI_TIMEOUT_MS ?? process.env.AI_TIMEOUT_MS,
  60000,
  'OPENAI_TIMEOUT_MS',
);
const openaiMaxInputWords = parsePositiveInt(
  process.env.OPENAI_MAX_INPUT_WORDS ?? process.env.AI_MAX_INPUT_WORDS,
  3000,
  'OPENAI_MAX_INPUT_WORDS',
);
const openaiMaxOutputTokens = parsePositiveInt(
  process.env.OPENAI_MAX_OUTPUT_TOKENS ?? process.env.AI_MAX_OUTPUT_TOKENS,
  12000,
  'OPENAI_MAX_OUTPUT_TOKENS',
);

const aiTimeoutMs =
  aiProvider === 'openai'
    ? openaiTimeoutMs
    : aiProvider === 'gemini'
      ? geminiTimeoutMs
      : parsePositiveInt(process.env.AI_TIMEOUT_MS, 60000, 'AI_TIMEOUT_MS');
const aiMaxInputWords =
  aiProvider === 'openai'
    ? openaiMaxInputWords
    : aiProvider === 'gemini'
      ? geminiMaxInputWords
      : parsePositiveInt(process.env.AI_MAX_INPUT_WORDS, 3000, 'AI_MAX_INPUT_WORDS');
const aiMaxOutputTokens =
  aiProvider === 'openai'
    ? openaiMaxOutputTokens
    : aiProvider === 'gemini'
      ? geminiMaxOutputTokens
      : parsePositiveInt(process.env.AI_MAX_OUTPUT_TOKENS, 12000, 'AI_MAX_OUTPUT_TOKENS');

const aiConfigured =
  aiProvider === 'gemini'
    ? geminiConfigured && geminiModel.length > 0
    : aiProvider === 'openai'
      ? openaiConfigured && openaiModel.length > 0
      : false;

const databaseConfigured = Boolean(mongodbUri);
const authConfigured = Boolean(clerkSecretKey || clerkJwtKey);

const rawRazorpayKeyId = parseOptionalString(process.env.RAZORPAY_KEY_ID);
const rawRazorpayKeySecret = parseOptionalString(process.env.RAZORPAY_KEY_SECRET);
const rawRazorpayWebhookSecret = parseOptionalString(process.env.RAZORPAY_WEBHOOK_SECRET);
const razorpayKeyId = isConfiguredSecret(rawRazorpayKeyId) ? rawRazorpayKeyId : undefined;
const razorpayKeySecret = isConfiguredSecret(rawRazorpayKeySecret)
  ? rawRazorpayKeySecret
  : undefined;
const razorpayWebhookSecret = isConfiguredSecret(rawRazorpayWebhookSecret)
  ? rawRazorpayWebhookSecret
  : undefined;
const razorpayCurrency = (parseOptionalString(process.env.RAZORPAY_CURRENCY) ?? 'INR').toUpperCase();
const razorpayTotalCount = parsePositiveInt(
  process.env.RAZORPAY_SUBSCRIPTION_TOTAL_COUNT,
  120,
  'RAZORPAY_SUBSCRIPTION_TOTAL_COUNT',
);
const rawProPlanId = parseOptionalString(process.env.RAZORPAY_PRO_PLAN_ID);
const rawProYearlyPlanId = parseOptionalString(process.env.RAZORPAY_PRO_YEARLY_PLAN_ID);
const rawPremiumPlanId = parseOptionalString(process.env.RAZORPAY_PREMIUM_PLAN_ID);
const rawPremiumYearlyPlanId = parseOptionalString(process.env.RAZORPAY_PREMIUM_YEARLY_PLAN_ID);
const razorpayProPlanId = isConfiguredSecret(rawProPlanId) ? rawProPlanId : undefined;
const razorpayProYearlyPlanId = isConfiguredSecret(rawProYearlyPlanId)
  ? rawProYearlyPlanId
  : undefined;
const razorpayPremiumPlanId = isConfiguredSecret(rawPremiumPlanId) ? rawPremiumPlanId : undefined;
const razorpayPremiumYearlyPlanId = isConfiguredSecret(rawPremiumYearlyPlanId)
  ? rawPremiumYearlyPlanId
  : undefined;
const razorpayProPricePaise = parsePositiveInt(
  process.env.RAZORPAY_PRO_PRICE_PAISE,
  39900,
  'RAZORPAY_PRO_PRICE_PAISE',
);
const razorpayProYearlyPricePaise = parsePositiveInt(
  process.env.RAZORPAY_PRO_YEARLY_PRICE_PAISE,
  299900,
  'RAZORPAY_PRO_YEARLY_PRICE_PAISE',
);
const razorpayPremiumPricePaise = parsePositiveInt(
  process.env.RAZORPAY_PREMIUM_PRICE_PAISE,
  69900,
  'RAZORPAY_PREMIUM_PRICE_PAISE',
);
const razorpayPremiumYearlyPricePaise = parsePositiveInt(
  process.env.RAZORPAY_PREMIUM_YEARLY_PRICE_PAISE,
  599900,
  'RAZORPAY_PREMIUM_YEARLY_PRICE_PAISE',
);
const razorpayProWordLimit = parsePositiveInt(
  process.env.RAZORPAY_PRO_WORD_LIMIT,
  30000,
  'RAZORPAY_PRO_WORD_LIMIT',
);
const razorpayPremiumWordLimit = parsePositiveInt(
  process.env.RAZORPAY_PREMIUM_WORD_LIMIT,
  100000,
  'RAZORPAY_PREMIUM_WORD_LIMIT',
);
const paymentsConfigured = Boolean(razorpayKeyId && razorpayKeySecret);
const webhookConfigured = Boolean(razorpayWebhookSecret);

const rawAppBaseUrl = parseOptionalString(process.env.APP_BASE_URL) ?? 'http://localhost:3000';
const appBaseUrl = rawAppBaseUrl.replace(/\/+$/, '');

const rawAdminEmail = parseOptionalString(process.env.ADMIN_EMAIL);
const adminEmail = isConfiguredSecret(rawAdminEmail) ? rawAdminEmail!.toLowerCase() : undefined;
const adminUserIds = parseCommaList(process.env.ADMIN_USER_IDS, '').filter((id) =>
  isConfiguredSecret(id),
);
const rawSupportEmail = parseOptionalString(process.env.SUPPORT_EMAIL);

const rawUpiId = parseOptionalString(process.env.UPI_ID);
const upiId = isConfiguredSecret(rawUpiId) ? rawUpiId : undefined;
const rawUpiQrImagePath = parseOptionalString(process.env.UPI_QR_IMAGE_PATH);
const upiQrImagePath = isConfiguredSecret(rawUpiQrImagePath) ? rawUpiQrImagePath : undefined;
const rawBankAccountName = parseOptionalString(process.env.BANK_ACCOUNT_NAME);
const bankAccountName = isConfiguredSecret(rawBankAccountName) ? rawBankAccountName : undefined;
const rawBankAccountNumber = parseOptionalString(process.env.BANK_ACCOUNT_NUMBER);
const bankAccountNumber = isConfiguredSecret(rawBankAccountNumber)
  ? rawBankAccountNumber
  : undefined;
const rawBankIfsc = parseOptionalString(process.env.BANK_IFSC);
const bankIfsc = isConfiguredSecret(rawBankIfsc) ? rawBankIfsc : undefined;
const rawBankName = parseOptionalString(process.env.BANK_NAME);
const bankName = isConfiguredSecret(rawBankName) ? rawBankName : undefined;

const rawScreenshotsDir = parseOptionalString(process.env.PAYMENT_SCREENSHOTS_DIR);
const screenshotsDir = rawScreenshotsDir
  ? path.resolve(backendRoot, rawScreenshotsDir)
  : path.join(backendRoot, 'storage', 'payment-screenshots');

const smtpHost = parseOptionalString(process.env.SMTP_HOST) ?? 'smtp.gmail.com';
const smtpPort = parsePositiveInt(process.env.SMTP_PORT, 465, 'SMTP_PORT');
const smtpSecure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE.trim() === 'true' : smtpPort === 465;
const rawSmtpUser = parseOptionalString(process.env.SMTP_USER);
const smtpUser = isConfiguredSecret(rawSmtpUser) ? rawSmtpUser : undefined;
const rawSmtpPass = parseOptionalString(process.env.SMTP_PASS);
const smtpPass = isConfiguredSecret(rawSmtpPass) ? rawSmtpPass : undefined;
const rawEmailFrom = parseOptionalString(process.env.EMAIL_FROM);
const emailFrom = isConfiguredSecret(rawEmailFrom)
  ? rawEmailFrom
  : smtpUser
    ? `Humanize AI <${smtpUser}>`
    : undefined;
const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass && emailFrom);
const supportEmail =
  (isConfiguredSecret(rawSupportEmail) ? rawSupportEmail : undefined) ?? emailFrom ?? adminEmail;

export const env: AppConfig = {
  nodeEnv,
  host: parseOptionalString(process.env.HOST),
  port: parsePort(process.env.PORT),
  apiPrefix: process.env.API_PREFIX?.trim() || '/api/v1',
  appVersion: process.env.npm_package_version ?? '0.1.0',
  corsOrigins,
  logLevel: parseLogLevel(process.env.LOG_LEVEL),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY, nodeEnv),
  mongodb: {
    uri: mongodbUri,
    dbName: mongodbDbName,
    configured: databaseConfigured,
  },
  clerk: {
    secretKey: clerkSecretKey,
    publishableKey: clerkPublishableKey,
    jwtKey: clerkJwtKey,
    authorizedParties,
    configured: authConfigured,
  },
  rateLimit: {
    windowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000, 'RATE_LIMIT_WINDOW_MS'),
    maxRequests: parsePositiveInt(process.env.RATE_LIMIT_MAX_REQUESTS, 120, 'RATE_LIMIT_MAX_REQUESTS'),
    sensitiveMaxRequests: parsePositiveInt(
      process.env.RATE_LIMIT_SENSITIVE_MAX_REQUESTS,
      30,
      'RATE_LIMIT_SENSITIVE_MAX_REQUESTS',
    ),
  },
  ai: {
    provider: aiProvider,
    timeoutMs: aiTimeoutMs,
    maxInputWords: aiMaxInputWords,
    maxOutputTokens: aiMaxOutputTokens,
  },
  gemini: {
    apiKey: geminiApiKey,
    model: geminiModel,
    timeoutMs: geminiTimeoutMs,
    maxInputWords: geminiMaxInputWords,
    maxOutputTokens: geminiMaxOutputTokens,
    configured: geminiConfigured,
  },
  openai: {
    apiKey: openaiApiKey,
    model: openaiModel,
    timeoutMs: openaiTimeoutMs,
    maxInputWords: openaiMaxInputWords,
    maxOutputTokens: openaiMaxOutputTokens,
    configured: openaiConfigured,
  },
  readiness: {
    databaseConfigured,
    authConfigured,
    aiConfigured,
    paymentsConfigured,
  },
  razorpay: {
    keyId: razorpayKeyId,
    keySecret: razorpayKeySecret,
    webhookSecret: razorpayWebhookSecret,
    currency: razorpayCurrency,
    totalCount: razorpayTotalCount,
    plans: {
      pro: {
        planId: razorpayProPlanId,
        yearlyPlanId: razorpayProYearlyPlanId,
        pricePaise: razorpayProPricePaise,
        yearlyPricePaise: razorpayProYearlyPricePaise,
        wordLimit: razorpayProWordLimit,
      },
      premium: {
        planId: razorpayPremiumPlanId,
        yearlyPlanId: razorpayPremiumYearlyPlanId,
        pricePaise: razorpayPremiumPricePaise,
        yearlyPricePaise: razorpayPremiumYearlyPricePaise,
        wordLimit: razorpayPremiumWordLimit,
      },
    },
    configured: paymentsConfigured,
    webhookConfigured,
  },
  appBaseUrl,
  admin: {
    email: adminEmail,
    userIds: adminUserIds,
    supportEmail,
    configured: Boolean(adminUserIds.length > 0 || adminEmail),
  },
  manualPayments: {
    upiId,
    upiQrImagePath,
    bankAccountName,
    bankAccountNumber,
    bankIfsc,
    bankName,
    screenshotsDir,
    maxScreenshotBytes: 5 * 1024 * 1024,
  },
  smtp: {
    host: smtpHost,
    port: smtpPort,
    secure: smtpSecure,
    user: smtpUser,
    pass: smtpPass,
    from: emailFrom,
    configured: smtpConfigured,
  },
};
