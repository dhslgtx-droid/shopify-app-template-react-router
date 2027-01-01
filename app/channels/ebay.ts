import type { ChannelTokens, ListingInput } from "./types";

const API = "https://api.ebay.com";
const MARKETPLACE_ID = "EBAY_US";

const basicAuth = () =>
  Buffer.from(
    `${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`,
  ).toString("base64");

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body),
  });
  if (!res.ok) throw new Error(`eBay token request failed (${res.status})`);
  return (await res.json()) as { access_token: string };
}

// User access tokens last ~2 hours; the refresh token lasts ~18 months.
async function userToken(tokens: ChannelTokens) {
  const expired = tokens.expiresAt && tokens.expiresAt.getTime() < Date.now() + 60_000;
  if (!expired) return tokens.accessToken;
  if (!tokens.refreshToken) throw new Error("eBay token expired; reconnect eBay");
  const json = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: tokens.refreshToken,
    scope: SCOPES,
  });
  return json.access_token;
}

export const SCOPES = [
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
].join(" ");

async function ebayFetch<T>(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T | null> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Content-Language": "en-US",
      ...init.headers,
    },
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = json?.errors?.map((e: { message: string }) => e.message).join("; ");
    throw new Error(`eBay ${res.status}: ${message ?? path}`);
  }
  return json;
}

async function firstPolicyId(token: string, kind: string, listKey: string, idKey: string) {
  const json = await ebayFetch<Record<string, Record<string, string>[]>>(
    token,
    `/sell/account/v1/${kind}_policy?marketplace_id=${MARKETPLACE_ID}`,
  );
  const id = json?.[listKey]?.[0]?.[idKey];
  if (!id) throw new Error(`No eBay ${kind} policy found; create one in Seller Hub`);
  return id;
}

async function suggestCategoryId(title: string) {
  const { access_token } = await tokenRequest({
    grant_type: "client_credentials",
    scope: `${API}/oauth/api_scope`,
  });
  const json = await ebayFetch<{
    categorySuggestions?: { category: { categoryId: string } }[];
  }>(
    access_token,
    `/commerce/taxonomy/v1/category_tree/0/get_category_suggestions?q=${encodeURIComponent(title)}`,
  );
  const id = json?.categorySuggestions?.[0]?.category.categoryId;
  if (!id) throw new Error("eBay could not suggest a category for this title");
  return id;
}

/**
 * Publishes via the Inventory API: inventory item -> offer -> publishOffer.
 * Relies on the seller's first business policies and first inventory location.
 * Category-specific required item aspects are not collected yet, so eBay may
 * reject some categories; the error is surfaced on the listing.
 */
export async function publishToEbay(tokens: ChannelTokens, listing: ListingInput) {
  const token = await userToken(tokens);
  const sku = `shopify-${listing.id}`;

  const [fulfillmentPolicyId, paymentPolicyId, returnPolicyId, categoryId, locations] =
    await Promise.all([
      firstPolicyId(token, "fulfillment", "fulfillmentPolicies", "fulfillmentPolicyId"),
      firstPolicyId(token, "payment", "paymentPolicies", "paymentPolicyId"),
      firstPolicyId(token, "return", "returnPolicies", "returnPolicyId"),
      suggestCategoryId(listing.title),
      ebayFetch<{ locations?: { merchantLocationKey: string }[] }>(
        token,
        "/sell/inventory/v1/location",
      ),
    ]);
  const merchantLocationKey = locations?.locations?.[0]?.merchantLocationKey;
  if (!merchantLocationKey) {
    throw new Error("No eBay inventory location found; create one first");
  }

  await ebayFetch(token, `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, {
    method: "PUT",
    body: JSON.stringify({
      condition: "USED_EXCELLENT",
      availability: { shipToLocationAvailability: { quantity: listing.quantity } },
      product: {
        title: listing.title.slice(0, 80),
        description: listing.description || listing.title,
        imageUrls: listing.imageUrl ? [listing.imageUrl] : [],
      },
    }),
  });

  const offer = await ebayFetch<{ offerId: string }>(token, "/sell/inventory/v1/offer", {
    method: "POST",
    body: JSON.stringify({
      sku,
      marketplaceId: MARKETPLACE_ID,
      format: "FIXED_PRICE",
      availableQuantity: listing.quantity,
      categoryId,
      listingDescription: listing.description || listing.title,
      listingPolicies: { fulfillmentPolicyId, paymentPolicyId, returnPolicyId },
      merchantLocationKey,
      pricingSummary: { price: { value: listing.price.toFixed(2), currency: "USD" } },
    }),
  });

  const published = await ebayFetch<{ listingId: string }>(
    token,
    `/sell/inventory/v1/offer/${offer!.offerId}/publish`,
    { method: "POST" },
  );
  return published!.listingId;
}
