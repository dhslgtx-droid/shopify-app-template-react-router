import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import {
  callbackUrl,
  channels,
  createState,
  getChannel,
  isConfigured,
} from "../channels";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const connections = await db.marketplaceConnection.findMany({
    where: { shop: session.shop },
    select: { channel: true, accountName: true },
  });
  return {
    channels: Object.values(channels).map((c) => ({
      id: c.id,
      label: c.label,
      configured: isConfigured(c),
      connection: connections.find((conn) => conn.channel === c.id) ?? null,
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, redirect } = await authenticate.admin(request);
  const form = await request.formData();
  const channel = getChannel(String(form.get("channel")));
  if (!channel) throw new Response("Unknown channel", { status: 400 });

  if (form.get("intent") === "disconnect") {
    await db.marketplaceConnection.deleteMany({
      where: { shop: session.shop, channel: channel.id },
    });
    return null;
  }

  if (!isConfigured(channel)) {
    throw new Response(`${channel.label} credentials are not configured`, { status: 400 });
  }
  return redirect(
    channel.buildAuthUrl(createState(session.shop), callbackUrl(channel.id)),
    { target: "_top" },
  );
};

export default function Connections() {
  const { channels } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Marketplace connections">
      {channels.map((channel) => (
        <s-section key={channel.id} heading={channel.label}>
          <Form method="post">
            <input type="hidden" name="channel" value={channel.id} />
            <input
              type="hidden"
              name="intent"
              value={channel.connection ? "disconnect" : "connect"}
            />
            <s-stack gap="base">
              {channel.connection ? (
                <>
                  <s-paragraph>
                    Connected
                    {channel.connection.accountName
                      ? ` as ${channel.connection.accountName}`
                      : ""}
                    .
                  </s-paragraph>
                  <s-button type="submit" tone="critical">
                    Disconnect
                  </s-button>
                </>
              ) : channel.configured ? (
                <s-button type="submit" variant="primary">
                  Connect {channel.label}
                </s-button>
              ) : (
                <s-paragraph>
                  Not available: the {channel.label} API credentials are not set on
                  the server.
                </s-paragraph>
              )}
            </s-stack>
          </Form>
        </s-section>
      ))}
    </s-page>
  );
}
