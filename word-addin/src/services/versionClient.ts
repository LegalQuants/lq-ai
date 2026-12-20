/**
 * Add-in ↔ deployment version handshake network call (M3-B8) — see
 * `lib/version.ts` for the types + comparison logic this wraps.
 *
 * The app stops on a known mismatch and warns if the check is unavailable.
 * The installed version comes from the bundle, independent of the API.
 */
import { getVersionApiV1WordAddinVersionGet } from "@/generated/sdk.gen";
import { classifyVersion, type VersionHandshakeResponse, type VersionInfo } from "@/lib/version";

/** Best-effort fetch of the version handshake. Never throws — the
 *  caller renders `status="unknown"` UI when the network call fails so
 *  an offline / misconfigured deployment doesn't lock the operator out
 *  of seeing the task pane at all. The generated client already
 *  swallows network/response failures into `error` rather than
 *  throwing (see `taskpane/auth.ts`'s `runRefresh` docstring for the
 *  same behavior verified against its source), so no try/catch is
 *  needed here either. */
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
    typeof handshake.addin_min_compatible_version !== "string" ||
    typeof handshake.addin_max_compatible_version !== "string"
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
