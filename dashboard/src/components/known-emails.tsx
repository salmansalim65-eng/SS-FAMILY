"use client";

import { useEffect, useId, useState } from "react";
import { knownEmails } from "@/app/sstasks/actions";

// An email field that offers the emails used before as you type a name or an
// address (Task Hub's dashboard_known_emails), so each is typed in full once.

type Known = { email: string; name: string };
let cache: { at: number; list: Promise<Known[]> } | null = null;

function load(): Promise<Known[]> {
  // read again after a minute: a new person comes up the next time
  if (!cache || Date.now() - cache.at > 60_000) cache = { at: Date.now(), list: knownEmails().catch(() => []) };
  return cache.list;
}

export function EmailInput({ value, onChange, placeholder, className }: { value: string; onChange: (email: string) => void; placeholder: string; className: string }) {
  const id = useId();
  const [list, setList] = useState<Known[]>([]);
  useEffect(() => {
    let on = true;
    void load().then((l) => on && setList(l));
    return () => {
      on = false;
    };
  }, []);
  return (
    <>
      <input type="email" list={id} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className={className} />
      <datalist id={id}>
        {list.map((k) => (
          <option key={k.email} value={k.email}>
            {k.name || k.email}
          </option>
        ))}
      </datalist>
    </>
  );
}
