import {
  load,
  type CashfreeCheckoutResult,
  type CashfreeInstance,
  type CashfreeMode,
} from "@cashfreepayments/cashfree-js";

export type { CashfreeCheckoutResult, CashfreeInstance, CashfreeMode };

const cachedSdkByMode = new Map<CashfreeMode, Promise<CashfreeInstance>>();

/**
 * Loads the official Cashfree JavaScript v3 SDK configured for Sandbox or Production.
 */
export async function loadCashfreeSdk(mode: CashfreeMode): Promise<CashfreeInstance> {
  if (typeof window === "undefined") {
    throw new Error("Cashfree Checkout requires a browser environment");
  }

  const existing = cachedSdkByMode.get(mode);
  if (existing) {
    return existing;
  }

  const sdkPromise = load({ mode }).then((instance) => {
    if (!instance) {
      cachedSdkByMode.delete(mode);
      throw new Error("Cashfree Checkout SDK failed to initialize in this browser");
    }
    return instance;
  });

  sdkPromise.catch(() => {
    cachedSdkByMode.delete(mode);
  });

  cachedSdkByMode.set(mode, sdkPromise);
  return sdkPromise;
}

export async function openCashfreeModalCheckout(params: {
  environment: CashfreeMode;
  paymentSessionId: string;
  returnUrl?: string;
}): Promise<CashfreeCheckoutResult> {
  const cashfree = await loadCashfreeSdk(params.environment);
  return cashfree.checkout({
    paymentSessionId: params.paymentSessionId,
    redirectTarget: "_modal",
    ...(params.returnUrl ? { returnUrl: params.returnUrl } : {}),
  });
}
