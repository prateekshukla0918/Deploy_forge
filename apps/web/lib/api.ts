export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (response.status === 401 && path !== "login") location.replace("/login");
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw Error(result?.error || "Service unavailable. Please retry.");
  return result;
}
export const message = (e: unknown) =>
  e instanceof Error ? e.message : "Please try again.";
