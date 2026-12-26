import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requestedEnvFile = process.env.BACKEND_ENV_FILE?.trim();
const envPath = requestedEnvFile
  ? path.isAbsolute(requestedEnvFile)
    ? requestedEnvFile
    : path.join(backendRoot, requestedEnvFile)
  : path.join(backendRoot, '.env');

if (requestedEnvFile) {
  if (!fs.existsSync(envPath)) {
    throw new Error(`Configured BACKEND_ENV_FILE does not exist: ${requestedEnvFile}`);
  }
  dotenv.config({ path: envPath });
} else if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  dotenv.config();
}

export type NodeEnvironment = 'development' | 'production' | 'test';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type CashfreeEnvironmentMode = 'sandbox' | 'production';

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
  readonly cashfree: {
    readonly environment: CashfreeEnvironmentMode;
    readonly clientId: string | undefined;
    readonly clientSecret: string | undefined;
    readonly apiVersion: string;
    readonly webhookSecret: string | undefined;
    readonly webhookToleranceSeconds: number;
    readonly currency: string;
    readonly fallbackCustomerPhone: string;
    readonly plans: {
      readonly pro: {
        readonly pricePaise: number;
        readonly yearlyPricePaise: number;
        readonly wordLimit: number;
      };
      readonly premium: {
        readonly pricePaise: number;
        readonly yearlyPricePaise: number;
        readonly wordLimit: number;
      };
    };
    readonly configured: boolean;
    readonly webhookConfigured: boolean;
    readonly environmentError: string | undefined;
  };
  readonly appBaseUrl: string;
  readonly admin: {
    readonly email: string | undefined;
    readonly userIds: readonly string[];
    readonly supportEmail: string | undefined;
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
        throw new Error(`Production CORS_ORIGINS must use HTTPS: "${origin}"`);
      }

      if (
        parsedUrl.hostname === 'localhost' ||
        parsedUrl.hostname === '127.0.0.1' ||
        parsedUrl.hostname === '::1'
      ) {
        throw new Error(`Production CORS_ORIGINS must not contain localhost URLs: "${origin}"`);
      }
    }
  }

  return origins;
}

function parseCashfreeApiVersion(value: string | undefined): string {
  const raw = parseOptionalString(value) ?? '2026-01-01';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new Error(`Invalid CASHFREE_API_VERSION environment variable: "${value}"`);
  }
  return raw;
}

function parseFallbackPhone(value: string | undefined): string {
  const digits = (parseOptionalString(value) ?? '9999999999').replace(/[^\d+]/g, '');
  return digits.length >= 10 ? digits : '9999999999';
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

const rawAppBaseUrl = parseOptionalString(process.env.APP_BASE_URL) ?? 'http://localhost:3000';
const appBaseUrl = rawAppBaseUrl.replace(/\/+$/, '');

export function validateCashfreeCredentialsForEnvironment(
  environment: CashfreeEnvironmentMode,
  credentials: {
    readonly clientId?: string;
    readonly clientSecret?: string;
    readonly webhookSecret?: string;
  },
): string | undefined {
  const clientId = credentials.clientId?.trim() ?? '';
  const clientSecret = credentials.clientSecret?.trim() ?? '';
  const webhookSecret = credentials.webhookSecret?.trim() ?? '';

  if (environment === 'production') {
    if (
      /^TEST\d/i.test(clientId) ||
      /^cfsk_ma_test_/i.test(clientSecret) ||
      /^cfsk_ma_test_/i.test(webhookSecret)
    ) {
      return 'Sandbox Cashfree credentials cannot be used when CASHFREE_ENVIRONMENT=production.';
    }
    return undefined;
  }

  if (/^cfsk_ma_prod_/i.test(clientSecret) || /^cfsk_ma_prod_/i.test(webhookSecret)) {
    return 'Production Cashfree credentials cannot be used when CASHFREE_ENVIRONMENT=sandbox.';
  }

  return undefined;
}

export function validateCashfreeEnvironmentSetting(params: {
  readonly rawEnvironment: string | undefined;
  readonly nodeEnv: NodeEnvironment;
  readonly appBaseUrl: string;
  readonly allowProductionOverride?: string;
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly webhookSecret?: string;
}): {
  readonly environment: CashfreeEnvironmentMode;
  readonly environmentError: string | undefined;
} {
  const normalized = (params.rawEnvironment ?? 'sandbox').trim().toLowerCase();
  const isProd = normalized === 'production' || normalized === 'prod';
  const isSandbox = normalized === '' || normalized === 'sandbox' || normalized === 'test';

  if (!isProd && !isSandbox) {
    return {
      environment: 'sandbox',
      environmentError: `Invalid CASHFREE_ENVIRONMENT value "${params.rawEnvironment}". Expected "sandbox" or "production".`,
    };
  }

  if (isProd) {
    if (params.nodeEnv !== 'production') {
      return {
        environment: 'production',
        environmentError:
          'CASHFREE_ENVIRONMENT=production cannot be activated when NODE_ENV is not "production". Use "sandbox" for local development and testing.',
      };
    }

    if (params.allowProductionOverride?.trim().toLowerCase() !== 'true') {
      return {
        environment: 'production',
        environmentError:
          'CASHFREE_ENVIRONMENT=production is blocked unless ALLOW_CASHFREE_PRODUCTION=true is explicitly set.',
      };
    }

    if (
      !params.appBaseUrl.startsWith('https://') ||
      /\/\/(localhost|127\.0\.0\.1|::1)(:|\/|$)/i.test(params.appBaseUrl)
    ) {
      return {
        environment: 'production',
        environmentError:
          'CASHFREE_ENVIRONMENT=production requires a non-localhost HTTPS APP_BASE_URL.',
      };
    }

    const credentialError = validateCashfreeCredentialsForEnvironment('production', {
      clientId: params.clientId,
      clientSecret: params.clientSecret,
      webhookSecret: params.webhookSecret,
    });
    return { environment: 'production', environmentError: credentialError };
  }

  const credentialError = validateCashfreeCredentialsForEnvironment('sandbox', {
    clientId: params.clientId,
    clientSecret: params.clientSecret,
    webhookSecret: params.webhookSecret,
  });
  return { environment: 'sandbox', environmentError: credentialError };
}

const rawCashfreeClientId = parseOptionalString(process.env.CASHFREE_CLIENT_ID);
const rawCashfreeClientSecret = parseOptionalString(process.env.CASHFREE_CLIENT_SECRET);
const rawCashfreeWebhookSecret = parseOptionalString(process.env.CASHFREE_WEBHOOK_SECRET);

const cashfreeClientId = isConfiguredSecret(rawCashfreeClientId) ? rawCashfreeClientId : undefined;
const cashfreeClientSecret = isConfiguredSecret(rawCashfreeClientSecret)
  ? rawCashfreeClientSecret
  : undefined;
const cashfreeWebhookSecret = isConfiguredSecret(rawCashfreeWebhookSecret)
  ? rawCashfreeWebhookSecret
  : undefined;

const cashfreeEnvValidation = validateCashfreeEnvironmentSetting({
  rawEnvironment: process.env.CASHFREE_ENVIRONMENT,
  nodeEnv,
  appBaseUrl,
  allowProductionOverride: process.env.ALLOW_CASHFREE_PRODUCTION,
  clientId: cashfreeClientId,
  clientSecret: cashfreeClientSecret,
  webhookSecret: cashfreeWebhookSecret,
});
const cashfreeEnvironment = cashfreeEnvValidation.environment;
const cashfreeEnvironmentError = cashfreeEnvValidation.environmentError;

const cashfreeApiVersion = parseCashfreeApiVersion(process.env.CASHFREE_API_VERSION);
const cashfreeWebhookToleranceSeconds = parsePositiveInt(
  process.env.CASHFREE_WEBHOOK_TOLERANCE_SECONDS,
  600,
  'CASHFREE_WEBHOOK_TOLERANCE_SECONDS',
);
const cashfreeCurrency = (parseOptionalString(process.env.CASHFREE_CURRENCY) ?? 'INR').toUpperCase();
const cashfreeFallbackPhone = parseFallbackPhone(process.env.CASHFREE_FALLBACK_CUSTOMER_PHONE);

const cashfreeProPricePaise = parsePositiveInt(
  process.env.CASHFREE_PRO_PRICE_PAISE,
  39900,
  'CASHFREE_PRO_PRICE_PAISE',
);
const cashfreeProYearlyPricePaise = parsePositiveInt(
  process.env.CASHFREE_PRO_YEARLY_PRICE_PAISE,
  299900,
  'CASHFREE_PRO_YEARLY_PRICE_PAISE',
);
const cashfreeProWordLimit = parsePositiveInt(
  process.env.CASHFREE_PRO_WORD_LIMIT,
  30000,
  'CASHFREE_PRO_WORD_LIMIT',
);
const cashfreePremiumPricePaise = parsePositiveInt(
  process.env.CASHFREE_PREMIUM_PRICE_PAISE,
  69900,
  'CASHFREE_PREMIUM_PRICE_PAISE',
);
const cashfreePremiumYearlyPricePaise = parsePositiveInt(
  process.env.CASHFREE_PREMIUM_YEARLY_PRICE_PAISE,
  599900,
  'CASHFREE_PREMIUM_YEARLY_PRICE_PAISE',
);
const cashfreePremiumWordLimit = parsePositiveInt(
  process.env.CASHFREE_PREMIUM_WORD_LIMIT,
  100000,
  'CASHFREE_PREMIUM_WORD_LIMIT',
);

const paymentsConfigured = Boolean(
  cashfreeClientId && cashfreeClientSecret && !cashfreeEnvironmentError,
);
const webhookConfigured = Boolean(cashfreeWebhookSecret || cashfreeClientSecret);

const rawAdminEmail = parseOptionalString(process.env.ADMIN_EMAIL);
const adminEmail = isConfiguredSecret(rawAdminEmail) ? rawAdminEmail!.toLowerCase() : undefined;
const adminUserIds = parseCommaList(process.env.ADMIN_USER_IDS, '').filter((id) =>
  isConfiguredSecret(id),
);
const rawSupportEmail = parseOptionalString(process.env.SUPPORT_EMAIL);
const supportEmail =
  (isConfiguredSecret(rawSupportEmail) ? rawSupportEmail : undefined) ?? adminEmail;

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
    windowMs: parsePositiveInt(
      process.env.RATE_LIMIT_WINDOW_MS,
      15 * 60 * 1000,
      'RATE_LIMIT_WINDOW_MS',
    ),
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
  cashfree: {
    environment: cashfreeEnvironment,
    clientId: cashfreeClientId,
    clientSecret: cashfreeClientSecret,
    apiVersion: cashfreeApiVersion,
    webhookSecret: cashfreeWebhookSecret,
    webhookToleranceSeconds: cashfreeWebhookToleranceSeconds,
    currency: cashfreeCurrency,
    fallbackCustomerPhone: cashfreeFallbackPhone,
    plans: {
      pro: {
        pricePaise: cashfreeProPricePaise,
        yearlyPricePaise: cashfreeProYearlyPricePaise,
        wordLimit: cashfreeProWordLimit,
      },
      premium: {
        pricePaise: cashfreePremiumPricePaise,
        yearlyPricePaise: cashfreePremiumYearlyPricePaise,
        wordLimit: cashfreePremiumWordLimit,
      },
    },
    configured: paymentsConfigured,
    webhookConfigured,
    environmentError: cashfreeEnvironmentError,
  },
  appBaseUrl,
  admin: {
    email: adminEmail,
    userIds: adminUserIds,
    supportEmail,
    configured: Boolean(adminUserIds.length > 0 || adminEmail),
  },
};
