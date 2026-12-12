import { useAuth } from "@/auth/AuthContext";
import { DEFAULT_REVISION_AUTHOR } from "@/word/WordDocx";

/** Who the add-in's edits to the document are by: the signed-in user. */
export const useRevisionAuthor = () => {
  const { user } = useAuth();
  return user?.display_name?.trim() || user?.email || DEFAULT_REVISION_AUTHOR;
};
