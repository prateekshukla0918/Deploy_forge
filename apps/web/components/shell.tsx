"use client";
import { createContext, useState, useEffect } from "react";
import type { Account } from "@deployforge/shared";
import { usePathname } from "next/navigation";
import Link from "next/link";
import {
  Activity,
  Network,
  Cloud,
  FlaskConical,
  Siren,
  LayoutDashboard,
  FolderGit2,
  Settings,
  LogOut,
} from "lucide-react";
import { Brand } from "./brand";
import { api, message } from "@/lib/api";
export const User = createContext<Account | null>(null);
const links = [
  ["/dashboard", "Overview", LayoutDashboard],
  ["/projects", "Projects", FolderGit2],
  ["/infrastructure", "Infrastructure", Network],
  ["/cloud", "Cloud Infrastructure", Cloud],
  ["/observability", "Observability", Activity],
  ["/resilience", "Resilience Lab", FlaskConical],
  ["/incidents", "Incidents", Siren],
  ["/settings", "Settings", Settings],
] as const;
export function Shell({
  user,
  children,
}: {
  user: Account;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const [notifications, notify] = useState<
    { projectId: string; metric: string }[]
  >([]);
  useEffect(() => {
    const poll = () =>
      api<{ projectId: string; metric: string }[]>("notifications")
        .then(notify)
        .catch(() => {});
    void poll();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, []);
  const [error, set] = useState("");
  return (
    <User.Provider value={user}>
      <div className="md:flex">
        <aside className="bg-[#101012] md:h-screen md:overflow-y-auto md:sticky top-0 md:w-60 shrink-0 p-4 md:py-7 border-b md:border-r flex flex-col gap-4 md:gap-10">
          <div className="flex justify-between md:px-2">
            <Brand />
            <button className="md:hidden" aria-label="Log out" onClick={logout}>
              <LogOut />
            </button>
          </div>
          <nav className="flex flex-wrap md:grid gap-1">
            <span className="hidden md:block text-xs uppercase tracking-wider text-neutral-500 px-3 mb-2">
              Workspace
            </span>
            {links.map(([href, title, Icon]) => (
              <Link
                key={href}
                href={href}
                className="nav"
                aria-current={path.startsWith(href) ? "page" : undefined}
              >
                <Icon />
                {title}
              </Link>
            ))}
            {notifications.length > 0 && (
              <Link
                role="status"
                className="text-orange-300 text-sm px-3 py-2"
                href={
                  "/observability?project=" +
                  notifications[0].projectId +
                  "&tab=Alerts"
                }
              >
                {notifications.length} open · {notifications[0].metric}
              </Link>
            )}
          </nav>
          <div className="mt-auto hidden grid-cols-1 md:grid gap-3 border-t pt-4">
            <div className="flex gap-3 items-center min-w-0">
              <span className="rounded-full bg-orange-950 text-primary px-3 py-2 font-semibold">
                {user.name[0].toUpperCase()}
              </span>
              <div className="truncate text-sm">
                {user.name}
                <p className="truncate text-xs">{user.email}</p>
              </div>
            </div>
            <button
              className="nav w-fit cursor-pointer hover:text-white"
              onClick={logout}
            >
              <LogOut />
              Log out
            </button>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </aside>
        <main className="min-w-0 w-full max-w-6xl mx-auto p-5 lg:p-12 space-y-7">
          {children}
        </main>
      </div>
    </User.Provider>
  );
  async function logout() {
    try {
      await api("logout", "POST");
      location.replace("/login");
    } catch (e) {
      set(message(e));
    }
  }
}
