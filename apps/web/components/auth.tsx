"use client";
import Link from "next/link";
import { useState } from "react";
import { Brand } from "./brand";
import { Button } from "./ui/button";
import { api, message } from "@/lib/api";
export function Auth({ register = false }) {
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  return (
    <main className="min-h-screen grid place-items-center px-5 bg-[radial-gradient(ellipse_at_top,#281910,transparent_58%)]">
      <div className="w-full max-w-sm grid gap-8">
        <Brand />
        <form
          className="panel form"
          onSubmit={async (e) => {
            e.preventDefault();
            set(true);
            fail("");
            try {
              await api(
                register ? "register" : "login",
                "POST",
                Object.fromEntries(new FormData(e.currentTarget)),
              );
              location.assign(register ? "/login" : "/dashboard");
            } catch (e) {
              fail(message(e));
              set(false);
            }
          }}
        >
          <h1>{register ? "Create account" : "Log in"}</h1>
          {register && (
            <label>
              Name
              <input required name="name" autoComplete="name" maxLength={80} />
            </label>
          )}
          <label>
            Email
            <input required name="email" type="email" autoComplete="email" />
          </label>
          <label>
            Password
            <input
              type="password"
              required
              name="password"
              placeholder="At least 10 characters"
              minLength={10}
              maxLength={128}
              autoComplete={register ? "new-password" : "current-password"}
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <Button disabled={busy}>
            {busy ? "Please wait…" : register ? "Create account" : "Log in"}
          </Button>
          <Link
            className="text-sm text-primary text-center"
            href={register ? "/login" : "/register"}
          >
            {register ? "Already registered? Log in" : "Create an account"}
          </Link>
        </form>
      </div>
    </main>
  );
}
