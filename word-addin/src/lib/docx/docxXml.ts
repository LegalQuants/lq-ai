import { XMLParser, XMLValidator, type XMLMetaData } from "fast-xml-parser";

export const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const WORD_STRICT_NS = "http://purl.oclc.org/ooxml/wordprocessingml/main";
export const PACKAGE_NS = "http://schemas.microsoft.com/office/2006/xmlPackage";

export type XmlElement = {
  name: string;
  local: string;
  namespace?: string;
  attributes: Record<string, string>;
  namespaces: Record<string, string>;
  start: number;
  end: number;
  openEnd: number;
  children: XmlElement[];
  text: string;
};

type OrderedNode = Record<string, unknown> & { [key: symbol]: XMLMetaData };

/** Source locations refer to the original string, including its CRLF line endings. */
export const parseXmlElements = (
  xml: string,
  namespaces: Record<string, string> = {}
): XmlElement[] => {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error("DTD and entity declarations are unsupported.");
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error(`Invalid XML: ${valid.err.msg}`);
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: "",
    captureMetaData: true,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
  });
  // fast-xml-parser normalizes CRLF before recording locations.
  const crlfPositions = Array.from(xml.matchAll(/\r\n/g), (match, index) => match.index - index);
  const originalPosition = (position: number) => {
    let low = 0;
    let high = crlfPositions.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (crlfPositions[middle] < position) low = middle + 1;
      else high = middle;
    }
    return position + low;
  };
  const metadataKey = XMLParser.getMetaDataSymbol() as symbol;
  const walk = (nodes: OrderedNode[], inherited: Record<string, string>): XmlElement[] =>
    nodes.flatMap((node) => {
      const name = Object.keys(node).find((key) => key !== ":@" && !key.startsWith("#"));
      if (!name || name.startsWith("?")) return [];
      const metadata = node[metadataKey];
      if (metadata?.startIndex === undefined || metadata.endIndex === undefined) {
        throw new Error("XML parser did not supply source locations.");
      }
      const attributes = (node[":@"] ?? {}) as Record<string, string>;
      const namespaces = { ...inherited };
      for (const [key, value] of Object.entries(attributes)) {
        if (key === "xmlns") namespaces[""] = value;
        else if (key.startsWith("xmlns:")) namespaces[key.slice(6)] = value;
      }
      const colon = name.indexOf(":");
      const prefix = colon === -1 ? "" : name.slice(0, colon);
      const start = originalPosition(metadata.startIndex);
      const end = originalPosition(metadata.endIndex);
      const rawChildren = node[name] as OrderedNode[];
      // Quoted '>' characters are legal in attributes.
      const opening = /^<(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(xml.slice(start, end));
      if (!opening) throw new Error("Cannot locate XML opening tag.");
      return [
        {
          name,
          local: colon === -1 ? name : name.slice(colon + 1),
          namespace: namespaces[prefix],
          attributes,
          namespaces,
          start,
          end,
          openEnd: start + opening[0].length,
          children: walk(rawChildren, namespaces),
          text: rawChildren
            .map((child) => (typeof child["#text"] === "string" ? child["#text"] : ""))
            .join(""),
        },
      ];
    });
  return walk(parser.parse(xml) as OrderedNode[], namespaces);
};

export const descendants = (nodes: XmlElement[]): XmlElement[] =>
  nodes.flatMap((node) => [node, ...descendants(node.children)]);

export const isWord = (node: XmlElement, local: string) =>
  node.local === local && (node.namespace === WORD_NS || node.namespace === WORD_STRICT_NS);

export const attribute = (
  node: XmlElement,
  local: string,
  namespace?: string
): string | undefined => {
  for (const [name, value] of Object.entries(node.attributes)) {
    const colon = name.indexOf(":");
    if ((colon === -1 ? name : name.slice(colon + 1)) !== local) continue;
    if (namespace && node.namespaces[name.slice(0, colon)] !== namespace) continue;
    return value;
  }
  return undefined;
};

export const escapeXml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character] ??
      character
  );
