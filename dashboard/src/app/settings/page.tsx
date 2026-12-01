import Link from "next/link";
import { getApps, getCards, getSettings } from "@/lib/data";
import { googleConnection } from "@/lib/google";
import { microsoftConnection } from "@/lib/microsoft";
import { requireOwner } from "@/lib/supabase/server";
import { ThemeToggle } from "@/components/theme-toggle";
import { AppLockSettings } from "@/components/app-lock";
import { AppsEditor } from "./apps-editor";
import { CardsEditor } from "./cards-editor";
import { GoogleCalendarSettings } from "./google-calendar";
import { GeneralForm } from "./general-form";
import { MicrosoftTodoSettings } from "./microsoft-todo";
import { PasswordForm } from "./password-form";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ google?: string; microsoft?: string }> }) {
  const { supabase, user } = await requireOwner();
  const [apps, cards, settings, google, microsoft, params] = await Promise.all([
    getApps(supabase),
    getCards(supabase),
    getSettings(supabase),
    googleConnection(supabase).catch(() => null),
    microsoftConnection(supabase).catch(() => null),
    searchParams,
  ]);

  return (
    <main className="mx-auto max-w-4xl space-y-10 px-4 py-6 sm:px-6 sm:py-10">
      <header className="flex items-center justify-between gap-4">
        <div>
          <Link href="/" className="text-sm text-muted hover:text-fg">← Dashboard</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="text-sm text-muted">Signed in as {user.email}</p>
        </div>
        <ThemeToggle />
      </header>

      <SettingsBlock id="general" title="General">
        <GeneralForm settings={settings} />
      </SettingsBlock>

      <SettingsBlock id="password" title="Password" hint="Set or change the password you sign in with.">
        <PasswordForm />
      </SettingsBlock>

      <SettingsBlock id="lock" title="Fingerprint lock" hint="Asks for your fingerprint each time the dashboard opens on this device.">
        <AppLockSettings email={user.email ?? "owner"} />
      </SettingsBlock>

      <SettingsBlock id="calendar" title="Google (Calendar & Tasks)" hint="Your week and upcoming events, adding events, and your Google Tasks in the Tasks panel.">
        <GoogleCalendarSettings connection={google} result={params.google} />
      </SettingsBlock>

      <SettingsBlock id="todo" title="Microsoft" hint="OneDrive files and OneNote pages in the Files &amp; Notes panel (read only), and Microsoft To Do.">
        <MicrosoftTodoSettings connection={microsoft} result={params.microsoft} />
      </SettingsBlock>

      <SettingsBlock id="icons" title="Icons" hint="Drag ⠿ to reorder. Inactive icons are hidden from the dashboard.">
        <AppsEditor apps={apps} />
      </SettingsBlock>

      <SettingsBlock id="cards" title="Report cards" hint="Each project's Supabase keys live in server environment variables, e.g. RMI_SUPABASE_URL.">
        <CardsEditor cards={cards} />
      </SettingsBlock>
    </main>
  );
}

function SettingsBlock({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
