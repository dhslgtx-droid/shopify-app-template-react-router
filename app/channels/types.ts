export type ChannelId = "ebay" | "tiktok_shop";

export interface ChannelTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  accountName?: string;
}

export interface ListingInput {
  id: string;
  title: string;
  description: string;
  price: number;
  quantity: number;
  imageUrl?: string | null;
}

export interface ChannelAdapter {
  id: ChannelId;
  label: string;
  /** Env vars that must be set before the channel can be connected. */
  requiredEnv: string[];
  buildAuthUrl(state: string, callbackUrl: string): string;
  exchangeCode(code: string, callbackUrl: string): Promise<ChannelTokens>;
  /** Creates the listing on the marketplace and returns its external id. */
  publish(tokens: ChannelTokens, listing: ListingInput): Promise<string>;
}
