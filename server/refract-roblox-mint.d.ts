// Public types of the server module (`refract-roblox-mint.js`). This file has no imports and is shipped verbatim as
// `dist/refract-roblox-mint.d.ts` (the build appends the function declarations), so everything a partner needs is here.

export interface MintOptions {
  /** Milliseconds since the epoch. Default: now. */
  now?: number;
  /** How long the token is good for, at most 600000. Default 300000. */
  lifetimeMs?: number;
}

export interface MintHandlerOptions {
  /** The partner key the Refract team gave you (32 to 128 characters of A-Za-z0-9_-). Read it from your environment; never ship it to a browser. */
  key: string;
  /**
   * The origins of YOUR sites that may ask for a token: exact origins as a browser reports them (`https://your.site`, no
   * trailing slash, no path; https, or http on localhost for testing). A function decides for many sites at once; it is only
   * called with a well formed https (or loopback http) origin. Anything else is refused with 403 and no token is signed.
   */
  origins: readonly string[] | ((origin: string) => boolean | Promise<boolean>);
  /**
   * Your own check that the caller is a real visitor (session, rate limit, bot check). Runs after the origin check;
   * return false to refuse with 403. A throw refuses with 500. Strongly recommended: a token costs the backend a guest slot.
   */
  authorize?: (request: Request) => boolean | Promise<boolean>;
  /** How long a token is good for, at most 600000. Default 300000. */
  lifetimeMs?: number;
}

/** The part of Node's `IncomingMessage` (and Express's `req`) the Node adapter reads: the request line, the headers and the body stream. */
export interface IncomingMessageLike {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array | string>;
}

/** The part of Node's `ServerResponse` (and Express's `res`) the Node adapter writes. */
export interface ServerResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

/** Signs a one-time mint token on YOUR server with the key the Refract team gave you. `origin` is your site's exact origin. Prefer `createMintHandler`, which does the origin checks for you. */
export declare function signMint(key: string, origin: string, options?: MintOptions): Promise<string>;
/** A `fetch`-API handler for your mint endpoint: POST answers `{ token }` for an allowed `Origin`, anything else 403. Throws a TypeError at creation for a bad key, origins or lifetime. */
export declare function createMintHandler(options: MintHandlerOptions): (request: Request) => Promise<Response>;
/** Adapts a `createMintHandler` handler to a Node `(req, res)` listener (Express, `node:http`). */
export declare function toNodeListener(handler: (request: Request) => Promise<Response>): (req: IncomingMessageLike, res: ServerResponseLike) => Promise<void>;
