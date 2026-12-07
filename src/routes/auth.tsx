import { useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSessionState } from "@/components/auth/SessionContext";
import { toast } from "sonner";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in | CRSP Intelligence" },
      { name: "description", content: "Sign in to review and save private CRSP Intelligence calculations and references." },
      { property: "og:title", content: "Sign in to CRSP Intelligence" },
      { property: "og:description", content: "Secure access to saved Kenya vehicle tax references and calibration history." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { email } = useSessionState();
  const [emailInput, setEmailInput] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: emailInput.trim(),
      password,
    });
    setBusy(false);
    if (signInError) {
      setError("Sign-in failed. Check your email and password, and confirm the account email if requested.");
      return;
    }
    toast.success("Signed in");
    await navigate({ to: "/intelligence" });
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-xl items-center px-4 py-12">
      <Card className="w-full">
        <CardHeader>
          <Link to="/" className="mb-5 text-sm font-medium text-primary underline-offset-4 hover:underline">← Back to calculator</Link>
          <span className="text-xs font-semibold uppercase text-muted-foreground">Private workspace</span>
          <CardTitle className="font-display text-3xl">CRSP Intelligence</CardTitle>
          <p className="text-sm text-muted-foreground">Sign in to access saved references, reverse calculations and calibration history.</p>
        </CardHeader>
        <CardContent>
          {email ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">You’re signed in as <span className="font-medium text-foreground">{email}</span>.</p>
              <Button className="w-full" onClick={() => void navigate({ to: "/intelligence" })}>Open CRSP Intelligence</Button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={(event) => void submit(event)}>
              <div className="space-y-2">
                <Label htmlFor="account-email">Email</Label>
                <Input id="account-email" type="email" autoComplete="email" required maxLength={255} value={emailInput} onChange={(event) => setEmailInput(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="account-password">Password</Label>
                <Input id="account-password" type="password" autoComplete="current-password" required minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
              </div>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button className="w-full" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
              <p className="text-xs text-muted-foreground">CRSP Intelligence access is available to provisioned accounts.</p>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}