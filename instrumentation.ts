import type { Instrumentation } from "next";

// Log the route pattern and digest only. URLs, headers, messages and request
// bodies can contain customer data or unsubscribe and authentication tokens.
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  console.error(
    JSON.stringify({
      event: "server_request_error",
      digest:
        error && typeof error === "object" && "digest" in error && typeof error.digest === "string"
          ? error.digest.slice(0, 64)
          : undefined,
      route: context.routePath,
      method: request.method,
      type: context.routeType,
    }),
  );
};
