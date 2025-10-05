const { ipcMain } = require('electron');
const { htmlToPlainText } = require('../utils.js');

/**
 * Registers IPC handlers for chapter-related functionality.
 * @param {Database.Database} db - The application's database connection.
 * @param {object} windowManager - The window manager instance.
 */
function registerChapterHandlers(db, windowManager) {
	ipcMain.on('chapters:openEditor', (event, { novelId, chapterId }) => {
		windowManager.createChapterEditorWindow({ novelId, chapterId });
	});
	
	ipcMain.handle('chapters:updateField', (event, { chapterId, field, value }) => {
		const allowedFields = ['title', 'content'];
		if (!allowedFields.includes(field)) {
			return { success: false, message: 'Invalid field specified.' };
		}
		try {
			db.prepare(`UPDATE chapters SET ${field} = ? WHERE id = ?`).run(value, chapterId);
			return { success: true };
		} catch (error) {
			console.error(`Failed to update ${field} for chapter ${chapterId}:`, error);
			return { success: false, message: `Failed to save ${field}.` };
		}
	});
	
	ipcMain.handle('chapters:getRawContent', (event, { chapterId, field }) => {
		const allowedFields = ['content'];
		if (!allowedFields.includes(field)) {
			throw new Error('Invalid field specified.');
		}
		try {
			const result = db.prepare(`SELECT ${field} FROM chapters WHERE id = ?`).get(chapterId);
			return result ? result[field] : null;
		} catch (error) {
			console.error(`Failed to get raw content for chapter ${chapterId}:`, error);
			throw new Error('Database error while fetching chapter content.');
		}
	});
	
	ipcMain.handle('chapters:rename', (event, { chapterId, newTitle }) => {
		try {
			db.prepare('UPDATE chapters SET title = ? WHERE id = ?').run(newTitle, chapterId);
			return { success: true };
		} catch (error) {
			console.error(`Failed to rename chapter ${chapterId}:`, error);
			return { success: false, message: error.message };
		}
	});
	
	ipcMain.handle('chapters:delete', (event, { chapterId }) => {
		try {
			const chapter = db.prepare('SELECT section_id, chapter_order FROM chapters WHERE id = ?').get(chapterId);
			if (!chapter) throw new Error('Chapter not found.');
			
			db.transaction(() => {
				db.prepare('DELETE FROM chapters WHERE id = ?').run(chapterId);
				db.prepare('UPDATE chapters SET chapter_order = chapter_order - 1 WHERE section_id = ? AND chapter_order > ?')
					.run(chapter.section_id, chapter.chapter_order);
			})();
			
			return { success: true };
		} catch (error) {
			console.error(`Failed to delete chapter ${chapterId}:`, error);
			return { success: false, message: error.message };
		}
	});
	
	ipcMain.handle('chapters:insert', (event, { chapterId, direction }) => {
		try {
			const refChapter = db.prepare('SELECT novel_id, section_id, chapter_order FROM chapters WHERE id = ?').get(chapterId);
			if (!refChapter) throw new Error('Reference chapter not found.');
			
			const newOrder = direction === 'above' ? refChapter.chapter_order : refChapter.chapter_order + 1;
			
			db.transaction(() => {
				db.prepare('UPDATE chapters SET chapter_order = chapter_order + 1 WHERE section_id = ? AND chapter_order >= ?')
					.run(refChapter.section_id, newOrder);
				
				db.prepare('INSERT INTO chapters (novel_id, section_id, title, chapter_order, content) VALUES (?, ?, ?, ?, ?, ?)')
					.run(refChapter.novel_id, refChapter.section_id, 'New Chapter', newOrder, '<p></p>');
			})();
			
			return { success: true };
		} catch (error) {
			console.error(`Failed to insert chapter near ${chapterId}:`, error);
			return { success: false, message: error.message };
		}
	});
}

module.exports = { registerChapterHandlers };
