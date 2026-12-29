import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const jar = await cookies();
  const session = jar.get("__Host-forge") ?? jar.get("forge");
  if (!session || !/^\w{64}$/.test(session.value)) redirect("/login");
  const response = await fetch("http://127.0.0.1:4000/api/me", {
    headers: { cookie: session.name + "=" + session.value },
    cache: "no-store",
  }).catch(() => null);
  if (response?.status === 401) redirect("/login");
  if (!response?.ok)
    return (
      <main className="p-12" role="alert">
        Workspace unavailable. Check the API and database, then refresh.
      </main>
    );
  return <Shell user={await response.json()}>{children}</Shell>;
}
