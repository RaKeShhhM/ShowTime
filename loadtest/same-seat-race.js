import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";

const baseUrl = __ENV.BASE_URL || "http://localhost:3000";
const tokenFile = __ENV.AUTH_TOKENS_FILE || "./.tokens";
let tokenSource;
try {
  tokenSource = open(tokenFile);
} catch (error) {
  if (__ENV.AUTH_TOKENS_FILE || !__ENV.AUTH_TOKENS) {
    throw new Error(`Cannot read ${tokenFile}. Run the seed script first, or set AUTH_TOKENS.`);
  }
  tokenSource = __ENV.AUTH_TOKENS;
}
const authTokens = tokenSource
  .trim()
  .split(/[,\r\n]+/)
  .map((token) => token.trim())
  .filter(Boolean);
const vus = Number(__ENV.VUS || 100);
const showId = __ENV.SHOW_ID;
const seatId = __ENV.SEAT_ID || "A1";
const bookingSuccesses = new Counter("booking_successes");
const status200 = new Counter("booking_status_200");
const status409 = new Counter("booking_status_409");
const status429 = new Counter("booking_status_429");
const statusOther = new Counter("booking_status_other");
const expectedStatuses = http.expectedStatuses(200, 409);

if (!Number.isSafeInteger(vus) || vus < 1 || vus > 1000) {
  throw new Error("VUS must be an integer between 1 and 1000.");
}
if (authTokens.length < vus || !showId) {
  throw new Error(`${vus} Clerk session tokens and SHOW_ID are required; found ${authTokens.length} tokens.`);
}

export const options = {
  scenarios: {
    same_seat: {
      executor: "per-vu-iterations",
      vus,
      iterations: 1,
      maxDuration: "30s",
    },
  },
  thresholds: {
    booking_successes: ["count==1"],
    checks: ["rate==1"],
    http_reqs: [`count==${vus}`],
  },
};

export default function () {
  const authToken = authTokens[(__VU - 1) % authTokens.length];
  const response = http.post(
    `${baseUrl}/api/booking/create`,
    JSON.stringify({ showId, selectedSeats: [seatId] }),
    {
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json",
        Origin: __ENV.CLIENT_ORIGIN || "http://localhost:5173",
      },
      responseCallback: expectedStatuses,
    },
  );

  if (response.status === 200) {
    bookingSuccesses.add(1);
    status200.add(1);
  } else if (response.status === 409) {
    status409.add(1);
  } else if (response.status === 429) {
    status429.add(1);
  } else {
    statusOther.add(1);
  }
  check(response, {
    "one valid booking outcome": (result) => [200, 409].includes(result.status),
  });
}

export function handleSummary(data) {
  const count = (name) => data.metrics[name]?.values?.count || 0;
  const statusCounts = {
    200: count("booking_status_200"),
    409: count("booking_status_409"),
    429: count("booking_status_429"),
    other: count("booking_status_other"),
  };
  const summary = {
    virtualUsers: vus,
    statusCounts,
    requests: count("http_reqs"),
    requestsPerSecond: data.metrics.http_reqs?.values?.rate ?? null,
    p95Milliseconds: data.metrics.http_req_duration?.values?.["p(95)"] ?? null,
    unexpectedResponseRate: data.metrics.http_req_failed?.values?.rate ?? null,
    checksPassed: data.metrics.checks?.values?.rate === 1,
  };
  const lines = [
    `HTTP status counts: 200=${statusCounts[200]}, 409=${statusCounts[409]}, 429=${statusCounts[429]}, other=${statusCounts.other}`,
    `Requests=${summary.requests}, p95=${summary.p95Milliseconds} ms, unexpected response rate=${summary.unexpectedResponseRate}`,
    "Saved loadtest-results/race-summary.json",
  ];
  return {
    stdout: `${lines.join("\n")}\n`,
    "loadtest-results/race-summary.json": JSON.stringify(summary, null, 2),
  };
}
