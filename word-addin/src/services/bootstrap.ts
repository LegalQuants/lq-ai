import { modelClient } from "@/services/modelClient";
import { skillClient } from "@/services/skillClient";

/** Only a successful protected lookup can establish a document deadline.
 * Skills load alongside models and cannot grant access on their own. */
export async function initializeApp(): Promise<number | null> {
  let deadline = 0;
  const [, permitted] = await Promise.all([
    skillClient.get(),
    modelClient.get((expiresAt) => {
      deadline = expiresAt;
    }),
  ]);
  return permitted && Date.now() < deadline ? deadline : null;
}
