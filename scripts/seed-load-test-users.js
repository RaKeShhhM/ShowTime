// Run manually against a Clerk development instance only.
import { randomBytes } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { clerkRequest, getDevelopmentKey, listUsers } from "./clerk-load-test-api.js";

const main = async () => {
  const key = getDevelopmentKey();
  const count = process.env.COUNT === undefined ? 100 : Number(process.env.COUNT);
  if (!Number.isSafeInteger(count) || count < 1 || count > 1000) {
    throw new Error("COUNT must be an integer between 1 and 1000.");
  }

  const output = fileURLToPath(new URL("../loadtest/.tokens", import.meta.url));
  await unlink(output).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });

  const existing = await listUsers(key, "loadtest-");
  const byEmail = new Map(
    existing.flatMap((user) =>
      (user.email_addresses || []).map((address) => [address.email_address.toLowerCase(), user]),
    ),
  );
  const sessions = [];

  for (let index = 1; index <= count; index += 1) {
    const email = `loadtest-${index}@example.com`;
    let user = byEmail.get(email);
    if (user && user.public_metadata?.loadTest !== true) {
      throw new Error(`${email} already exists without the loadTest tag; refusing to reuse it.`);
    }
    if (!user) {
      const userData = {
        email_address: [email],
        public_metadata: { loadTest: true },
        skip_password_requirement: true,
      };
      try {
        user = await clerkRequest(key, "POST", "/users", userData);
      } catch (error) {
        if (error.status !== 422) throw error;
        // Instances with password-only sign-in cannot skip the password requirement.
        user = await clerkRequest(key, "POST", "/users", {
          email_address: [email],
          public_metadata: { loadTest: true },
          password: `${randomBytes(24).toString("base64url")}aA1!`,
        });
      }
    }
    const session = await clerkRequest(key, "POST", "/sessions", { user_id: user.id });
    if (!session?.id || session.status !== "active") {
      throw new Error(`Clerk did not create an active session for ${email}.`);
    }
    sessions.push(session.id);
  }

  const tokens = [];
  for (const sessionId of sessions) {
    const result = await clerkRequest(
      key,
      "POST",
      `/sessions/${encodeURIComponent(sessionId)}/tokens`,
      { expires_in_seconds: 900 },
    );
    if (typeof result?.jwt !== "string" || !result.jwt) {
      throw new Error("Clerk did not return a session JWT.");
    }
    tokens.push(result.jwt);
  }

  await writeFile(output, tokens.join(","), { mode: 0o600 });
  console.log(`Generated ${tokens.length} Clerk session tokens in loadtest/.tokens.`);
};

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
