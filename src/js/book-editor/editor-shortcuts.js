import { keymap } from 'prosemirror-keymap';

/**
 * Creates a ProseMirror keymap plugin for handling application-wide shortcuts
 * that need to be communicated to the parent window.
 * @param {function} postToParent - A function to post messages to the parent window.
 * @returns {Plugin} A ProseMirror keymap plugin instance.
 */
export function createShortcutKeymap(postToParent) {
	return keymap({
		'Mod-f': () => {
			postToParent('shortcut:find');
			return true; // Mark as handled
		},
		'Mod-h': () => {
			postToParent('shortcut:find-replace');
			return true;
		}
	});
}
