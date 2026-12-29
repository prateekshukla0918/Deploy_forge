"use client";
import { useContext, useState } from "react";
import { User } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { api, message } from "@/lib/api";
export default function Settings() {
  const user = useContext(User)!;
  const [error, set] = useState("");
  return (
    <>
      <h1>Account settings</h1>
      <form
        className="panel form max-w-xl"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api(
              "me",
              "PATCH",
              Object.fromEntries(new FormData(e.currentTarget)),
            );
            location.reload();
          } catch (e) {
            set(message(e));
          }
        }}
      >
        <label>
          Display name
          <input name="name" defaultValue={user.name} required maxLength={80} />
        </label>
        <label>
          Email
          <input readOnly value={user.email} />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <Button>Save changes</Button>
      </form>
    </>
  );
}
