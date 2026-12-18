import { ALL_PRODUCT_IDS, type StorePrice } from "@/src/iap/products";

function offerTokenOf(
  entry: { offerTokenAndroid?: string | null } | null | undefined
): string {
  return (entry?.offerTokenAndroid || "").trim();
}

function displayPriceOf(item: Record<string, unknown>): string {
  const primary =
    typeof item.displayPrice === "string" ? item.displayPrice.trim() : "";
  if (primary) return primary;
  const localized =
    typeof item.localizedPriceIOS === "string" ? item.localizedPriceIOS.trim() : "";
  return localized;
}

export function pricesFromProductList(list: unknown[]): Record<string, StorePrice> {
  const allowed = new Set<string>(ALL_PRODUCT_IDS);
  const next: Record<string, StorePrice> = {};

  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : "";
    if (!allowed.has(id)) continue;

    const offers =
      "subscriptionOffers" in item && Array.isArray(item.subscriptionOffers)
        ? item.subscriptionOffers
        : null;
    const offer = offers?.find((entry) => offerTokenOf(entry as { offerTokenAndroid?: string }));

    next[id] = {
      id,
      displayPrice: displayPriceOf(item),
      offerTokenAndroid: offerTokenOf(offer as { offerTokenAndroid?: string }) || undefined,
    };
  }

  return next;
}

function mergePrices(
  base: Record<string, StorePrice>,
  extra: Record<string, StorePrice>
): Record<string, StorePrice> {
  return { ...base, ...extra };
}

const RETRY_DELAYS_MS = [0, 750, 2000, 4500];

export async function fetchCoupleStorePrices(
  store: typeof import("expo-iap")
): Promise<Record<string, StorePrice>> {
  let lastError: unknown;

  for (const delay of RETRY_DELAYS_MS) {
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    try {
      const subs = await store.fetchProducts({
        skus: ALL_PRODUCT_IDS,
        type: "subs",
      });
      let prices = pricesFromProductList(Array.isArray(subs) ? subs : []);

      if (Object.keys(prices).length < ALL_PRODUCT_IDS.length) {
        const all = await store.fetchProducts({
          skus: ALL_PRODUCT_IDS,
          type: "all",
        });
        prices = mergePrices(prices, pricesFromProductList(Array.isArray(all) ? all : []));
      }

      if (Object.keys(prices).length > 0) {
        return prices;
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) {
    throw lastError;
  }
  return {};
}