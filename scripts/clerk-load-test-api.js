const BASE_URL = "https://api.clerk.com/v1";

export const getDevelopmentKey = () => {
  const key = process.env.CLERK_SECRET_KEY?.trim();
  if (process.env.NODE_ENV?.toLowerCase() === "production") {
    throw new Error("Load-test scripts refuse to run with NODE_ENV=production.");
  }
  if (key?.startsWith("sk_live")) {
    throw new Error("Load-test scripts refuse to run with a live Clerk secret key.");
  }
  if (!key?.startsWith("sk_test_")) {
    throw new Error("Set CLERK_SECRET_KEY to a Clerk development secret key (sk_test_...).");
  }
  return key;
};

export const clerkRequest = async (key, method, path, body) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });

    if (response.ok) {
      return response.status === 204 ? null : response.json();
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 4) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 30_000)
        : Math.min(1000 * 2 ** attempt, 8000);
      await new Promise((resolve) => setTimeout(resolve, delay));
      continue;
    }
    const payload = await response.json().catch(() => null);
    const issues = Array.isArray(payload?.errors)
      ? payload.errors.map((issue) => ({
          code: issue.code,
          message: issue.message,
          parameter: issue.meta?.param_name || issue.meta?.name || issue.param_name,
        }))
      : [];
    const detail = issues
      .map((issue) => [issue.code, issue.message, issue.parameter && `parameter=${issue.parameter}`].filter(Boolean).join(": "))
      .join("; ")
      .slice(0, 500);
    const error = new Error(
      `Clerk ${method} ${path.split("?")[0]} failed (HTTP ${response.status})${detail ? `: ${detail}` : "."}`,
    );
    error.status = response.status;
    error.issues = issues;
    throw error;
  }
};

export const listUsers = async (key, query = "") => {
  const users = [];
  for (let offset = 0; ; offset += 500) {
    const params = new URLSearchParams({ limit: "500", offset: String(offset) });
    if (query) params.set("query", query);
    const page = await clerkRequest(key, "GET", `/users?${params}`);
    if (!Array.isArray(page)) throw new Error("Clerk returned an unexpected user-list response.");
    users.push(...page);
    if (page.length < 500) return users;
  }
};
