// Manual checks for a disposable local show, using two freshly seeded Clerk tokens.
import { readFile } from "node:fs/promises";

const showId = process.argv[2];
if (!/^[a-f\d]{24}$/i.test(showId || "")) {
  throw new Error("Pass a disposable 24-character show ID.");
}

const tokens = (await readFile(new URL("../loadtest/.tokens", import.meta.url), "utf8"))
  .split(/[\s,]+/)
  .filter(Boolean);
if (tokens.length < 2) throw new Error("Seed at least two fresh Clerk tokens first.");

const baseUrl = "http://localhost:3000";
const seatsResponse = await fetch(`${baseUrl}/api/booking/seats/${showId}`);
if (!seatsResponse.ok) throw new Error(`Seat lookup returned ${seatsResponse.status}.`);
const { occupiedSeats } = await seatsResponse.json();
if (!Array.isArray(occupiedSeats) || occupiedSeats.length === 0) {
  throw new Error("The rate-limit check needs an already occupied seat.");
}

const postBooking = async (token, seatId) => {
  const response = await fetch(`${baseUrl}/api/booking/create`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: "http://localhost:5173",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ showId, selectedSeats: [seatId] }),
  });
  const payload = await response.json();
  return { status: response.status, code: payload.error?.code || null };
};

const rateStatuses = [];
for (let attempt = 0; attempt < 11; attempt += 1) {
  rateStatuses.push(await postBooking(tokens[0], occupiedSeats[0]));
}
const rateLimitPassed = rateStatuses.slice(0, 10).every(
  ({ status, code }) => status === 409 && code === "SEATS_UNAVAILABLE",
) && rateStatuses[10].status === 429 && rateStatuses[10].code === "BOOKING_RATE_LIMITED";
console.log(`Rate limit: ${JSON.stringify(rateStatuses.map(({ status, code }) => `${status} ${code}`))}`);

const freeSeats = ["B1", "B2", "B3", "B4", "B5", "B6"].filter(
  (seat) => !occupiedSeats.includes(seat),
);
if (freeSeats.length < 3) throw new Error("Need three free seats for the hold-cap check.");
const holds = [];
for (const seat of freeSeats.slice(0, 3)) {
  holds.push(await postBooking(tokens[1], seat));
}
const holdCapPassed = holds[0].status === 200 && holds[1].status === 200 &&
  holds[2].status === 429 && holds[2].code === "TOO_MANY_HOLDS";
console.log(`Hold cap: ${JSON.stringify(holds.map(({ status, code }) => `${status} ${code || "OK"}`))}`);

if (!rateLimitPassed || !holdCapPassed) process.exitCode = 1;
