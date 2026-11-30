/** Same-origin path only; fall back to the dashboard. */
export function safeCallbackUrl(value: unknown): string {
  if (typeof value !== "string") return "/dashboard";
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return "/dashboard";
  }
  return trimmed;
}

export function loginErrorRedirect(
  request: Request,
  error: string,
  callbackUrl: string
): URL {
  const url = new URL("/login", request.url);
  url.searchParams.set("error", error);
  if (callbackUrl && callbackUrl !== "/dashboard") {
    url.searchParams.set("callbackUrl", callbackUrl);
  }
  return url;
}
