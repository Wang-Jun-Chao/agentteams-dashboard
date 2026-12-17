import { describe, expect, it } from 'vitest';
import { buildOutboundRequest } from './hooks/useOutboundMessages';
import { teamMentions } from './team-mentions';

const leader = '@debate-cup-leader:test';
const pro = '@debate-cup-pro:test';
const members = [leader, pro, '@admin:test'].map(userId => ({ userId }));
const workers = [leader, pro, '@former:test'];

describe('teamMentions', () => {
  it('routes a pasted topic without turning plain text into HTML', () => {
    const content = '@debate-cup-leader 辩题是：对全球的经济大家怎么看 <b>';
    const mentions = teamMentions(content, undefined, members, workers);
    const request = buildOutboundRequest('!team:test', { content, mentions });
    expect(request.extra).toEqual({ 'm.mentions': { user_ids: [leader] } });
    expect(request.body).toBe(content);
    expect(request.formattedBody).toBeUndefined();
  });

  it('handles multiple recipients, picker selections and duplicates', () => {
    const selected = { userId: pro, placeholder: '@正方', displayName: '正方' };
    const mentions = teamMentions('@正方、@debate-cup-leader @debate-cup-leader：开始', [selected], members, workers);
    expect(mentions.map(m => m.userId)).toEqual([pro, leader]);
    expect(mentions[0]).toBe(selected);
  });

  it.each(['hi @debate-cup-leader', 'me@debate-cup-pro', '> @debate-cup-pro', '@debate-cup-pro-2', '@debate-cup-pro:other', '@admin', '@former'])('ignores %s', text => {
    expect(teamMentions(text, [], members, workers)).toEqual([]);
  });

  it('requires a full ID when a local part is ambiguous', () => {
    const ids = [leader, '@debate-cup-leader:other'];
    const room = ids.map(userId => ({ userId }));
    expect(teamMentions('@debate-cup-leader hi', [], room, ids)).toEqual([]);
    expect(teamMentions(leader, [], room, ids).map(m => m.userId)).toEqual([leader]);
  });
});
