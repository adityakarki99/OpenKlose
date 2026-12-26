/**
 * What a person would call an element, instead of its tag. Used wherever Klose
 * shows an element: the hover outline in a preview, comments, the comment list
 * and Style. The text handed to the agent keeps the exact tag, path and classes
 * (`elementDetailLine` in feedback.js). Pure, and small: it goes into the
 * script that runs inside a page.
 */

const TAGS = {
  button: 'Button', a: 'Link', p: 'Text', span: 'Text', strong: 'Text', em: 'Text', small: 'Text', label: 'Label', img: 'Picture', svg: 'Icon', path: 'Icon',
  input: 'Field', textarea: 'Field', select: 'Field', ul: 'List', ol: 'List', li: 'List item', section: 'Section', article: 'Section',
  aside: 'Side panel', header: 'Header', footer: 'Footer', nav: 'Menu', main: 'Page', form: 'Form', table: 'Table', tr: 'Table row', td: 'Table cell', th: 'Table heading',
};
export const HOLDS_WORDS = /^(button|a|p|span|strong|em|small|label|h[1-6]|li|td|th|input|textarea|select|code|time|b|i|dt|dd|figcaption|blockquote)$/;

/** What a person would call this element. */
export function elementName({ tagName, fullClasses = '' }) {
  if (/^h[1-6]$/.test(tagName)) return 'Heading';
  if (TAGS[tagName]) return TAGS[tagName];
  const classes = fullClasses.split(/\s+/);
  if (HOLDS_WORDS.test(tagName)) return 'Text';
  if (classes.some((c) => /^(inline-)?grid$/.test(c))) return 'Grid';
  if (classes.some((c) => /^(inline-)?flex$/.test(c))) return classes.includes('flex-col') ? 'Column' : 'Row';
  return 'Box';
}

/** The start of what it says, for an element that is its words. */
export function elementWords({ tagName, fullText = '' }) {
  const text = fullText.replace(/\s+/g, ' ').trim();
  return HOLDS_WORDS.test(tagName) ? (text.length > 24 ? `${text.slice(0, 23).trimEnd()}…` : text) : '';
}

/**
 * An element in a few words: `Button “Save”`, or for one that holds others
 * `Row with “Total due”`, so two rows can be told apart.
 * @param {{ tagName?: string, classes?: string, text?: string }} element as a comment stores it
 */
export function elementLabel({ tagName, classes = '', text = '' }) {
  const first = text.trim().split('\n')[0];
  const said = elementWords({ tagName: 'p', fullText: first });
  if (!tagName) return said ? `“${said}”` : 'Element';
  const name = elementName({ tagName, fullClasses: classes });
  return !said ? name : `${name}${HOLDS_WORDS.test(tagName) ? '' : ' with'} “${said}”`;
}
