/**
 * What a screen reader hears on arriving at a chat: its title, once. The title can come after
 * the navigation (the chat is still being read), so it is announced when it does; a later rename
 * or automatic title of the same chat says nothing.
 */
export function createArrivalAnnouncer(say: (text: string) => void) {
	let chatId: string | undefined;
	let said = false;
	return (urlChatId: string | undefined, title: string | null): void => {
		if (urlChatId !== chatId) {
			chatId = urlChatId;
			said = false;
			say('');
		}
		// No chat, still loading, or denied: nothing may be left to read out.
		if (!title) say('');
		else if (!said) {
			said = true;
			say(title);
		}
	};
}
