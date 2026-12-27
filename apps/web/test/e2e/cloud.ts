import type { BrowserContext, Request, Route, WebSocketRoute } from "@playwright/test";

const HOST = "https://no-such-project.supabase.co";

interface Row {
  readonly [column: string]: unknown;
}
interface User {
  readonly id: string;
  readonly email: string;
  password: string;
  journals: Row[];
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** As much of Supabase as the app uses, in memory. Row security is left out: tests cover it elsewhere. */
export class Cloud {
  readonly users: User[] = [];
  readonly records = new Map<string, Row & { seq: number; change: number }>();
  /** Sealed images, by path. */
  readonly files = new Map<string, Buffer>();
  /** Everything that any page has sent anywhere, headers and all. */
  readonly sent: { readonly what: string; readonly text: string }[] = [];
  readonly logged: string[] = [];
  /** What must never be sent or logged. */
  readonly secrets = new Set<string>();
  isOnline = true;
  /** Loading an address of the current app sends the day in it. That may happen once. */
  oldAddress: string | null = null;
  private change = 0;

  /** Makes it answer for a browser profile, and listen to all that goes out from there. */
  async connect(context: BrowserContext): Promise<void> {
    context.on("request", (request) => this.note(request));
    context.on("console", (message) => this.logged.push(message.text()));
    await context.route(`${HOST}/**`, (route) => this.answer(route));
    await context.routeWebSocket(/no-such-project\.supabase\.co/, (socket) => this.talk(socket));
  }

  tokenFor(user: User): string {
    const claims = { sub: user.id, email: user.email, exp: 4_000_000_000, aud: "authenticated" };
    return [base64url({ alg: "none" }), base64url(claims), base64url("signed")].join(".");
  }

  private note(request: Request) {
    const body = request.postDataBuffer()?.toString("latin1") ?? "";
    // A browser never sends what comes after `#`.
    const [url] = request.url().split("#");
    let address = url;
    // The weather service is asked about today, whatever was written. No other day may go there.
    if (new URL(url).hostname === "api.open-meteo.com") {
      address = url.replaceAll(/(start|end)_date=2026-12-26/g, "");
    }
    if (request.isNavigationRequest() && url === this.oldAddress) {
      address = "";
      this.oldAddress = null;
    }
    this.sent.push({
      what: `${request.method()} ${url}`,
      text: [address, JSON.stringify(request.headers()), body].join("\n"),
    });
  }

  /** The requests that contain a text, however it is written down. */
  sentWith(needle: string): string[] {
    const forms = disguises(needle).map((form) => form.toLowerCase());
    return this.sent
      .filter(({ text }) => forms.some((form) => text.toLowerCase().includes(form)))
      .map(({ what }) => what);
  }

  leaks(): string[] {
    return [...this.secrets].flatMap((secret) => [
      ...this.sentWith(secret).map((what) => `${secret} in ${what}`),
      ...this.logged.filter((line) => line.includes(secret)).map((line) => `logged: ${line}`),
    ]);
  }

  /** Tells the page that its subscription works. Hints are not needed here. */
  private talk(socket: WebSocketRoute) {
    this.sent.push({ what: "WebSocket", text: socket.url() });
    socket.onMessage((message) => {
      this.sent.push({ what: "WebSocket", text: String(message) });
    });
  }

  private session(user: User) {
    return {
      access_token: this.tokenFor(user),
      refresh_token: `refresh-${user.id}`,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: 4_000_000_000,
      user: { id: user.id, email: user.email, aud: "authenticated", identities: [{}] },
    };
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    if (!this.isOnline) return route.abort("internetdisconnected");
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const { status = 200, body = {} } = this.reply(request);
    if (Buffer.isBuffer(body)) return route.fulfill({ status, headers, body });
    return route.fulfill({ status, headers, json: body });
  }

  private reply(request: Request): { status?: number; body?: unknown } {
    const url = new URL(request.url());
    const what = `${request.method()} ${url.pathname}`;
    const token = request.headers().authorization?.replace("Bearer ", "");
    const user = this.users.find((one) => this.tokenFor(one) === token);
    const input = () => request.postDataJSON() as Record<string, unknown>;

    switch (what) {
      case "POST /auth/v1/signup": {
        const { email, password } = input() as { email: string; password: string };
        if (this.users.some((one) => one.email === email)) {
          return { status: 422, body: { error_code: "user_already_exists", message: "exists" } };
        }
        const made: User = { id: crypto.randomUUID(), email, password, journals: [] };
        this.users.push(made);
        return { body: this.session(made) };
      }
      case "POST /auth/v1/token": {
        const { email, password, refresh_token } = input();
        const known = this.users.find((one) =>
          refresh_token
            ? refresh_token === `refresh-${one.id}`
            : one.email === email && one.password === password,
        );
        return known
          ? { body: this.session(known) }
          : { status: 400, body: { error_code: "invalid_credentials", message: "no" } };
      }
      case "POST /auth/v1/recover":
        return {};
      default:
    }
    if (!user) return { status: 401, body: { message: "JWT expired", code: "PGRST301" } };
    if (url.pathname.startsWith("/storage/v1/object/journal-blobs/")) {
      const file = this.files.get(url.pathname);
      if (request.method() === "GET") {
        return file ? { body: file } : { status: 400, body: { message: "Object not found" } };
      }
      this.files.set(url.pathname, request.postDataBuffer() ?? Buffer.alloc(0));
      return { body: { Id: crypto.randomUUID(), Key: url.pathname } };
    }
    switch (what) {
      case "GET /auth/v1/user":
        return { body: this.session(user).user };
      case "PUT /auth/v1/user":
        user.password = String(input().password);
        return { body: this.session(user).user };
      case "POST /auth/v1/logout":
        return { status: 204 };
      case "GET /rest/v1/journals":
        return { body: user.journals };
      case "POST /rest/v1/journals":
        user.journals.push(input());
        return { status: 201 };
      case "PATCH /rest/v1/journals": {
        const id = url.searchParams.get("id")?.replace("eq.", "");
        user.journals = user.journals.map((row) => (row.id === id ? { ...row, ...input() } : row));
        return { body: user.journals.filter((row) => row.id === id).map((row) => ({ id: row.id })) };
      }
      case "GET /rest/v1/journal_records": {
        const journal = url.searchParams.get("journal_id")?.replace("eq.", "");
        const after = Number(url.searchParams.get("change")?.replace("gt.", ""));
        const rows = [...this.records.values()].filter(
          (row) => row.journal_id === journal && row.change > after,
        );
        return { body: rows.sort((a, b) => a.change - b.change) };
      }
      case "POST /rest/v1/rpc/push_journal_record": {
        const { p_journal_id, p_record_id, p_base_seq, p_v, p_key_id, p_nonce, p_ciphertext } = input();
        const key = `${p_journal_id}/${p_record_id}`;
        const current = this.records.get(key) ?? null;
        if ((current?.seq ?? 0) !== p_base_seq) return { body: { accepted: false, current } };
        this.records.set(key, {
          journal_id: p_journal_id,
          record_id: p_record_id,
          seq: Number(p_base_seq) + 1,
          change: ++this.change,
          v: p_v,
          key_id: p_key_id,
          nonce: p_nonce,
          ciphertext: p_ciphertext,
        });
        return { body: { accepted: true } };
      }
      default:
        throw new Error(`The test server does not know ${what}`);
    }
  }
}

/** Ways in which a text could be written down, the plain one included. */
function disguises(text: string): string[] {
  const bytes = Buffer.from(text);
  // In base64 a text looks different depending on where in the data it begins.
  const inBase64 = [0, 1, 2].flatMap((offset) => {
    const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString("base64").replace(/=+$/, "");
    const inner = encoded.slice(Math.ceil((offset * 4) / 3), -1);
    return [inner, inner.replaceAll("+", "-").replaceAll("/", "_")];
  });
  return [
    text,
    encodeURIComponent(text),
    encodeURIComponent(text).replaceAll("%20", "+"),
    JSON.stringify(text).slice(1, -1),
    bytes.toString("hex"),
    ...inBase64,
  ];
}
