/**
 * Whose turn it is on a comment. Either side can start one and answer:
 *
 *   comment.by: 'agent' (absent: the user)
 *   comment.replies: [{ id, text, by, createdAt }]
 *
 * The user's words are what the agent acts on. A comment of the agent's own
 * (why it did something, a question) asks nothing of it until the user answers.
 * No Node or DOM imports: the canvas and the CLI share this.
 */

import { refsProblem } from './refs.js';

export const isAgent = (said) => said?.by === 'agent';
const lastOf = (comment) => comment.replies?.[comment.replies.length - 1] || comment;

/** When the user last said something here, or 0 if never. */
export function userSpokeAt(comment) {
  let at = isAgent(comment) ? 0 : comment.createdAt || 0;
  for (const reply of comment.replies || []) if (!isAgent(reply)) at = Math.max(at, reply.createdAt || 0);
  return at;
}

/** Whether this is feedback for the agent at all: the user said something in it. */
export const isFeedback = (comment) => !isAgent(comment) || (comment.replies || []).some((r) => !isAgent(r));

/** Whether an open comment waits on the user: the agent spoke last. */
export const isForUser = (comment) => !comment.resolvedAt && isAgent(lastOf(comment));

/**
 * 'resolved'; 'agent' = the agent spoke last and it waits on the user;
 * 'new' = the user said something the agent hasn't been handed; 'sent' = it has.
 */
export function threadStatus(comment) {
  if (comment.resolvedAt) return 'resolved';
  if (isForUser(comment)) return 'agent';
  return comment.sentAt && comment.sentAt >= userSpokeAt(comment) ? 'sent' : 'new';
}

/** The comment with a reply added. The user answering a resolved one opens it again. */
export function withReply(comment, reply) {
  const replies = [...(comment.replies || []), reply];
  if (isAgent(reply)) return { ...comment, replies };
  const { resolvedAt: _at, resolution: _what, ...open } = comment;
  return { ...open, replies };
}

/** Why a card's comments can't be stored, or null. */
export function commentsProblem(comments) {
  if (comments === undefined || comments === null) return null;
  if (!Array.isArray(comments)) return 'comments must be a list';
  for (const c of comments) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || typeof c.text !== 'string') return 'every comment needs an id and text';
    if (c.by !== undefined && c.by !== 'agent' && c.by !== 'user') return 'a comment\'s "by" must be "agent" or "user"';
    if (c.replies !== undefined && c.replies !== null && !(Array.isArray(c.replies) && c.replies.every((r) => r && typeof r.id === 'string' && typeof r.text === 'string'))) return 'every reply needs an id and text';
    for (const said of [c, ...(c.replies || [])]) {
      const problem = refsProblem(said.refs);
      if (problem) return problem;
    }
  }
  return null;
}
