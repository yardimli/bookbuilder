// MODIFICATION: This file is now simplified for a single-column layout.
let isScrollingProgrammatically = false;

// MODIFICATION START: New helper function to manage nav item highlighting.
function updateNavHighlight (activeChapterId) {
	const navContainer = document.getElementById('js-nav-list-container');
	if (!navContainer) return;
	
	navContainer.querySelectorAll('.nav-chapter-item').forEach(item => {
		item.classList.remove('active');
	});
	
	if (activeChapterId) {
		const activeItem = navContainer.querySelector(`.nav-chapter-item[data-chapter-id="${activeChapterId}"]`);
		if (activeItem) {
			activeItem.classList.add('active');
			// Optional: scroll the nav list itself to keep the active item in view
			activeItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		}
	}
}
// MODIFICATION END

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
	// MODIFICATION START: Manually update nav highlight on programmatic scroll.
	updateNavHighlight(chapterId);
	// MODIFICATION END
	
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
	
	const observer = new IntersectionObserver((entries) => {
		if (isScrollingProgrammatically) return;
		
		// Find the entry that is most visible in the viewport center.
		let bestEntry = null;
		let bestRatio = -1;
		
		entries.forEach(entry => {
			if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
				bestRatio = entry.intersectionRatio;
				bestEntry = entry;
			}
		});
		
		if (bestEntry) {
			const chapterId = bestEntry.target.dataset.chapterId;
			setActiveChapterIdCallback(chapterId);
			// MODIFICATION: Update nav highlight based on scroll.
			updateNavHighlight(chapterId);
		}
	}, {
		root: container,
		// MODIFICATION: Adjust rootMargin to better detect the "center" item.
		rootMargin: '-40% 0px -40% 0px',
		threshold: [0, 0.25, 0.5, 0.75, 1.0] // More thresholds for better ratio calculation
	});
	
	container.querySelectorAll('.manuscript-chapter-item').forEach(el => observer.observe(el));
}
