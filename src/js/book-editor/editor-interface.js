/**
 * Creates an interface object for communicating with a specific editor iframe.
 * This standardizes how the main window sends commands and requests data from iframes.
 * @param {Window} contentWindow - The contentWindow of the target iframe.
 * @returns {object} An interface object with methods to interact with the iframe.
 */
export const createIframeEditorInterface = (contentWindow) => {
	const post = (type, payload) => contentWindow.postMessage({ type, payload }, window.location.origin);
	
	return {
		type: 'iframe',
		// MODIFICATION START: Add a promise-based method to get full HTML.
		getFullHtml: () => new Promise((resolve) => {
			const listener = (event) => {
				if (event.source === contentWindow && event.data.type === 'fullHtmlResponse') {
					window.removeEventListener('message', listener);
					resolve(event.data.payload.html);
				}
			};
			window.addEventListener('message', listener);
			post('prepareForGetFullHtml');
		}),
		// MODIFICATION END
		setEditable: (isEditable) => post('setEditable', { isEditable })
	};
};
