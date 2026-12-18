import { MONTHLY_PRODUCT_ID, YEARLY_PRODUCT_ID } from "@/src/iap/products";
import { pricesFromProductList } from "@/src/iap/storePrices";

describe("pricesFromProductList", () => {
  it("maps subscription products by id and displayPrice", () => {
    const prices = pricesFromProductList([
      { id: MONTHLY_PRODUCT_ID, displayPrice: "$3.00" },
      { id: YEARLY_PRODUCT_ID, displayPrice: "$15.00" },
    ]);

    expect(prices[MONTHLY_PRODUCT_ID]?.displayPrice).toBe("$3.00");
    expect(prices[YEARLY_PRODUCT_ID]?.displayPrice).toBe("$15.00");
  });

  it("falls back to localizedPriceIOS when displayPrice is empty", () => {
    const prices = pricesFromProductList([
      { id: MONTHLY_PRODUCT_ID, displayPrice: "", localizedPriceIOS: "$2.99" },
    ]);

    expect(prices[MONTHLY_PRODUCT_ID]?.displayPrice).toBe("$2.99");
  });

  it("ignores unrelated product ids", () => {
    const prices = pricesFromProductList([
      { id: "com.other.app.sub", displayPrice: "$9.99" },
    ]);
    expect(Object.keys(prices)).toHaveLength(0);
  });
});