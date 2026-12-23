import { attribute, PACKAGE_NS, parseXmlElements } from "./docxXml";

//* Writing a part back into the Flat OPC package Word's getOoxml returns. parseFlatOpcParts
// (DocxToJson.ts) reads the parts; this is its other half, found the same way, so a part is
// put back exactly where it was read from and every other byte of the package is kept.

const partDataRange = (flatOpc: string, path: string) => {
  const roots = parseXmlElements(flatOpc);
  if (roots.length !== 1 || roots[0].namespace !== PACKAGE_NS || roots[0].local !== "package")
    throw new Error("Expected a Flat OPC package.");
  const name = path.replace(/^\/+/, "");
  const part = roots[0].children.find(
    (node) =>
      node.namespace === PACKAGE_NS &&
      node.local === "part" &&
      attribute(node, "name", PACKAGE_NS)?.replace(/^\/+/, "") === name
  );
  const data = part?.children.find(
    (node) => node.namespace === PACKAGE_NS && node.local === "xmlData"
  );
  if (data?.children.length !== 1) throw new Error(`The package has no XML part ${name}.`);
  return { start: data.openEnd, end: data.end - `</${data.name}>`.length };
};

/** The package with the XML of the part at `path` (e.g. "word/document.xml") replaced. */
export const replaceFlatOpcPart = (flatOpc: string, path: string, xml: string): string => {
  const { start, end } = partDataRange(flatOpc, path);
  return flatOpc.slice(0, start) + xml + flatOpc.slice(end);
};
