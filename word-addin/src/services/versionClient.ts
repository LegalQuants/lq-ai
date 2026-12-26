/**
 * Add-in ↔ deployment version handshake network call (M3-B8) — see
 * `lib/version.ts` for the types + comparison logic this wraps.
 *
 * The app stops on a known mismatch and offers retry if the check is unavailable.
 * The installed version comes from the bundle, independent of the API.
 */
import { getVersionApiV1WordAddinVersionGet } from "@/generated/sdk.gen";
import { classifyVersion, type VersionHandshakeResponse, type VersionInfo } from "@/lib/version";

/** Allow another compatibility check before any credential or account requests. */
export async function fetchVersionInfo(
  installedVersion: string = __ADDIN_VERSION__
): Promise<VersionInfo> {
  const { data, error, response } = await getVersionApiV1WordAddinVersionGet();
  if (error || !data) {
    return {
      status: "unknown",
      installed_version: installedVersion,
      handshake: null,
      error: response
        ? `Deployment returned ${response.status} ${response.statusText}.`
        : "Could not reach the deployment to check the add-in version.",
    };
  }
  const handshake = data as VersionHandshakeResponse;
  if (
    !handshake.deployment_version ||
    typeof handshake.deployment_version !== "string" ||
    ![handshake.addin_min_compatible_version, handshake.addin_max_compatible_version].every(
      (value) => typeof value === "string" && /^\d+(\.\d+)*([-+].+)?$/.test(value)
    )
  ) {
    return {
      status: "unknown",
      installed_version: installedVersion,
      handshake: null,
      error: "Deployment returned an incomplete compatibility range.",
    };
  }
  return {
    status: classifyVersion(installedVersion, handshake),
    installed_version: installedVersion,
    handshake,
    error: null,
  };
}
