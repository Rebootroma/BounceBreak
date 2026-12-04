import api from "@forge/api";

// operationName must be [company]_[operation]: company >= 3 letters, operation >= 4
// alphanumerics, max length 100. HTTP 200 + DataFetchingException if this is wrong.
const OPERATION_NAME = /^[a-zA-Z]{3,}_[a-zA-Z0-9]{4,}$/;
const MAX_OPERATION_NAME = 100;
const MAX_RETRIES = 2;
const TRANSIENT = /RATE_LIMIT|THROTTL|TIMEOUT|429|502|503|504|408/i;

export type TwgSuccess<T> = { ok: true; data: T };
export type TwgFailure = { ok: false; error: string; data: unknown };
export type TwgResult<T> = TwgSuccess<T> | TwgFailure;

export type SignalResult<T> =
  | { status: "ok"; data: T }
  | { status: "unavailable"; reason: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const backoffMs = (attempt: number) =>
  Math.min(2000, 200 * 2 ** attempt) + Math.floor(Math.random() * 250);

const firstErrorMessage = (json: unknown, status: number): string | null => {
  const errors = (json as { errors?: Array<{ message?: string; extensions?: { classification?: string } }> })
    ?.errors;
  if (Array.isArray(errors) && errors[0]) {
    const classification = errors[0].extensions?.classification || "error";
    const message = String(errors[0].message || "GraphQL error").slice(0, 200);
    return `${classification}: ${message}`;
  }
  if (status >= 400) {
    return `http-${status}`;
  }
  return null;
};

export function assertOperationName(operationName: string): void {
  if (!OPERATION_NAME.test(operationName) || operationName.length > MAX_OPERATION_NAME) {
    throw new Error(
      `Invalid TWG operationName "${operationName}". Use [company]_[operation] (company >= 3 letters, operation >= 4 alphanumerics, max 100).`
    );
  }
}

/**
 * Backend Teamwork Graph call. Uses requestTeamworkGraph (not requestGraph).
 * Treats HTTP 200 with a GraphQL errors array as failure.
 */
export async function requestTwg<T = Record<string, unknown>>(
  operationName: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<TwgResult<T>> {
  assertOperationName(operationName);

  let lastError = "no-data";
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let status = 0;
    let json: unknown = null;
    try {
      const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
      status = res.status;
      json = await res.json().catch(() => null);
    } catch (err) {
      json = { errors: [{ message: String((err as Error)?.message || err) }] };
    }

    const error = firstErrorMessage(json, status);
    const data = (json as { data?: T })?.data;
    if (!error && data) {
      return { ok: true, data };
    }

    lastError = error || "no-data";
    const retryable = TRANSIENT.test(`${lastError} ${status}`);
    if (attempt < MAX_RETRIES && retryable) {
      await sleep(backoffMs(attempt));
      continue;
    }
    return { ok: false, error: lastError, data: data ?? null };
  }

  return { ok: false, error: lastError, data: null };
}

export async function fetchSignalSafely<T>(
  run: () => Promise<T>,
  fallbackReason: string
): Promise<SignalResult<T>> {
  try {
    return { status: "ok", data: await run() };
  } catch (err) {
    const reason = String((err as Error)?.message || err || fallbackReason).slice(0, 240);
    return { status: "unavailable", reason };
  }
}
