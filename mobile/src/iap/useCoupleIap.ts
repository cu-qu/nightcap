import { getUserFriendlyErrorMessage } from "expo-iap";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import { verifyStorePurchase } from "@/src/api/billing";
import {
  acquireIapConnection,
  preloadIapModule,
  releaseIapConnection,
} from "@/src/iap/iapConnection";
import {
  ALL_PRODUCT_IDS,
  MONTHLY_PRODUCT_ID,
  YEARLY_PRODUCT_ID,
  type StorePrice,
} from "@/src/iap/products";
import { fetchCoupleStorePrices } from "@/src/iap/storePrices";
import type { User } from "@/src/types/api";

export type { StorePrice } from "@/src/iap/products";

export const IAP_SUPPORTED = Platform.OS === "ios" || Platform.OS === "android";

type CoupleIap = {
  ready: boolean;
  supported: boolean;
  busy: boolean;
  productsLoading: boolean;
  productsError: string | null;
  prices: Record<string, StorePrice>;
  subscribe: (productId: string) => Promise<void>;
  restore: () => Promise<boolean>;
  redeemCode: () => Promise<void>;
  manage: () => Promise<void>;
  reloadProducts: () => Promise<void>;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function accountToken(user: User | null | undefined): string | undefined {
  const candidate = user?.partnership?.uuid || (user?.id != null ? String(user.id) : "");
  return UUID_RE.test(candidate) ? candidate : undefined;
}

function emptyProductsMessage(): string {
  if (Platform.OS === "ios") {
    return "NightCap could not load subscription prices from the App Store. Check your connection and tap Retry, or try again in a moment.";
  }
  return "NightCap could not load subscription prices from the Play Store. Check your connection and tap Retry.";
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  try {
    const friendly = getUserFriendlyErrorMessage(error as Error);
    if (friendly) return friendly;
  } catch {
    // use fallback
  }
  return fallback;
}

export function useCoupleIap(options: {
  user: User | null | undefined;
  onEntitled: () => Promise<void> | void;
  onError?: (message: string) => void;
}): CoupleIap {
  const { user, onEntitled, onError } = options;
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [productsLoading, setProductsLoading] = useState(IAP_SUPPORTED);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, StorePrice>>({});
  const iapRef = useRef<null | typeof import("expo-iap")>(null);
  const onEntitledRef = useRef(onEntitled);
  const onErrorRef = useRef(onError);
  const userRef = useRef(user);

  onEntitledRef.current = onEntitled;
  onErrorRef.current = onError;
  userRef.current = user;

  const verifyPurchase = useCallback(async (purchase: {
    productId?: string | null;
    purchaseToken?: string | null;
    isSuspendedAndroid?: boolean | null;
  }) => {
    if (purchase.isSuspendedAndroid) return false;
    const token = purchase.purchaseToken || "";
    if (!token) {
      onErrorRef.current?.("That purchase is missing a receipt. Try Restore.");
      return false;
    }
    const platform = Platform.OS === "ios" ? "apple" : "google";
    await verifyStorePurchase({
      platform,
      purchase_token: token,
      product_id: purchase.productId || undefined,
    });
    await onEntitledRef.current();
    return true;
  }, []);

  const loadProducts = useCallback(async (store: typeof import("expo-iap")) => {
    setProductsLoading(true);
    setProductsError(null);
    try {
      const next = await fetchCoupleStorePrices(store);
      setPrices(next);
      if (Object.keys(next).length === 0) {
        const message = emptyProductsMessage();
        setProductsError(message);
        onErrorRef.current?.(message);
      }
    } catch (error) {
      const message = errorMessage(error, emptyProductsMessage());
      setPrices({});
      setProductsError(message);
      onErrorRef.current?.(message);
    } finally {
      setProductsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!IAP_SUPPORTED) {
      setProductsLoading(false);
      return;
    }
    let cancelled = false;
    let acquired = false;
    let removePurchase: undefined | (() => void);
    let removeError: undefined | (() => void);

    void (async () => {
      try {
        const store = await preloadIapModule();
        if (cancelled) return;

        const purchaseSub = store.purchaseUpdatedListener(async (purchase) => {
          try {
            const ok = await verifyPurchase(purchase);
            if (ok) {
              await store.finishTransaction({ purchase, isConsumable: false });
            }
          } catch (e) {
            onErrorRef.current?.(
              e instanceof Error ? e.message : "Could not verify that purchase."
            );
          } finally {
            setBusy(false);
          }
        });
        const errorSub = store.purchaseErrorListener((error) => {
          setBusy(false);
          const cancelledPurchase =
            error?.code === "user-cancelled" ||
            String(error?.code || "").toLowerCase().includes("cancel");
          if (cancelledPurchase) return;
          onErrorRef.current?.(error.message || "Purchase failed.");
        });
        removePurchase =
          typeof purchaseSub === "function"
            ? purchaseSub
            : () => purchaseSub?.remove?.();
        removeError =
          typeof errorSub === "function" ? errorSub : () => errorSub?.remove?.();

        await acquireIapConnection();
        acquired = true;
        if (cancelled) return;

        iapRef.current = store;
        if (!cancelled) setReady(true);

        if (!cancelled) {
          await loadProducts(store);
        }
      } catch (error) {
        iapRef.current = null;
        if (!cancelled) {
          setReady(false);
          const message = errorMessage(
            error,
            "Purchases need a development or App Store build — they are not available in Expo Go."
          );
          setProductsError(message);
          setProductsLoading(false);
          onErrorRef.current?.(message);
        }
        if (acquired) releaseIapConnection();
      }
    })();

    return () => {
      cancelled = true;
      removePurchase?.();
      removeError?.();
      iapRef.current = null;
      if (acquired) releaseIapConnection();
    };
  }, [loadProducts, verifyPurchase]);

  const reloadProducts = useCallback(async () => {
    const store = iapRef.current;
    if (!store) {
      onErrorRef.current?.(
        "Purchases need a development or App Store build — they are not available in Expo Go."
      );
      return;
    }
    await loadProducts(store);
  }, [loadProducts]);

  const subscribe = useCallback(async (productId: string) => {
    if (!IAP_SUPPORTED) {
      onErrorRef.current?.(
        "Subscribe on the iPhone or Android app. Web billing is not available yet."
      );
      return;
    }
    const iap = iapRef.current;
    if (!iap) {
      onErrorRef.current?.(
        "Purchases need a development or App Store build — they are not available in Expo Go."
      );
      return;
    }
    if (!ALL_PRODUCT_IDS.includes(productId)) {
      onErrorRef.current?.("Unknown subscription plan.");
      return;
    }
    setBusy(true);
    try {
      const price = prices[productId];
      const token = accountToken(userRef.current);
      await iap.requestPurchase({
        type: "subs",
        request: {
          apple: {
            sku: productId,
            ...(token ? { appAccountToken: token } : {}),
          },
          google: {
            skus: [productId],
            ...(token ? { obfuscatedAccountId: token.slice(0, 64) } : {}),
            ...(price?.offerTokenAndroid
              ? { subscriptionOffers: [{ sku: productId, offerToken: price.offerTokenAndroid }] }
              : {}),
          },
        },
      });
    } catch (e) {
      setBusy(false);
      onErrorRef.current?.(e instanceof Error ? e.message : "Could not start the purchase.");
    }
  }, [prices]);

  const restore = useCallback(async () => {
    if (!IAP_SUPPORTED) {
      onErrorRef.current?.("Restore purchases on the iPhone or Android app.");
      return false;
    }
    const iap = iapRef.current;
    if (!iap) {
      onErrorRef.current?.("Purchases need a development or App Store build.");
      return false;
    }
    setBusy(true);
    try {
      const purchases = await iap.getAvailablePurchases();
      let restored = false;
      for (const purchase of purchases || []) {
        try {
          const ok = await verifyPurchase(purchase);
          if (ok) {
            await iap.finishTransaction({ purchase, isConsumable: false });
            restored = true;
          }
        } catch {
          // try the next receipt
        }
      }
      if (!restored) {
        onErrorRef.current?.("No NightCap subscription found for this store account.");
      }
      return restored;
    } catch (e) {
      onErrorRef.current?.(e instanceof Error ? e.message : "Could not restore purchases.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [verifyPurchase]);

  const redeemCode = useCallback(async () => {
    if (Platform.OS !== "ios") {
      onErrorRef.current?.(
        "Apple offer codes redeem on iPhone. Google Play promo codes redeem in the Play Store app."
      );
      return;
    }
    const iap = iapRef.current;
    if (!iap?.openRedeemOfferCode) {
      onErrorRef.current?.("Offer codes need an App Store build.");
      return;
    }
    setBusy(true);
    try {
      const purchase = await iap.openRedeemOfferCode();
      if (purchase && (await verifyPurchase(purchase))) {
        await iap.finishTransaction({ purchase, isConsumable: false });
        return;
      }
      const purchases = await iap.getAvailablePurchases();
      for (const item of purchases || []) {
        try {
          const ok = await verifyPurchase(item);
          if (ok) {
            await iap.finishTransaction({ purchase: item, isConsumable: false });
            return;
          }
        } catch {
          // try the next receipt
        }
      }
    } catch (e) {
      onErrorRef.current?.(
        e instanceof Error ? e.message : "Could not open Apple's redeem sheet."
      );
    } finally {
      setBusy(false);
    }
  }, [verifyPurchase]);

  const manage = useCallback(async () => {
    const iap = iapRef.current;
    if (iap?.deepLinkToSubscriptions) {
      await iap.deepLinkToSubscriptions({
        skuAndroid: prices[YEARLY_PRODUCT_ID]?.id || MONTHLY_PRODUCT_ID,
      });
      return;
    }
    const { Linking } = await import("react-native");
    await Linking.openURL(
      Platform.OS === "ios"
        ? "https://apps.apple.com/account/subscriptions"
        : "https://play.google.com/store/account/subscriptions"
    );
  }, [prices]);

  return {
    ready,
    supported: IAP_SUPPORTED,
    busy,
    productsLoading,
    productsError,
    prices,
    subscribe,
    restore,
    redeemCode,
    manage,
    reloadProducts,
  };
}