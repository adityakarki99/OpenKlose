/** What a comment stores of a clicked element: without what only styling needs. @param {import('../types').StyleTarget} target @returns {import('../types').SelectedElementInfo} */
export const toElement = ({ fullClasses: _classes, fullText: _text, index: _index, count: _count, ...element }) => element;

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
  const looks = ['color', 'background', 'border', 'size', 'weight', 'align'];
  const lookOf = (look) => (look && looks.every((key) => typeof look[key] === 'string') ? { look: Object.fromEntries(looks.map((key) => [key, look[key].slice(0, 80)])) } : {});
  return value
    .slice(0, 6)
    .filter((t) => t && typeof t === 'object' && text.every((key) => typeof t[key] === 'string') && Number.isInteger(t.index) && Number.isInteger(t.count))
    .map((t) => /** @type {any} */ ({ ...Object.fromEntries([...text, 'index', 'count'].map((key) => [key, t[key]])), ...lookOf(t.look) }));
}
