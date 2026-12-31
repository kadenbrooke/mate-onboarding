import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/demo' }));

const header = async (names: object) => {
  vi.doMock('@/lib/demo-flow/names', async original => ({ ...(await original<object>()), ...names }));
  const { FlowHeader } = await import('./FlowChrome');
  render(<FlowHeader step="call" />);
  return screen.getByRole('banner');
};
// Each test loads the icon library again, which is slow on a busy machine.
vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => vi.resetModules());
afterEach(() => { cleanup(); vi.doUnmock('@/lib/demo-flow/names'); });

it('lets the logo speak for a product that has the company\'s name', async () => {
  const el = await header({ FLOW_COMPANY_NAME: 'Northwind', FLOW_PRODUCT_NAME: 'Northwind' });
  expect(screen.getByAltText('Northwind')).toBeInTheDocument();
  expect(el).not.toHaveTextContent('Northwind');
});

it('prints and announces a new product name beside the company\'s logo', async () => {
  const el = await header({ FLOW_COMPANY_NAME: 'Northwind', FLOW_PRODUCT_NAME: 'Auto Mate' });
  expect(screen.getByAltText('Northwind')).toBeInTheDocument(); // the logo is still the company's
  expect(screen.getByText('Auto Mate').closest('[aria-hidden]')).toBeNull();
  expect(el).toHaveTextContent('Auto Mate');
});
