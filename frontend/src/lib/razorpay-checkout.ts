import type { BillingVerifyPayload } from "@/types/api";

export interface RazorpayFailedEvent {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
  };
}

export interface RazorpayCheckoutOptions {
  readonly key: string;
  readonly subscription_id: string;
  readonly name: string;
  readonly description: string;
  readonly prefill?: {
    readonly name?: string;
    readonly email?: string;
  };
  readonly theme?: {
    readonly color?: string;
  };
  readonly handler: (response: BillingVerifyPayload) => void;
  readonly modal?: {
    readonly ondismiss?: () => void;
    readonly escape?: boolean;
  };
}

export interface RazorpayCheckoutInstance {
  open(): void;
  on(event: "payment.failed", handler: (response: RazorpayFailedEvent) => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckoutInstance;
  }
}

const RAZORPAY_CHECKOUT_SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

let scriptLoadPromise: Promise<void> | null = null;

/**
 * Dynamically loads Razorpay's official Checkout script on demand when a user initiates purchase.
 */
export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Razorpay Checkout requires a browser environment"));
  }

  if (window.Razorpay) {
    return Promise.resolve();
  }

  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_CHECKOUT_SCRIPT_URL}"]`,
    );

    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          scriptLoadPromise = null;
          reject(new Error("Unable to load Razorpay Checkout script"));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = RAZORPAY_CHECKOUT_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error("Unable to load Razorpay Checkout script"));
    };
    document.body.appendChild(script);
  });

  return scriptLoadPromise;
}
