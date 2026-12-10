// Run manually against a Clerk development instance only.
import { unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { clerkRequest, getDevelopmentKey, listUsers } from "./clerk-load-test-api.js";

const main = async () => {
  const key = getDevelopmentKey();
  // Collect every page before deletion so deletions cannot shift offset-based pages.
  const users = await listUsers(key);
  const tagged = users.filter((user) => user.public_metadata?.loadTest === true);
  for (const user of tagged) {
    await clerkRequest(key, "DELETE", `/users/${encodeURIComponent(user.id)}`);
  }
  const output = fileURLToPath(new URL("../loadtest/.tokens", import.meta.url));
  await unlink(output).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  console.log(`Deleted ${tagged.length} Clerk load-test users.`);
};

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
