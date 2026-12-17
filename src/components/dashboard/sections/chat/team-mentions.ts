import type { MentionEntry } from './chat-composer';

// Pasted text and restored drafts have no picker state. Only infer addresses
// at the beginning of a team message, using joined workers' Matrix IDs.
export function teamMentions(
  text: string,
  picked: MentionEntry[] | undefined,
  members: readonly { userId: string }[],
  workers: readonly string[] = [],
): MentionEntry[] {
  const result = (picked ?? []).filter(m => text.includes(m.placeholder));
  const joined = new Set(members.map(m => m.userId));
  const ids = [...new Set(workers)].filter(id => joined.has(id));
  for (const token of text.trimStart().split(/[\s，、。！？：,!?]+/u)) {
    if (!token.startsWith('@')) break;
    if (result.some(m => m.placeholder === token)) continue;
    const matches = ids.filter(id => id === token || id.split(':')[0] === token);
    if (matches.length !== 1) break;
    const [userId] = matches;
    if (!result.some(m => m.userId === userId)) {
      result.push({ userId, placeholder: token, displayName: token.slice(1), inferred: true });
    }
  }
  return result;
}
