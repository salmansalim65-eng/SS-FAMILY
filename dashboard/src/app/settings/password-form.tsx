"use client";

import { useRef, useState } from "react";
import { changePassword } from "./actions";
import { Field, Status, inputCls, primaryBtn, useAction } from "./ui";

/** Set or change the sign-in password; 👁 shows what is being typed. */
export function PasswordForm() {
  const { pending, error, saved, submit } = useAction();
  const [show, setShow] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const type = show ? "text" : "password";
  return (
    <form ref={form} onSubmit={submit(changePassword, () => form.current?.reset())} className="space-y-4" autoComplete="off">
      <p className="text-sm text-muted">
        Sign in with your email and this password, or with the code sent by email. A saved password is stored only in
        scrambled form, so it can never be shown again — if you forget it, set a new one here.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New password" hint="At least 8 characters.">
          <input name="password" type={type} required minLength={8} maxLength={72} autoComplete="new-password" className={inputCls} />
        </Field>
        <Field label="Type it again">
          <input name="confirm" type={type} required minLength={8} maxLength={72} autoComplete="new-password" className={inputCls} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setShow((v) => !v)} className="rounded-xl border border-line px-3 py-2 text-sm hover:bg-surface-2">
          {show ? "🙈 Hide password" : "👁 Show password"}
        </button>
        <button disabled={pending} className={primaryBtn}>
          {pending ? "Saving…" : "Save password"}
        </button>
        <Status error={error} saved={saved} />
      </div>
    </form>
  );
}
