import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { channels } from "../channels";
import { approveAndPublish } from "../models/listing.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [listings, connections] = await Promise.all([
    db.listing.findMany({
      where: { shop: session.shop },
      include: { publications: true },
      orderBy: { createdAt: "desc" },
    }),
    db.marketplaceConnection.count({ where: { shop: session.shop } }),
  ]);
  return { listings, connections };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "create") {
    const title = String(form.get("title") ?? "").trim();
    const price = Number(form.get("price"));
    const quantity = Math.floor(Number(form.get("quantity") || 1));
    if (!title || !Number.isFinite(price) || price < 0 || !(quantity >= 0)) {
      return { error: "Title, a valid price and quantity are required." };
    }
    await db.listing.create({
      data: {
        shop: session.shop,
        title,
        description: String(form.get("description") ?? ""),
        price,
        quantity,
        imageUrl: String(form.get("imageUrl") ?? "").trim() || null,
      },
    });
    return { error: null };
  }

  if (intent === "approve") {
    try {
      await approveAndPublish(session.shop, String(form.get("id")));
      return { error: null };
    } catch (error) {
      if (error instanceof Response) throw error;
      return { error: error instanceof Error ? error.message : "Publishing failed" };
    }
  }

  throw new Response("Unknown intent", { status: 400 });
};

const channelLabel = (id: string) =>
  (channels as Record<string, { label: string }>)[id]?.label ?? id;

export default function Listings() {
  const { listings, connections } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();

  return (
    <s-page heading="Listings">
      {connections === 0 && (
        <s-banner tone="warning">
          No marketplaces connected yet.{" "}
          <s-link href="/app/connections">Connect a marketplace</s-link> to publish.
        </s-banner>
      )}
      {result?.error && <s-banner tone="critical">{result.error}</s-banner>}

      <s-section heading="New listing">
        <Form method="post">
          <input type="hidden" name="intent" value="create" />
          <s-stack gap="base">
            <s-text-field label="Title" name="title" required />
            <s-text-area label="Description" name="description" />
            <s-number-field label="Price" name="price" min={0} required />
            <s-number-field label="Quantity" name="quantity" min={0} value="1" />
            <s-text-field label="Image URL" name="imageUrl" />
            <s-button type="submit" variant="primary">Save draft</s-button>
          </s-stack>
        </Form>
      </s-section>

      {listings.map((listing) => (
        <s-section key={listing.id} heading={listing.title}>
          <s-stack gap="small">
            <s-paragraph>
              ${listing.price.toFixed(2)} · qty {listing.quantity} · {listing.status}
            </s-paragraph>
            {listing.publications.map((p) => (
              <s-paragraph key={p.id}>
                {channelLabel(p.channel)}: {p.status}
                {p.error ? ` (${p.error})` : ""}
              </s-paragraph>
            ))}
            {listing.status !== "published" && (
              <Form method="post">
                <input type="hidden" name="intent" value="approve" />
                <input type="hidden" name="id" value={listing.id} />
                <s-button type="submit" variant="primary">
                  {listing.status === "draft"
                    ? "Approve & publish to all"
                    : "Retry failed channels"}
                </s-button>
              </Form>
            )}
          </s-stack>
        </s-section>
      ))}
    </s-page>
  );
}
