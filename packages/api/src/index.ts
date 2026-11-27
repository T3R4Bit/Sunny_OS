import createFetchClient, { type Client } from "openapi-fetch";
import type { paths } from "./schema";

export type { paths } from "./schema";
export * from "./socket";
export * from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type CoreClient = Client<paths>;

export function createClient(baseUrl: string, fetcher?: typeof fetch): CoreClient {
  return createFetchClient<paths>({
    baseUrl,
    credentials: "same-origin",
    ...(fetcher ? { fetch: (request: Request) => fetcher(request) } : {}),
  });
}

/** Resolves to the body, or throws ApiError with core's own explanation. */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (response.ok && data !== undefined) return data;
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw new ApiError(
    response.status,
    typeof detail === "string" ? detail : `request failed (${response.status})`,
  );
}
