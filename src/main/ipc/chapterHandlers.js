const { ipcMain } = require('electron');

/**
 * Registers IPC handlers for chapter-related database operations.
 * @param {Database.Database} db - The better-sqlite3 database instance.
 */
function registerChapterHandlers(db) {
	/**
	 * Update a single field of a chapter.
	 * The `field` parameter is validated against a whitelist of editable columns.
	 */
	ipcMain.handle('chapters:updateField', async (event, { chapterId, field, value }) => {
		try {
			// Whitelist of allowed fields to prevent SQL injection.
			const allowedFields = ['title', 'content', 'status'];
			if (!allowedFields.includes(field)) {
				throw new Error(`Updating the field '${field}' is not allowed.`);
			}
			
			// The field name is sanitized by the whitelist check above.
			const stmt = db.prepare(`UPDATE chapters SET ${field} = ? WHERE id = ?`);
			const info = stmt.run(value, chapterId);
			
			return { success: true, changes: info.changes };
		} catch (error) {
			console.error(`Failed to update field ${field} for chapter ${chapterId}:`, error);
			return { success: false, message: error.message };
		}
	});
	
	/**
	 * Rename a chapter.
	 */
	ipcMain.handle('chapters:rename', async (event, { chapterId, newTitle }) => {
		try {
			const stmt = db.prepare('UPDATE chapters SET title = ? WHERE id = ?');
			const info = stmt.run(newTitle, chapterId);
			return { success: true, changes: info.changes };
		} catch (error) {
			console.error(`Failed to rename chapter ${chapterId}:`, error);
			return { success: false, message: error.message };
		}
	});
	
	/**
	 * Delete a chapter and re-order the remaining chapters in the section.
	 */
	ipcMain.handle('chapters:delete', async (event, { chapterId }) => {
		try {
			const result = db.transaction(() => {
				const chapterToDelete = db.prepare('SELECT novel_id, section_id, chapter_order FROM chapters WHERE id = ?').get(chapterId);
				if (!chapterToDelete) {
					throw new Error(`Chapter with ID ${chapterId} not found.`);
				}
				
				const { novel_id, section_id, chapter_order } = chapterToDelete;
				
				// Delete the chapter.
				db.prepare('DELETE FROM chapters WHERE id = ?').run(chapterId);
				
				// Re-order subsequent chapters in the same section.
				const updateStmt = db.prepare('UPDATE chapters SET chapter_order = chapter_order - 1 WHERE novel_id = ? AND section_id = ? AND chapter_order > ?');
				updateStmt.run(novel_id, section_id, chapter_order);
				
				return { success: true, novelId: novel_id };
			})();
			
			return result;
		} catch (error) {
			console.error(`Failed to delete chapter ${chapterId}:`, error);
			return { success: false, message: error.message };
		}
	});
	
	/**
	 * Insert a new chapter above or below a reference chapter.
	 */
	ipcMain.handle('chapters:insert', async (event, { chapterId, direction, title }) => {
		try {
			// The transaction ensures that both the UPDATE and INSERT operations succeed or fail together.
			const result = db.transaction(() => {
				// 1. Get the reference chapter to determine novel_id, section_id, and the base order.
				const refChapter = db.prepare('SELECT novel_id, section_id, chapter_order FROM chapters WHERE id = ?').get(chapterId);
				if (!refChapter) {
					throw new Error(`Reference chapter with ID ${chapterId} not found.`);
				}
				
				const { novel_id, section_id, chapter_order } = refChapter;
				const newOrder = direction === 'above' ? chapter_order : chapter_order + 1;
				
				// 2. Make space for the new chapter by shifting the order of subsequent chapters.
				const shiftStmt = db.prepare('UPDATE chapters SET chapter_order = chapter_order + 1 WHERE novel_id = ? AND section_id = ? AND chapter_order >= ?');
				shiftStmt.run(novel_id, section_id, newOrder);
				
				// 3. Insert the new chapter with default values.
				const newTitle = title || 'New Chapter';
				const content = '<p></p>'; // Default to an empty paragraph.
				const status = 'draft'; // Default status.
				
				// FIX: This is the corrected INSERT statement.
				// The error "6 values for 5 columns" indicates the original statement was likely missing a column
				// in its column list (probably 'status'). The corrected statement includes all 6 columns
				// to match the 6 values being provided.
				const insertStmt = db.prepare(
					'INSERT INTO chapters (novel_id, section_id, title, content, status, chapter_order) VALUES (?, ?, ?, ?, ?, ?)'
				);
				const info = insertStmt.run(novel_id, section_id, newTitle, content, status, newOrder);
				
				return {
					success: true,
					newChapterId: info.lastInsertRowid,
					novelId: novel_id
				};
			})(); // Immediately execute the transaction function.
			
			return result;
		} catch (error) {
			console.error(`Failed to insert chapter near ${chapterId}:`, error);
			return { success: false, message: error.message };
		}
	});
}

module.exports = { registerChapterHandlers };
