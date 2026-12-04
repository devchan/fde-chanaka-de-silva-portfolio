import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildRawEmail, handleContactRequest } from "../src/handler.mjs";

const originalFetch = globalThis.fetch;

function makeRequest(method, body, headers = {}) {
  const init = {
    method,
    headers: {
      Origin: "https://chanakadesilva.dev",
      "Content-Type": "application/json",
      ...headers,
    },
  };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  return new Request("https://api.chanakadesilva.dev/contact", init);
}

function makeEnv(sendImpl = async () => {}) {
  return {
    CONTACT_TO_EMAIL: "chanakadesilva31@gmail.com",
    CONTACT_FROM_EMAIL: "contact@chanakadesilva.dev",
    ALLOWED_ORIGINS: "https://chanakadesilva.dev,https://www.chanakadesilva.dev",
    TURNSTILE_SECRET_KEY: "turnstile_secret_test",
    CONTACT_EMAIL: {
      send: sendImpl,
    },
  };
}

const fakeEmailMessage = (from, to, raw) => ({ from, to, raw });

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("contact-api worker (Cloudflare Email Routing)", () => {
  it("handles OPTIONS preflight for allowed origin", async () => {
    const res = await handleContactRequest(
      makeRequest("OPTIONS"),
      makeEnv(),
      fakeEmailMessage
    );
    assert.equal(res.status, 204);
    assert.equal(
      res.headers.get("Access-Control-Allow-Origin"),
      "https://chanakadesilva.dev"
    );
  });

  it("rejects GET with 405 and Allow header", async () => {
    const res = await handleContactRequest(
      makeRequest("GET"),
      makeEnv(),
      fakeEmailMessage
    );
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("Allow"), "POST, OPTIONS");
    const data = await res.json();
    assert.equal(data.ok, false);
  });

  it("rejects disallowed Origin on POST with 403", async () => {
    const res = await handleContactRequest(
      makeRequest(
        "POST",
        {
          name: "Alice",
          email: "alice@example.com",
          message: "Hello from an external origin.",
          turnstileToken: "tok",
        },
        { Origin: "https://evil.example" }
      ),
      makeEnv(),
      fakeEmailMessage
    );
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
  });

  it("rejects invalid fields and CRLF header injection with 400", async () => {
    const env = makeEnv();
    const badEmailRes = await handleContactRequest(
      makeRequest("POST", {
        name: "Alice",
        email: "not-an-email",
        message: "Valid message body here.",
      }),
      env,
      fakeEmailMessage
    );
    assert.equal(badEmailRes.status, 400);

    const shortMsgRes = await handleContactRequest(
      makeRequest("POST", {
        name: "Alice",
        email: "alice@example.com",
        message: "Hi",
      }),
      env,
      fakeEmailMessage
    );
    assert.equal(shortMsgRes.status, 400);

    const crlfRes = await handleContactRequest(
      makeRequest("POST", {
        name: "Alice\r\nBcc: attacker@evil.example",
        email: "alice@example.com",
        message: "Valid message body here.",
      }),
      env,
      fakeEmailMessage
    );
    assert.equal(crlfRes.status, 400);
  });

  it("silently accepts honeypot submissions without calling Turnstile or send_email", async () => {
    let fetchCalls = 0;
    let sendCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("should not be called");
    };

    const res = await handleContactRequest(
      makeRequest("POST", {
        name: "Bot",
        email: "bot@example.com",
        message: "Spam payload long enough to pass length check.",
        website: "https://spam.example",
      }),
      makeEnv(async () => {
        sendCalls += 1;
      }),
      fakeEmailMessage
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(fetchCalls, 0);
    assert.equal(sendCalls, 0);
  });

  it("rejects missing or failed Turnstile token without calling send_email", async () => {
    let sendCalls = 0;
    const env = makeEnv(async () => {
      sendCalls += 1;
    });

    const missingRes = await handleContactRequest(
      makeRequest("POST", {
        name: "Alice",
        email: "alice@example.com",
        message: "Hello, this is a real inquiry.",
      }),
      env,
      fakeEmailMessage
    );
    assert.equal(missingRes.status, 400);
    assert.equal(sendCalls, 0);

    const calledUrls = [];
    globalThis.fetch = async (url) => {
      calledUrls.push(String(url));
      return new Response(JSON.stringify({ success: false }), { status: 200 });
    };

    const failedRes = await handleContactRequest(
      makeRequest("POST", {
        name: "Alice",
        email: "alice@example.com",
        message: "Hello, this is a real inquiry.",
        turnstileToken: "bad-token",
      }),
      env,
      fakeEmailMessage
    );
    assert.equal(failedRes.status, 400);
    assert.equal(sendCalls, 0);
    assert.equal(calledUrls.length, 1);
    assert.match(calledUrls[0], /challenges\.cloudflare\.com\/turnstile/);
  });

  it("verifies Turnstile and sends RFC 5322 email via CONTACT_EMAIL binding", async () => {
    const sentMessages = [];
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ success: true }), { status: 200 });

    const res = await handleContactRequest(
      makeRequest(
        "POST",
        {
          name: "Alice Dev",
          email: "alice@example.com",
          company: "Acme Corp",
          message: "Let us talk about enterprise AI architecture.",
          turnstileToken: "valid-token",
        },
        { "CF-Connecting-IP": "203.0.113.10" }
      ),
      makeEnv(async (msg) => {
        sentMessages.push(msg);
      }),
      fakeEmailMessage
    );

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].from, "contact@chanakadesilva.dev");
    assert.equal(sentMessages[0].to, "chanakadesilva31@gmail.com");
    assert.match(sentMessages[0].raw, /^From: Portfolio Contact <contact@chanakadesilva\.dev>\r\n/m);
    assert.match(sentMessages[0].raw, /^To: <chanakadesilva31@gmail\.com>\r\n/m);
    assert.match(sentMessages[0].raw, /^Reply-To: <alice@example\.com>\r\n/m);
    assert.match(
      sentMessages[0].raw,
      /^Subject: \[Portfolio\] Contact from Alice Dev \(Acme Corp\)\r\n/m
    );
    assert.match(
      sentMessages[0].raw,
      /Let us talk about enterprise AI architecture\./
    );
  });

  it("returns 502 without leaking secrets when CONTACT_EMAIL.send fails", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ success: true }), { status: 200 });

    const env = makeEnv(async () => {
      throw new Error("internal routing failure turnstile_secret_test");
    });

    const res = await handleContactRequest(
      makeRequest("POST", {
        name: "Alice",
        email: "alice@example.com",
        message: "Testing send_email failure handling.",
        turnstileToken: "valid-token",
      }),
      env,
      fakeEmailMessage
    );

    assert.equal(res.status, 502);
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.ok(!JSON.stringify(data).includes(env.TURNSTILE_SECRET_KEY));
  });

  it("RFC 2047 encodes non-ASCII subjects in buildRawEmail", () => {
    const raw = buildRawEmail({
      from: "contact@chanakadesilva.dev",
      to: "chanakadesilva31@gmail.com",
      replyTo: "alice@example.com",
      name: "Chanaká — Test",
      company: "",
      message: "Testing UTF-8 subject encoding.",
      submittedAt: "2026-12-04T12:00:00.000Z",
    });
    assert.match(raw, /^Subject: =\?UTF-8\?B\?/m);
  });
});
