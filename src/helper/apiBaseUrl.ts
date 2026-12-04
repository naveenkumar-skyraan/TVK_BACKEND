/**
 * Resolve the externally reachable API base URL.
 * BASE_API_URL is the single source of truth across media URLs and Swagger.
 */
export const getApiBaseUrl = (): string => {
  const configuredBaseUrl = String(process.env.BASE_API_URL || "").trim().replace(/\/+$/, "");

  if (!configuredBaseUrl) {
    throw new Error("BASE_API_URL is required. Set it in the server .env file to the public API base URL.");
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(configuredBaseUrl);
  } catch {
    throw new Error("BASE_API_URL must be a valid absolute URL, including http:// or https://.");
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("BASE_API_URL must use http:// or https://.");
  }

  return configuredBaseUrl;
};
