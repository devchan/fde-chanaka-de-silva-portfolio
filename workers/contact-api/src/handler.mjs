const DEFAULT_TO_EMAIL = "chanakadesilva31@gmail.com";
const DEFAULT_FROM_EMAIL = "contact@chanakadesilva.dev";
const DEFAULT_ALLOWED_ORIGINS = [
  "https://chanakadesilva.dev",
  "https://www.chanakadesilva.dev",
];
const MAX_BODY_BYTES = 16384;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseAllowedOrigins(raw) {
  if (!raw || !raw.trim()) {
    return new Set(DEFAULT_ALLOWED_ORIGINS);
  }
  return new Set(
    raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

function buildCorsHeaders(origin, allowedOrigins) {
  const headers = new Headers({
    Vary: "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
  });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function jsonResponse(data, status, baseHeaders, extraHeaders) {
  const headers = new Headers(baseHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      headers.set(key, value);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function hasHeaderInjection(value) {
  return /[\r\n]/.test(value);
}

function encodeSubject(subject) {
  if (/^[\x20-\x7E]*$/.test(subject)) {
    return subject;
  }
  const bytes = new TextEncoder().encode(subject);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

function validateFields(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const company = typeof body.company === "string" ? body.company.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const turnstileToken =
    typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";

  if (name.length < 2 || name.length > 120 || hasHeaderInjection(name)) {
    return {
      ok: false,
      error: "Please enter a valid name (2–120 characters).",
    };
  }
  if (
    email.length === 0 ||
    email.length > 254 ||
    hasHeaderInjection(email) ||
    !EMAIL_PATTERN.test(email)
  ) {
    return { ok: false, error: "Please enter a valid email address." };
  }
  if (company.length > 120 || hasHeaderInjection(company)) {
    return { ok: false, error: "Company name must be 120 characters or fewer." };
  }
  if (message.length < 10 || message.length > 5000) {
    return {
      ok: false,
      error: "Please enter a message between 10 and 5000 characters.",
    };
  }

  return { ok: true, name, email, company, message, turnstileToken };
}

async function verifyTurnstile(secret, token, remoteIp) {
  const params = new URLSearchParams({ secret, response: token });
  if (remoteIp) {
    params.set("remoteip", remoteIp);
  }

  const res = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    }
  );
  if (!res.ok) {
    return false;
  }

  const data = await res.json();
  return Boolean(data && data.success);
}

export function buildRawEmail({
  from,
  to,
  replyTo,
  name,
  company,
  message,
  submittedAt = new Date().toISOString(),
}) {
  const subject = `[Portfolio] Contact from ${name}${
    company ? ` (${company})` : ""
  }`;
  const dateHeader = new Date(submittedAt).toUTCString();
  const messageId = `<${crypto.randomUUID()}@chanakadesilva.dev>`;

  const headers = [
    `From: Portfolio Contact <${from}>`,
    `To: <${to}>`,
    `Reply-To: <${replyTo}>`,
    `Subject: ${encodeSubject(subject)}`,
    `Date: ${dateHeader}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
  ];

  const bodyLines = [
    `Name: ${name}`,
    `Email: ${replyTo}`,
    company ? `Company: ${company}` : null,
    `Submitted: ${submittedAt}`,
    "",
    message.replace(/\r?\n/g, "\r\n"),
  ].filter((line) => line !== null);

  return `${headers.join("\r\n")}\r\n\r\n${bodyLines.join("\r\n")}\r\n`;
}

export async function handleContactRequest(request, env, createEmailMessage) {
  const allowedOrigins = parseAllowedOrigins(env?.ALLOWED_ORIGINS);
  const origin = request.headers.get("Origin");
  const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "Method not allowed." },
      405,
      corsHeaders,
      { Allow: "POST, OPTIONS" }
    );
  }

  if (origin && !allowedOrigins.has(origin)) {
    return jsonResponse(
      { ok: false, error: "Origin not allowed." },
      403,
      corsHeaders
    );
  }

  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return jsonResponse(
      { ok: false, error: "Content-Type must be application/json." },
      400,
      corsHeaders
    );
  }

  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    return jsonResponse(
      { ok: false, error: "Payload too large." },
      413,
      corsHeaders
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return jsonResponse(
      { ok: false, error: "Invalid JSON payload." },
      400,
      corsHeaders
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return jsonResponse(
      { ok: false, error: "Invalid JSON payload." },
      400,
      corsHeaders
    );
  }

  // Honeypot: silently succeed without calling Turnstile or sending email.
  if (typeof parsed.website === "string" && parsed.website.trim().length > 0) {
    return jsonResponse({ ok: true }, 200, corsHeaders);
  }

  const validated = validateFields(parsed);
  if (!validated.ok) {
    return jsonResponse(
      { ok: false, error: validated.error },
      400,
      corsHeaders
    );
  }

  const turnstileSecret = env?.TURNSTILE_SECRET_KEY?.trim();
  if (turnstileSecret) {
    if (!validated.turnstileToken) {
      return jsonResponse(
        { ok: false, error: "Human verification failed. Please try again." },
        400,
        corsHeaders
      );
    }
    const turnstileOk = await verifyTurnstile(
      turnstileSecret,
      validated.turnstileToken,
      request.headers.get("CF-Connecting-IP")
    );
    if (!turnstileOk) {
      return jsonResponse(
        { ok: false, error: "Human verification failed. Please try again." },
        400,
        corsHeaders
      );
    }
  }

  if (!env?.CONTACT_EMAIL || typeof env.CONTACT_EMAIL.send !== "function") {
    return jsonResponse(
      { ok: false, error: "Contact service is not configured." },
      500,
      corsHeaders
    );
  }

  const fromEmail = env.CONTACT_FROM_EMAIL?.trim() || DEFAULT_FROM_EMAIL;
  const toEmail = env.CONTACT_TO_EMAIL?.trim() || DEFAULT_TO_EMAIL;
  const rawMime = buildRawEmail({
    from: fromEmail,
    to: toEmail,
    replyTo: validated.email,
    name: validated.name,
    company: validated.company,
    message: validated.message,
  });

  try {
    await env.CONTACT_EMAIL.send(createEmailMessage(fromEmail, toEmail, rawMime));
  } catch {
    return jsonResponse(
      {
        ok: false,
        error:
          "Unable to deliver message right now. Please try again or email directly.",
      },
      502,
      corsHeaders
    );
  }

  return jsonResponse({ ok: true }, 200, corsHeaders);
}
