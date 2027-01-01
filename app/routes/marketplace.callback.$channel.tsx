import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import db from "../db.server";
import { callbackUrl, getChannel, verifyState } from "../channels";

// Unauthenticated OAuth redirect target; the shop comes from the signed state.
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const channel = getChannel(params.channel ?? "");
  const url = new URL(request.url);
  const shop = verifyState(url.searchParams.get("state"));
  const code = url.searchParams.get("code");
  if (!channel || !shop || !code) {
    throw new Response("Invalid marketplace authorization response", { status: 400 });
  }

  const tokens = await channel.exchangeCode(code, callbackUrl(channel.id));
  const data = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken ?? null,
    expiresAt: tokens.expiresAt ?? null,
    accountName: tokens.accountName ?? null,
  };
  await db.marketplaceConnection.upsert({
    where: { shop_channel: { shop, channel: channel.id } },
    create: { shop, channel: channel.id, ...data },
    update: data,
  });

  return redirect(
    `https://${shop}/admin/apps/${process.env.SHOPIFY_API_KEY}/app/connections`,
  );
};
