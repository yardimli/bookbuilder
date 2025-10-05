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
// MODIFICATION START: Add state for side panels and preview.
let isNavCollapsed = false;
let isPreviewCollapsed = false;
let currentPreviewDevice = 'kindle';
const debouncedPreviewUpdate = debounce(updatePreview, 300);
// MODIFICATION END
let lastFocusedSourceEditor = null;

// --- State Accessors and Mutators ---
const getActiveEditor = () => activeEditor;
const getLastFocusedSourceEditor = () => lastFocusedSourceEditor;
const setActiveEditor = (editorWindow) => { activeEditor = editorWindow; };
const setActiveChapterId = (chapterId, callback) => {
	if (chapterId && chapterId !== activeChapterId) {
		activeChapterId = chapterId;
		// MODIFICATION: Trigger preview update when active chapter changes.
		updatePreview();
		if (callback) callback(activeChapterId);
	}
};

// MODIFICATION: Add preview update to the save function.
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
		// If the changed content belongs to the active chapter, update the preview.
		if (chapterId.toString() === activeChapterId?.toString()) {
			debouncedPreviewUpdate();
		}
	} catch (error) {
		console.error(`[SAVE] Error saving ${field} for chapter ${chapterId}:`, error);
		window.showAlert(`Could not save ${field} changes.`);
	}
}, 1000);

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

// MODIFICATION START: New function to update the preview panel.
async function updatePreview () {
	const previewContentEl = document.getElementById('js-preview-content');
	if (!previewContentEl) return;
	
	if (!activeChapterId) {
		previewContentEl.innerHTML = `<p class="text-base-content/60 text-center p-8" data-i18n="editor.noChapterInView">${t('editor.noChapterInView')}</p>`;
		return;
	}
	
	const viewInfo = chapterEditorViews.get(activeChapterId.toString());
	if (viewInfo && viewInfo.isReady) {
		const editorInterface = createIframeEditorInterface(viewInfo.contentWindow);
		const html = await editorInterface.getFullHtml();
		previewContentEl.innerHTML = html;
	} else {
		// Fallback if iframe isn't ready, use initial content
		previewContentEl.innerHTML = viewInfo?.initialContent || `<p class="text-error">Preview not available.</p>`;
	}
}
// MODIFICATION END

async function renderManuscript (novelData) {
	const manuscriptContainer = document.getElementById('js-manuscript-column-container');
	const fragment = document.createDocumentFragment();
	totalIframes = 0;
	
	const [
		sectionHeaderTpl,
		chapterTpl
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
			const chapterHtml = chapterTpl
				.replace(/{{id}}/g, chapter.id)
				.replace(/{{title}}/g, chapter.title)
				.replace(/{{word_count}}/g, chapter.word_count.toLocaleString());
			
			tempDiv.innerHTML = chapterHtml.trim();
			const chapterWrapper = tempDiv.firstChild;
			fragment.appendChild(chapterWrapper);
			
			const iframe = chapterWrapper.querySelector('iframe');
			
			totalIframes++;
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
						field: 'content',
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

// MODIFICATION START: Replaced populateNavDropdown with populateNavList.
function populateNavList (novelData) {
	const navContainer = document.getElementById('js-nav-list-container');
	if (!navContainer) return;
	
	const list = document.createElement('ul');
	
	novelData.sections.forEach(section => {
		const sectionTitle = document.createElement('li');
		sectionTitle.className = 'nav-section-title';
		sectionTitle.textContent = `${section.section_order}. ${section.title}`;
		list.appendChild(sectionTitle);
		
		if (section.chapters?.length > 0) {
			section.chapters.forEach(chapter => {
				const chapterItem = document.createElement('li');
				chapterItem.className = 'nav-chapter-item';
				chapterItem.dataset.chapterId = chapter.id;
				chapterItem.innerHTML = `<a href="#" data-chapter-id="${chapter.id}">${chapter.title?.trim() ? chapter.title : `Chapter ${chapter.chapter_order}`}</a>`;
				list.appendChild(chapterItem);
			});
		}
	});
	
	navContainer.innerHTML = '';
	navContainer.appendChild(list);
	
	navContainer.addEventListener('click', (e) => {
		e.preventDefault();
		const link = e.target.closest('a[data-chapter-id]');
		if (link) {
			const chapterId = link.dataset.chapterId;
			scrollToChapter(chapterId, setActiveChapterId);
		}
	});
}
// MODIFICATION END

function initializeView (novelId, novelData, initialChapterId) {
	if (viewInitialized) return;
	viewInitialized = true;
	
	const manuscriptContainer = document.getElementById('js-manuscript-column-container');
	
	setTimeout(() => {
		if (!restoreScrollPosition(novelId, manuscriptContainer)) {
			const chapterToLoad = initialChapterId || novelData.sections[0]?.chapters[0]?.id;
			if (chapterToLoad) {
				setTimeout(() => scrollToChapter(chapterToLoad, setActiveChapterId), 50);
			}
		}
	}, 500);
}

// MODIFICATION START: New function to set up side panel controls.
function setupSidePanels () {
	const navPanel = document.getElementById('js-nav-panel');
	const previewPanel = document.getElementById('js-preview-panel');
	const toggleNavBtn = document.getElementById('js-toggle-nav-btn');
	const togglePreviewBtn = document.getElementById('js-toggle-preview-btn');
	const previewDeviceSelect = document.getElementById('js-preview-device-select');
	const previewContentWrapper = document.getElementById('js-preview-content-wrapper');
	
	if (!navPanel || !previewPanel || !toggleNavBtn || !togglePreviewBtn || !previewDeviceSelect) return;
	
	toggleNavBtn.addEventListener('click', () => {
		isNavCollapsed = !isNavCollapsed;
		navPanel.classList.toggle('collapsed', isNavCollapsed);
	});
	
	togglePreviewBtn.addEventListener('click', () => {
		isPreviewCollapsed = !isPreviewCollapsed;
		previewPanel.classList.toggle('collapsed', isPreviewCollapsed);
	});
	
	const applyDeviceStyle = (device) => {
		currentPreviewDevice = device;
		const classList = ['preview-kindle', 'preview-iphone', 'preview-ipad', 'preview-desktop', 'preview-print'];
		// The wrapper is the element that gets the device frame styles
		const wrapper = document.getElementById('js-preview-content-wrapper');
		wrapper.classList.remove(...classList);
		wrapper.classList.add(`preview-${device}`);
	};
	
	previewDeviceSelect.addEventListener('change', (e) => {
		applyDeviceStyle(e.target.value);
	});
	
	// Apply initial style
	applyDeviceStyle(previewDeviceSelect.value);
}
// MODIFICATION END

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
		
		const totalWords = novelData.sections?.flatMap(s => s.chapters).reduce((sum, ch) => sum + ch.word_count, 0) || 0;
		document.getElementById('js-total-word-count').textContent = `${totalWords.toLocaleString()} ${t('common.words')}`;
		
		const manuscriptContainer = document.getElementById('js-manuscript-column-container');
		
		if (!novelData.sections || novelData.sections.length === 0) {
			const noContentHtml = `<div class="p-8 text-center text-base-content/70"><p>${t('editor.noProjectContent')}</p><p class="text-sm mt-2">${t('editor.noProjectContentHelp')}</p></div>`;
			manuscriptContainer.innerHTML = noContentHtml;
			// MODIFICATION: Disable new nav list container area
			document.getElementById('js-nav-panel').classList.add('hidden');
			document.getElementById('js-preview-panel').classList.add('hidden');
			return;
		}
		
		await renderManuscript(novelData);
		// MODIFICATION: Call new nav list function
		populateNavList(novelData);
		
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
				// Also update the preview when typography changes
				debouncedPreviewUpdate();
			}
		});
		// MODIFICATION: Setup new UI components
		setupSidePanels();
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
					setActiveChapterId(payload.chapterId);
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
				case 'shortcut:find':
					if (searchReplaceAPI.isHidden()) {
						searchAPI.toggle(true);
					}
					break;
				case 'shortcut:find-replace':
					searchReplaceAPI.toggle(true);
					break;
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
