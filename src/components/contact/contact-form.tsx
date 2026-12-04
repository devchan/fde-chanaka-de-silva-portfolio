"use client";

import { Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { site } from "@/data/site";

type Status = "idle" | "submitting" | "sent" | "opened" | "error";

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const contactEndpoint =
  process.env.NEXT_PUBLIC_CONTACT_ENDPOINT?.trim() ?? "";
const turnstileSiteKey =
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function buildMailtoUrl(fields: {
  name: string;
  email: string;
  company: string;
  message: string;
}): string {
  const subject = encodeURIComponent(
    `Portfolio contact from ${fields.name || "Visitor"}`
  );
  const body = encodeURIComponent(
    [
      `Name: ${fields.name}`,
      `Email: ${fields.email}`,
      `Company: ${fields.company}`,
      "",
      fields.message,
    ].join("\n")
  );
  return `mailto:${site.email}?subject=${subject}&body=${body}`;
}

export function ContactForm() {
  const [status, setStatus] = useState<Status>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [fallbackMailto, setFallbackMailto] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  const useTurnstile = Boolean(contactEndpoint && turnstileSiteKey);

  useEffect(() => {
    if (!useTurnstile) return;
    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !turnstileContainerRef.current || !window.turnstile) {
        return;
      }
      if (widgetIdRef.current !== null) return;
      widgetIdRef.current = window.turnstile.render(
        turnstileContainerRef.current,
        {
          sitekey: turnstileSiteKey,
          callback: (token) => setTurnstileToken(token),
          "expired-callback": () => setTurnstileToken(""),
          "error-callback": () => setTurnstileToken(""),
        }
      );
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      let script = document.querySelector<HTMLScriptElement>(
        `script[src="${TURNSTILE_SCRIPT_SRC}"]`
      );
      if (!script) {
        script = document.createElement("script");
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", mountWidget);
      return () => {
        cancelled = true;
        script?.removeEventListener("load", mountWidget);
        if (widgetIdRef.current !== null) {
          window.turnstile?.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null) {
        window.turnstile?.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [useTurnstile]);

  function resetTurnstile() {
    setTurnstileToken("");
    if (widgetIdRef.current !== null) {
      window.turnstile?.reset(widgetIdRef.current);
    }
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const raw = Object.fromEntries(new FormData(form));
    const fields = {
      name: String(raw.name ?? "").trim(),
      email: String(raw.email ?? "").trim(),
      company: String(raw.company ?? "").trim(),
      message: String(raw.message ?? "").trim(),
      website: String(raw.website ?? "").trim(),
    };
    const mailto = buildMailtoUrl(fields);

    if (!contactEndpoint) {
      window.location.href = mailto;
      setStatus("opened");
      form.reset();
      return;
    }

    if (useTurnstile && !turnstileToken) {
      setErrorMessage(
        "Please complete the verification check before sending."
      );
      setFallbackMailto(mailto);
      setStatus("error");
      return;
    }

    setStatus("submitting");
    setErrorMessage("");
    setFallbackMailto(mailto);

    try {
      const response = await fetch(contactEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          ...fields,
          turnstileToken,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!response.ok || !payload?.ok) {
        setErrorMessage(
          payload?.error ||
            "Unable to deliver your message right now. Please try again or use your email client."
        );
        setStatus("error");
        resetTurnstile();
        return;
      }

      setStatus("sent");
      form.reset();
      resetTurnstile();
    } catch {
      setErrorMessage(
        "Network error while sending your message. Please try again or use your email client."
      );
      setStatus("error");
      resetTurnstile();
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-lg border border-card-border bg-card p-6"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium">
          Name
          <Input
            name="name"
            autoComplete="name"
            required
            placeholder="Your name"
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Email
          <Input
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder="you@company.com"
          />
        </label>
      </div>
      <label className="mt-4 grid gap-2 text-sm font-medium">
        Company
        <Input
          name="company"
          autoComplete="organization"
          placeholder="Company or team"
        />
      </label>
      <label className="mt-4 grid gap-2 text-sm font-medium">
        Message
        <Textarea
          name="message"
          required
          minLength={10}
          rows={7}
          placeholder="Tell me what you are building or hiring for."
        />
      </label>
      <input
        name="website"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
      />
      {useTurnstile && (
        <div ref={turnstileContainerRef} className="mt-4" />
      )}
      <Button
        type="submit"
        variant="gradient"
        disabled={status === "submitting"}
        className="mt-5"
      >
        <Send className="h-4 w-4" />
        {status === "submitting" ? "Sending..." : "Send message"}
      </Button>
      {status === "sent" && (
        <p className="mt-4 text-sm text-emerald-500" role="status">
          Message sent. I’ll get back to you shortly.
        </p>
      )}
      {status === "opened" && (
        <p className="mt-4 text-sm text-emerald-500" role="status">
          Your email client has been opened with the message details.
        </p>
      )}
      {status === "error" && (
        <p className="mt-4 text-sm text-rose-500" role="alert">
          {errorMessage}{" "}
          {fallbackMailto && (
            <a
              href={fallbackMailto}
              className="underline underline-offset-4 hover:opacity-80"
            >
              Open in your email client instead
            </a>
          )}
        </p>
      )}
    </form>
  );
}
