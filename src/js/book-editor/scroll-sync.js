// MODIFICATION: This file is now simplified for a single-column layout.
let isScrollingProgrammatically = false;

/**
 * Scrolls the manuscript column to a specific chapter.
 * @param {string} chapterId - The ID of the chapter to scroll to.
 * @param {function} setActiveChapterIdCallback - Callback to update the active chapter ID state.
 */
export function scrollToChapter (chapterId, setActiveChapterIdCallback) {
	const target = document.getElementById(`content-chapter-scroll-target-${chapterId}`);
	const container = document.getElementById('js-manuscript-column-container');
	
	isScrollingProgrammatically = true;
	
	if (target && container) {
		const containerRect = container.getBoundingClientRect();
		const targetRect = target.getBoundingClientRect();
		const offsetTop = targetRect.top - containerRect.top;
		const scrollPosition = container.scrollTop + offsetTop - 100; // 100px offset from top
		
		container.scrollTo({
			top: scrollPosition,
			behavior: 'smooth'
		});
	}
	
	setActiveChapterIdCallback(chapterId);
	
	setTimeout(() => {
		isScrollingProgrammatically = false;
	}, 1000); // Allow time for smooth scroll to complete
}

/**
 * Sets up the intersection observer to track the active chapter in the manuscript column.
 * @param {function} setActiveChapterIdCallback - Callback to update the active chapter ID state.
 */
export function setupIntersectionObserver (setActiveChapterIdCallback) {
	const container = document.getElementById('js-manuscript-column-container');
	const navDropdown = document.getElementById('js-chapter-nav-dropdown');
	
	const observer = new IntersectionObserver((entries) => {
		if (isScrollingProgrammatically) return;
		
		entries.forEach(entry => {
			if (entry.isIntersecting) {
				const chapterId = entry.target.dataset.chapterId;
				setActiveChapterIdCallback(chapterId, (newActiveId) => {
					navDropdown.value = newActiveId;
				});
			}
		});
	}, {
		root: container,
		rootMargin: '-40% 0px -60% 0px',
		threshold: 0
	});
	
	container.querySelectorAll('.manuscript-chapter-item').forEach(el => observer.observe(el));
}
