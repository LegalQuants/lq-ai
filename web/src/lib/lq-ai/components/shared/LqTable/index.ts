import Root from './Root.svelte';
import Head from './Head.svelte';
import Body from './Body.svelte';
import Row from './Row.svelte';
import Th from './Th.svelte';
import Td from './Td.svelte';

// Same assembly as LqHoverCard: the parts are static properties of the Root
// export, so `<LqTable>` is the Root and `<LqTable.Row>` etc. are the parts.
const LqTable = Root as typeof Root & {
	Head: typeof Head;
	Body: typeof Body;
	Row: typeof Row;
	Th: typeof Th;
	Td: typeof Td;
};
LqTable.Head = Head;
LqTable.Body = Body;
LqTable.Row = Row;
LqTable.Th = Th;
LqTable.Td = Td;

export default LqTable;
