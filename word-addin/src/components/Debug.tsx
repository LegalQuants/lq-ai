import { actions } from "@/actions";
import { modelsAtom } from "@/store";
import { Button } from "@mantine/core";
import { useAtom } from "jotai";
import { JSONTree } from "react-json-tree";

export const Debug = () => {
  const [data] = useAtom(modelsAtom);

  return (
    <>
      <Button onClick={() => actions.copyToClipboard(JSON.stringify(data))}>Copy</Button>
      <JSONTree data={data} />
    </>
  );
};
