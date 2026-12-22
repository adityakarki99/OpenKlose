/**
 * The elements a preview says were clicked (`styleTargets` in elementInfo.js),
 * keeping only well-formed ones: the preview runs code Klose didn't write.
 *
 * @param {unknown} value
 * @returns {import('../types').StyleTarget[]}
 */
export function readStyleTargets(value) {
  if (!Array.isArray(value)) return [];
  const text = ['tagName', 'text', 'classes', 'path', 'locator', 'fullClasses', 'fullText'];
  return value
    .slice(0, 6)
    .filter((t) => t && typeof t === 'object' && text.every((key) => typeof t[key] === 'string') && Number.isInteger(t.index) && Number.isInteger(t.count))
    .map((t) => /** @type {any} */ (Object.fromEntries([...text, 'index', 'count'].map((key) => [key, t[key]]))));
}
