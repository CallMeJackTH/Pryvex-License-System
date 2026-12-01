export const HANDOFF_CODE = "d0a8d0d1430939343b423acd39064ce54cd63f5bfe6be7c9ef67876c382d9139";
export const SCRIPT_CODE = "/d/97bf1e18c761";
export const ROOT_LOADER_URL = "https://pryvex-loader.vercel.app/bootstrap";

const LICENSE_KEY_PATTERN = /^PRYVEX-[A-Z0-9-]{12,64}$/;

export function createLoaderScript(value) {
  const key = String(value ?? "").trim().toUpperCase();

  if (!LICENSE_KEY_PATTERN.test(key)) {
    throw new Error("The stored license key has an invalid format.");
  }

  return [
    `getgenv().Key = "${key}"`,
    `getgenv().PryvexHandoffCode = "${HANDOFF_CODE}"`,
    `getgenv().Code = "${SCRIPT_CODE}"`,
    "",
    `loadstring(game:HttpGet("${ROOT_LOADER_URL}"))()`
  ].join("\n");
}
