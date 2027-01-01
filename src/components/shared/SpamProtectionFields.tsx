"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

type Turnstile = {
  render: (element: HTMLElement, options: { sitekey: string }) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};

const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
const ready = new Set<() => void>();

function notifyWidgets() {
  ready.forEach(mount => mount());
}

export default function SpamProtectionFields() {
  const [startedAt, setStartedAt] = useState("");
  const widget = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setStartedAt(Date.now().toString());
    const element = widget.current;
    if (!element || !siteKey) return;
    const form = element.closest("form");
    const client = window as Window & { turnstile?: Turnstile };
    let id: string | undefined;
    const mount = () => {
      if (id === undefined && client.turnstile) {
        id = client.turnstile.render(element, { sitekey: siteKey });
      }
    };
    const reset = () => {
      if (id !== undefined) client.turnstile?.reset(id);
    };
    ready.add(mount);
    mount();
    form?.addEventListener("reset", reset);
    return () => {
      ready.delete(mount);
      form?.removeEventListener("reset", reset);
      if (id !== undefined) client.turnstile?.remove(id);
    };
  }, []);

  return (
    <>
      <div style={{ position: "absolute", left: "-10000px", top: "auto", width: 1, height: 1, overflow: "hidden" }} aria-hidden="true">
        <label htmlFor="website">Website</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <input type="hidden" name="formStartedAt" value={startedAt} />
      {siteKey ? (
        <>
          <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" onReady={notifyWidgets} />
          <div className="pt-2">
            <div className="cf-turnstile" ref={widget} />
          </div>
        </>
      ) : null}
    </>
  );
}
