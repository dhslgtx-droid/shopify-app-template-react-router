import type { ChannelAdapter, ListingInput } from "./types";
import { publishToEbay, SCOPES as EBAY_SCOPES } from "./ebay";

const env = (name: string) => process.env[name] ?? "";

const isLive = () => process.env.MARKETPLACE_LIVE_PUBLISH === "true";

// Publishing is a dry run unless MARKETPLACE_LIVE_PUBLISH=true. Channels
// without a live implementation fail loudly in live mode instead of faking it.
function publishStub(channel: string, listing: ListingInput): string {
  if (isLive()) {
    throw new Error(`Live publishing to ${channel} is not implemented yet`);
  }
  return `dryrun-${channel}-${listing.id}`;
}

export const ebay: ChannelAdapter = {
  id: "ebay",
  label: "eBay",
  requiredEnv: ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET", "EBAY_RU_NAME"],
  // eBay identifies the redirect by its registered RuName, not the URL.
  buildAuthUrl(state) {
    const params = new URLSearchParams({
      client_id: env("EBAY_CLIENT_ID"),
      response_type: "code",
      redirect_uri: env("EBAY_RU_NAME"),
      scope: EBAY_SCOPES,
      state,
    });
    return `https://auth.ebay.com/oauth2/authorize?${params}`;
  },
  async exchangeCode(code) {
    const basic = Buffer.from(
      `${env("EBAY_CLIENT_ID")}:${env("EBAY_CLIENT_SECRET")}`,
    ).toString("base64");
    const res = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: env("EBAY_RU_NAME"),
      }),
    });
    if (!res.ok) throw new Error(`eBay token exchange failed (${res.status})`);
    const json = await res.json();
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresAt: new Date(Date.now() + json.expires_in * 1000),
    };
  },
  async publish(tokens, listing) {
    return isLive() ? publishToEbay(tokens, listing) : publishStub("ebay", listing);
  },
};

export const tiktokShop: ChannelAdapter = {
  id: "tiktok_shop",
  label: "TikTok Shop",
  requiredEnv: ["TIKTOK_SHOP_APP_KEY", "TIKTOK_SHOP_APP_SECRET", "TIKTOK_SHOP_SERVICE_ID"],
  buildAuthUrl(state) {
    const params = new URLSearchParams({
      service_id: env("TIKTOK_SHOP_SERVICE_ID"),
      state,
    });
    return `https://services.tiktokshop.com/open/authorize?${params}`;
  },
  async exchangeCode(code) {
    const params = new URLSearchParams({
      app_key: env("TIKTOK_SHOP_APP_KEY"),
      app_secret: env("TIKTOK_SHOP_APP_SECRET"),
      auth_code: code,
      grant_type: "authorized_code",
    });
    const res = await fetch(
      `https://auth.tiktok-shops.com/api/v2/token/get?${params}`,
    );
    const json = await res.json();
    if (!res.ok || json.code !== 0) {
      throw new Error(`TikTok Shop token exchange failed: ${json.message ?? res.status}`);
    }
    return {
      accessToken: json.data.access_token,
      refreshToken: json.data.refresh_token,
      expiresAt: new Date(json.data.access_token_expire_in * 1000),
      accountName: json.data.seller_name,
    };
  },
  async publish(_tokens, listing) {
    return publishStub("tiktok_shop", listing);
  },
};
