import { createHmac, timingSafeEqual } from "crypto";
import { ebay, tiktokShop } from "./adapters";
import type { ChannelAdapter, ChannelId } from "./types";

export const channels: Record<ChannelId, ChannelAdapter> = {
  ebay,
  tiktok_shop: tiktokShop,
};

export function getChannel(id: string): ChannelAdapter | undefined {
  return Object.hasOwn(channels, id) ? channels[id as ChannelId] : undefined;
}

export function isConfigured(channel: ChannelAdapter) {
  return channel.requiredEnv.every((name) => Boolean(process.env[name]));
}

export function callbackUrl(channel: ChannelId) {
  return `${process.env.SHOPIFY_APP_URL}/marketplace/callback/${channel}`;
}

// The OAuth callback happens outside the embedded app, so the shop is carried
// in a signed, short-lived state value instead of a Shopify session.
const sign = (payload: string) =>
  createHmac("sha256", process.env.SHOPIFY_API_SECRET || "")
    .update(payload)
    .digest("hex");

export function createState(shop: string) {
  const payload = Buffer.from(
    JSON.stringify({ shop, exp: Date.now() + 10 * 60 * 1000 }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifyState(state: string | null): string | null {
  if (!state) return null;
  const [payload, signature] = state.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const { shop, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof shop === "string" && exp > Date.now() ? shop : null;
  } catch {
    return null;
  }
}
