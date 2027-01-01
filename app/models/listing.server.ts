import db from "../db.server";
import { getChannel } from "../channels";

/**
 * Approves a listing and publishes it to every connected marketplace at once.
 * Each channel is independent: failures are recorded per channel and can be
 * retried by calling this again (already-published channels are skipped).
 */
export async function approveAndPublish(shop: string, listingId: string) {
  const listing = await db.listing.findFirst({
    where: { id: listingId, shop },
    include: { publications: true },
  });
  if (!listing) throw new Response("Listing not found", { status: 404 });

  const connections = await db.marketplaceConnection.findMany({ where: { shop } });
  if (connections.length === 0) {
    throw new Error("Connect at least one marketplace before publishing");
  }

  const published = new Set(
    listing.publications.filter((p) => p.status === "published").map((p) => p.channel),
  );

  await Promise.all(
    connections
      .filter((c) => !published.has(c.channel))
      .map(async (connection) => {
        const adapter = getChannel(connection.channel);
        const data = { status: "published", externalId: null as string | null, error: null as string | null };
        try {
          if (!adapter) throw new Error("Unknown channel");
          data.externalId = await adapter.publish(
            {
              accessToken: connection.accessToken,
              refreshToken: connection.refreshToken ?? undefined,
              expiresAt: connection.expiresAt ?? undefined,
            },
            listing,
          );
        } catch (error) {
          data.status = "failed";
          data.error = error instanceof Error ? error.message : String(error);
        }
        await db.listingPublication.upsert({
          where: { listingId_channel: { listingId, channel: connection.channel } },
          create: { listingId, channel: connection.channel, ...data },
          update: data,
        });
      }),
  );

  const publications = await db.listingPublication.findMany({ where: { listingId } });
  const allPublished =
    connections.every((c) =>
      publications.some((p) => p.channel === c.channel && p.status === "published"),
    );
  await db.listing.update({
    where: { id: listingId },
    data: { status: allPublished ? "published" : "partially_published" },
  });
}
