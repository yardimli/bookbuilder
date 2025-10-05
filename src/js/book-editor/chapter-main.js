import { setupTopToolbar, setActiveContentWindow, updateToolbarState } from './toolbar.js';
import { setupTypographySettings, getTypographySettings, generateTypographyStyleProperties } from './typography-settings.js';
import { initI18n, t, applyTranslationsTo } from '../i18n.js';
import { loadModals } from '../../utils/modal-loader.js';
import { showConfirmationModal, showInputModal } from './modals.js';
// MODIFICATION: Scroll sync logic is now self-contained and simplified.
import { scrollToChapter, setupIntersectionObserver } from './scroll-sync.js';
import { setupSearch } from './search.js';
import { setupSearchAndReplace } from './search-replace.js';
import { setupSpellcheckDropdown } from './spellcheck.js';
import { createIframeEditorInterface } from './editor-interface.js';
import { setupShortcuts } from './shortcuts.js';

const debounce = (func, delay) => {
	let timeout;
	const debounced = function (...args) {
		const context = this;
		clearTimeout(timeout);
		timeout = setTimeout(() => func.apply(context, args), delay);
	};
	
	debounced.cancel = () => {
		clearTimeout(timeout);
	};
	
	return debounced;
};

// --- State Management ---
let activeChapterId = null;
const chapterEditorViews = new Map();
let totalIframes = 0;
let iframesReadyCount = 0;
let viewInitialized = false;
let activeEditor = null; // contentWindow of the currently focused iframe editor.
let searchResultHandler = null;
let searchReplaceResultHandler = null;
// MODIFICATION: Removed state related to source selection and source editors.
let lastFocusedSourceEditor = null; // This is kept for now for shortcut focus, but repurposed.

// --- State Accessors and Mutators ---
const getActiveEditor = () => activeEditor;
// MODIFICATION: This function is now generic for any editable content outside an iframe.
const getLastFocusedSourceEditor = () => lastFocusedSourceEditor;
const setActiveEditor = (editorWindow) => { activeEditor = editorWindow; };
const setActiveChapterId = (chapterId, callback) => {
	if (chapterId && chapterId !== activeChapterId) {
		activeChapterId = chapterId;
		if (callback) callback(activeChapterId);
	}
};

// MODIFICATION: Debounced save function now saves to a single 'content' field.
const debouncedContentSave = debounce(async ({ chapterId, field, value }) => {
	if (field === 'content') {
		const tempDiv = document.createElement('div');
		tempDiv.innerHTML = value;
		const wordCount = tempDiv.textContent.trim().split(/\s+/).filter(Boolean).length;
		const chapterItem = document.getElementById(`content-chapter-scroll-target-${chapterId}`);
		if (chapterItem) {
			const wordCountEl = chapterItem.querySelector('.js-word-count');
			if (wordCountEl) {
				wordCountEl.textContent = `${wordCount.toLocaleString()}`;
			}
		}
	}
	
	try {
		await window.api.updateChapterField({ chapterId, field, value });
	} catch (error) {
		console.error(`[SAVE] Error saving ${field} for chapter ${chapterId}:`, error);
		window.showAlert(`Could not save ${field} changes.`);
	}
}, 1000);

// MODIFICATION: Debounced scroll save is simplified for a single column.
const debouncedSaveScroll = debounce((novelId, manuscriptEl) => {
	if (!novelId || !manuscriptEl || viewInitialized === false) return;
	const position = manuscriptEl.scrollTop;
	localStorage.setItem(`scroll-position-${novelId}`, position.toString());
}, 500);

function restoreScrollPosition (novelId, manuscriptEl) {
	const saved = localStorage.getItem(`scroll-position-${novelId}`);
	if (saved) {
		try {
			const position = parseFloat(saved);
			manuscriptEl.scrollTop = position;
			return true;
		} catch (e) {
			console.error('Failed to parse saved scroll position:', e);
			localStorage.removeItem(`scroll-position-${novelId}`);
		}
	}
	return false;
}

// MODIFICATION: Removed all functions related to source content editing and marker syncing.
// (renderSourceChapterContent, toggleSourceEditMode, saveSourceChanges, synchronizeMarkers)

async function renderManuscript (novelData) {
	// MODIFICATION: Renders into a single manuscript container.
	const manuscriptContainer = document.getElementById('js-manuscript-column-container');
	const fragment = document.createDocumentFragment();
	totalIframes = 0;
	
	const [
		sectionHeaderTpl,
		chapterTpl // Using the modified content-chapter template.
	] = await Promise.all([
		window.api.getTemplate('editor/section-header'),
		window.api.getTemplate('editor/content-chapter')
	]);
	
	const tempDiv = document.createElement('div');
	
	for (const section of novelData.sections) {
		const sectionHtml = sectionHeaderTpl
			.replace(/{{id}}/g, section.id)
			.replace(/{{title}}/g, section.title)
			.replace(/{{section_order}}/g, section.section_order);
		
		tempDiv.innerHTML = sectionHtml.trim();
		const sectionHeaderEl = tempDiv.firstChild;
		fragment.appendChild(sectionHeaderEl);
		
		if (!section.chapters || section.chapters.length === 0) {
			const noChaptersMessage = document.createElement('p');
			noChaptersMessage.className = 'px-8 py-6 text-base-content/60';
			noChaptersMessage.textContent = t('editor.noChaptersInSection');
			fragment.appendChild(noChaptersMessage);
			continue;
		}
		
		for (const chapter of section.chapters) {
			// MODIFICATION: Using the simplified chapter template.
			const chapterHtml = chapterTpl
				.replace(/{{id}}/g, chapter.id)
				.replace(/{{title}}/g, chapter.title)
				.replace(/{{word_count}}/g, chapter.word_count.toLocaleString());
			
			tempDiv.innerHTML = chapterHtml.trim();
			const chapterWrapper = tempDiv.firstChild;
			fragment.appendChild(chapterWrapper);
			
			const iframe = chapterWrapper.querySelector('iframe');
			
			totalIframes++;
			// MODIFICATION: Initial content is now from the single 'content' field.
			const viewInfo = { iframe, isReady: false, initialContent: chapter.content || '', initialResizeComplete: false };
			chapterEditorViews.set(chapter.id.toString(), viewInfo);
			
			iframe.addEventListener('load', () => {
				viewInfo.contentWindow = iframe.contentWindow;
				viewInfo.isReady = true;
				const settings = getTypographySettings();
				const styleProps = generateTypographyStyleProperties(settings);
				iframe.contentWindow.postMessage({ type: 'updateTypography', payload: { styleProps, settings } }, window.location.origin);
				iframe.contentWindow.postMessage({
					type: 'init',
					payload: {
						initialHtml: viewInfo.initialContent,
						isEditable: true,
						chapterId: chapter.id,
						field: 'content', // MODIFICATION: Field name is now 'content'.
						theme: document.documentElement.getAttribute('data-theme') || 'light',
						i18n: {}
					}
				}, window.location.origin);
			});
		}
	}
	
	manuscriptContainer.innerHTML = '';
	manuscriptContainer.appendChild(fragment);
	
	applyTranslationsTo(manuscriptContainer);
}

function populateNavDropdown (novelData) {
	const navDropdown = document.getElementById('js-chapter-nav-dropdown');
	navDropdown.innerHTML = '';
	
	novelData.sections.forEach(section => {
		const optgroup = document.createElement('optgroup');
		optgroup.label = `${section.section_order}. ${section.title}`;
		if (section.chapters?.length > 0) {
			section.chapters.forEach(chapter => {
				const option = new Option(chapter.title?.trim() ? ` ${chapter.title}` : `${chapter.chapter_order}. ...`, chapter.id);
				optgroup.appendChild(option);
			});
		}
		navDropdown.appendChild(optgroup);
	});
	
	navDropdown.addEventListener('change', () => scrollToChapter(navDropdown.value, setActiveChapterId));
}

function initializeView (novelId, novelData, initialChapterId) {
	if (viewInitialized) return;
	viewInitialized = true;
	
	const manuscriptContainer = document.getElementById('js-manuscript-column-container');
	
	setTimeout(() => {
		if (!restoreScrollPosition(novelId, manuscriptContainer)) {
			const chapterToLoad = initialChapterId || novelData.sections[0]?.chapters[0]?.id;
			if (chapterToLoad) {
				document.getElementById('js-chapter-nav-dropdown').value = chapterToLoad;
				setTimeout(() => scrollToChapter(chapterToLoad, setActiveChapterId), 50);
			}
		}
	}, 500);
}

// --- Main Initialization ---
document.addEventListener('DOMContentLoaded', async () => {
	await loadModals([
		'alert-modal', 'typography-settings-modal',
		'confirmation-modal', 'input-modal'
	], 'modal-placeholders');
	
	await initI18n();
	
	document.getElementById('js-refresh-page-btn')?.addEventListener('click', () => window.location.reload());
	
	const params = new URLSearchParams(window.location.search);
	const novelId = params.get('novelId');
	const initialChapterId = params.get('chapterId');
	
	window.showAlert = (message, title = t('common.error')) => {
		const modal = document.getElementById('alert-modal');
		if (modal) {
			modal.querySelector('#alert-modal-title').textContent = title;
			modal.querySelector('#alert-modal-content').textContent = message;
			modal.showModal();
		} else {
			alert(message);
		}
	};
	
	if (!novelId) {
		document.body.innerHTML = `<p class="text-error p-8">${t('editor.errorProjectMissing')}</p>`;
		return;
	}
	
	document.body.dataset.novelId = novelId;
	
	try {
		const novelData = await window.api.getFullManuscript(novelId);
		if (!novelData || !novelData.title) throw new Error('Failed to load project data.');
		
		document.title = t('editor.editing', { title: novelData.title });
		document.getElementById('js-novel-title').textContent = novelData.title;
		
		// MODIFICATION: Total word count is now based on the single 'word_count' field.
		const totalWords = novelData.sections?.flatMap(s => s.chapters).reduce((sum, ch) => sum + ch.word_count, 0) || 0;
		document.getElementById('js-total-word-count').textContent = `${totalWords.toLocaleString()} ${t('common.words')}`;
		
		const manuscriptContainer = document.getElementById('js-manuscript-column-container');
		
		if (!novelData.sections || novelData.sections.length === 0) {
			const noContentHtml = `<div class="p-8 text-center text-base-content/70"><p>${t('editor.noProjectContent')}</p><p class="text-sm mt-2">${t('editor.noProjectContentHelp')}</p></div>`;
			manuscriptContainer.innerHTML = noContentHtml;
			document.getElementById('js-chapter-nav-dropdown').disabled = true;
			return;
		}
		
		await renderManuscript(novelData);
		populateNavDropdown(novelData);
		
		setupTopToolbar({
			isChapterEditor: true,
			getActiveChapterId: () => activeChapterId,
			getChapterViews: (chapterId) => chapterEditorViews.get(chapterId.toString()),
		});
		setupTypographySettings({
			buttonId: 'typography-settings-btn',
			modalId: 'typography-settings-modal',
			formId: 'typography-settings-form',
			applyCallback: (styleProps, settings) => {
				chapterEditorViews.forEach(viewInfo => {
					if (viewInfo.isReady) {
						viewInfo.contentWindow.postMessage({ type: 'updateTypography', payload: { styleProps, settings } }, window.location.origin);
					}
				});
			}
		});
		setupIntersectionObserver(setActiveChapterId);
		setupSpellcheckDropdown();
		
		const searchAPI = setupSearch(chapterEditorViews, (handler) => { searchResultHandler = handler; });
		const searchReplaceAPI = setupSearchAndReplace(chapterEditorViews, (handler) => { searchReplaceResultHandler = handler; });
		
		setupShortcuts({
			searchAPI,
			searchReplaceAPI,
			getActiveEditor,
			getLastFocusedSourceEditor,
			chapterEditorViews
		});
		
		if (totalIframes === 0) {
			initializeView(novelId, novelData, initialChapterId);
		}
		
		manuscriptContainer.addEventListener('scroll', () => debouncedSaveScroll(novelId, manuscriptContainer));
		
		// MODIFICATION: Removed selectionchange listener for source content.
		
		// MODIFICATION: Simplified click listener for the single manuscript container.
		manuscriptContainer.addEventListener('click', async (event) => {
			const target = event.target;
			
			const chapterActionBtn = target.closest('.js-chapter-action');
			if (chapterActionBtn) {
				const { action, chapterId } = chapterActionBtn.dataset;
				if (action === 'rename') {
					const currentTitle = chapterActionBtn.closest('.flex.justify-between').querySelector('h3').textContent.split('(')[0].trim();
					const newTitle = await showInputModal(t('editor.renameChapter'), t('editor.promptNewChapterTitle'), currentTitle);
					if (newTitle) {
						await window.api.renameChapter({ chapterId, newTitle });
						window.location.reload();
					}
				} else if (action === 'delete') {
					if (await showConfirmationModal(t('editor.deleteChapter'), t('editor.confirmDeleteChapter'))) {
						await window.api.deleteChapter({ chapterId });
						window.location.reload();
					}
				} else if (action === 'insert-above' || action === 'insert-below') {
					await window.api.insertChapter({ chapterId, direction: action.replace('insert-', '') });
					window.location.reload();
				}
			}
			
			const sectionActionBtn = target.closest('.js-section-action');
			if (sectionActionBtn) {
				const { action, sectionId } = sectionActionBtn.dataset;
				if (action === 'rename') {
					const currentTitle = sectionActionBtn.closest('.flex.justify-between').querySelector('h2').textContent.split('. ')[1];
					const newTitle = await showInputModal(t('editor.renameAct'), t('editor.promptNewActTitle'), newTitle);
					if (newTitle) {
						await window.api.renameSection({ sectionId, newTitle });
						window.location.reload();
					}
				} else if (action === 'delete') {
					if (await showConfirmationModal(t('editor.deleteAct'), t('editor.confirmDeleteAct'))) {
						await window.api.deleteSection({ sectionId });
						window.location.reload();
					}
				} else if (action === 'insert-above' || action === 'insert-below') {
					await window.api.insertSection({ sectionId, direction: action.replace('insert-', '') });
					window.location.reload();
				}
			}
		});
		
		window.api?.onManuscriptScrollToChapter((event, chapterId) => {
			if (chapterId) {
				scrollToChapter(chapterId, setActiveChapterId);
				document.getElementById('js-chapter-nav-dropdown').value = chapterId;
			}
		});
		
		window.addEventListener('message', (event) => {
			const isFromKnownIframe = Array.from(chapterEditorViews.values()).some(view => view.iframe.contentWindow === event.source);
			if (!isFromKnownIframe) return;
			
			const { type, payload } = event.data;
			const sourceWindow = event.source;
			
			switch (type) {
				case 'editorFocused':
					setActiveEditor(sourceWindow);
					setActiveContentWindow(sourceWindow);
					updateToolbarState(payload.state);
					setActiveChapterId(payload.chapterId, (id) => {
						document.getElementById('js-chapter-nav-dropdown').value = id;
					});
					break;
				case 'editorBlurred':
					setTimeout(() => {
						if (document.activeElement.closest('#top-toolbar') || document.activeElement.closest('.modal')) return;
						setActiveEditor(null);
						setActiveContentWindow(null);
						updateToolbarState(null);
					}, 100);
					break;
				case 'stateUpdate':
					if (getActiveEditor() === sourceWindow) updateToolbarState(payload.state);
					break;
				case 'contentChanged':
					debouncedContentSave(payload);
					break;
				case 'resize': {
					const viewInfo = Array.from(chapterEditorViews.values()).find(v => v.contentWindow === sourceWindow);
					if (viewInfo) {
						viewInfo.iframe.style.height = `${payload.height}px`;
						if (!viewInfo.initialResizeComplete) {
							viewInfo.initialResizeComplete = true;
							iframesReadyCount++;
							if (iframesReadyCount >= totalIframes && !viewInitialized) {
								initializeView(novelId, novelData, initialChapterId);
							}
						}
					}
					break;
				}
				case 'scrollToCoordinates': {
					const viewInfo = Array.from(chapterEditorViews.values()).find(v => v.contentWindow === event.source);
					if (viewInfo) {
						const iframeRect = viewInfo.iframe.getBoundingClientRect();
						const containerRect = manuscriptContainer.getBoundingClientRect();
						const scrollPosition = manuscriptContainer.scrollTop + (iframeRect.top - containerRect.top) + payload.top - 100;
						manuscriptContainer.scrollTo({ top: scrollPosition, behavior: 'smooth' });
					}
					break;
				}
				case 'search:results':
					if (searchResultHandler) searchResultHandler(payload);
					break;
				case 'search-replace:results':
				case 'search-replace:replaced':
				case 'search-replace:replacedAll':
					if (searchReplaceResultHandler) searchReplaceResultHandler(type, payload);
					break;
				// MODIFICATION: Removed markerClicked case.
				case 'shortcut:find':
					if (searchReplaceAPI.isHidden()) {
						searchAPI.toggle(true);
					}
					break;
				case 'shortcut:find-replace':
					searchReplaceAPI.toggle(true);
					break;
				// MODIFICATION: Removed shortcut cases for focusing source/target.
				case 'shortcut:focus-target':
					sourceWindow.postMessage({ type: 'focusEditor' }, window.location.origin);
					break;
			}
		});
		
	} catch (error) {
		console.error('Failed to load manuscript data:', error);
		document.body.innerHTML = `<p class="p-8 text-error">${t('editor.errorLoadManuscript', { message: error.message })}</p>`;
	}
});
