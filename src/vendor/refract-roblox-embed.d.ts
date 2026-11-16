// Public types of the embed. This file has no imports and is shipped verbatim as `dist/refract-roblox-embed.d.ts`
// (the build appends the `createRobloxEmbed` declaration), so everything the host needs is spelled out here.

/** Why a Roblox launch did not start a game. Show the matching message to the user (see AGENTS.md). */
export type EmbedFailure = "not-playing" | "unreachable" | "unsupported" | "popup-blocked" | "mint-failed";

/** The Scramjet client the launch plugin runs against. Opaque to the embed; handed back to your `unrewrite`. */
export interface ScramjetClient {
  readonly [key: string]: unknown;
}

/**
 * Scramjet's `ManagedPlugin` class (from `@mercuryworkshop/scramjet-controller`). The embed subclasses it so the
 * plugin is a real `ManagedPlugin` of the host's own Scramjet build.
 */
export type ManagedPluginCtor<P extends object = object> = new (name: string, dependencies: string[]) => P;

export interface RobloxEmbedOptions<P extends object = object> {
  /**
   * Full URL of the `blox.html` file of the play folder you host on your OWN origin, e.g. `/blox/blox.html` or `https://your-site.example/blox/blox.html`
   * (a directory URL throws; no index page or rewrite is ever needed). It must be on the same origin as the page that runs the embed
   * (a different origin throws). The folder reaches the Refract backend through your Wisp, so the visitor's browser never contacts the
   * backend. When set it replaces `backend`.
   * Default when neither `playPage` nor `backend` is set: `/blox/blox.html` on the page's own origin, so the embed script itself can live anywhere.
   */
  playPage?: string;
  /**
   * Origin of the Refract backend that serves `/play`, e.g. `https://play.example`. `https`, or `http` on loopback for local
   * testing. Opens the popup on the backend itself, which a network that blocks the backend cannot reach. Ignored when `playPage` is set.
   */
  backend?: string;
  /**
   * Where the game is shown. `"popup"` (default) opens a popup window; `"iframe"` shows the play folder in a full-viewport overlay
   * iframe of your page instead (with a close button), served the same cookies and launch token. Only the hosted folder (`playPage`,
   * or the default) can be framed: with `backend` it throws a `TypeError`. The folder is same-origin with your page, so cookies and
   * storage need no cross-site setup, but your server must not forbid framing the folder (`X-Frame-Options` / `frame-ancestors`),
   * and the overlay needs a Chromium 137+ browser (Document-Isolation-Policy). The popup also works where top-level COOP/COEP
   * isolation does (Firefox, older Chrome), a frame cannot, so keep `"popup"` if your visitors use such browsers. A folder too old
   * to be framed (it predates version 2) opens as a popup instead.
   */
  surface?: "popup" | "iframe";
  /** Scramjet's `ManagedPlugin` class, as exported by the host's Scramjet controller build. */
  ManagedPlugin: ManagedPluginCtor<P>;
  /** Recover the page-visible URL from a rewritten one: `(client, url) => client[<your build's unrewrite key>](url)`. */
  unrewrite: (client: ScramjetClient, url: string) => string;
  /** Resolve the current Scramjet cookie jar as `JSON.parse(controller.cookieJar.dump())`. Only Roblox cookies are ever sent on. */
  exportCookies: () => Promise<Record<string, unknown>>;
  /**
   * Fetch a one-time mint token from YOUR OWN server (the one that holds the key the Refract team gave you and signs it
   * with `signMint`, see AGENTS.md). Called every time the popup asks for its session, so each token is fresh. If it
   * rejects or returns nothing, `onFailure` gets `mint-failed` and the popup shows its own "not authorised" error.
   * Never call the Refract backend from here.
   */
  mint: () => Promise<string>;
  /** Asked before every interception; while it returns false the plugin leaves every URL untouched. Default: always on. */
  enabled?: () => boolean;
  /** Called when a launch could not start a game. Without it a failed Play press is silent. */
  onFailure?: (failure: EmbedFailure) => void;
}

export interface RobloxEmbed<P extends object = object> {
  /** The launch plugin. Register it with the host's Scramjet frame / controller (see AGENTS.md for the order). */
  plugin: P;
  /**
   * Open the game (popup, or overlay iframe with `surface: "iframe"`) for a play query (`?placeId=1&launchData=...`, leading `?`
   * optional). A popup must be opened inside a user gesture. Returns false when no popup could be opened (and reports
   * `popup-blocked`) or after `dispose`.
   */
  open(search: string): boolean;
  /**
   * With `playPage`: resolves true once the play folder's own worker is active on its scope (started when the embed is created),
   * false if it could not be (the page then reloads itself once). A launch that comes first waits for it inside the popup, so
   * the page never loads without its isolation headers. Without `playPage` it is already true.
   */
  ready: Promise<boolean>;
  /** Stop serving the game, switch the plugin off (it passes every URL through), forget the popup and remove the overlay. Idempotent. */
  dispose(): void;
}

/** Creates the embed: the launch plugin plus the popup handoff. */
export declare function createRobloxEmbed<P extends object = object>(options: RobloxEmbedOptions<P>): RobloxEmbed<P>;
