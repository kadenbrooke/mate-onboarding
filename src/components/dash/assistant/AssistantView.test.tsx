import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssistantView } from './AssistantView';
import { DEMO_SESSION_ID } from '@/lib/portal/demo';

describe('the suggested questions', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ chats: [] })));
    Element.prototype.scrollTo = vi.fn() as never; // jsdom has none
  });
  afterEach(() => { vi.unstubAllGlobals(); delete (Element.prototype as { scrollTo?: unknown }).scrollTo; });
  const suggested = async (sessionId: string) => {
    render(<AssistantView sessionId={sessionId} />);
    await screen.findByText('How are my leads doing?');
    return screen.getAllByRole('button').map(b => b.textContent).filter(t => t?.endsWith('?'));
  };

  it('on the public demo are all ones its data answers: the total won, not a month', async () => {
    expect(await suggested(DEMO_SESSION_ID)).toEqual([
      'How are my leads doing?', 'Who should I call first?', 'How much revenue have I won so far?', "What's my response time?",
    ]);
  });

  it.each([['a client', 's1'], ['any other demo session', 'eeeeeeee-0000-4000-8000-000000000005']])('are the same as before for %s', async (_who, id) => {
    expect(await suggested(id)).toEqual([
      'How are my leads doing?', 'Who should I call first?', 'How much revenue did I win this month?', "What's my response time?",
    ]);
  });
});
