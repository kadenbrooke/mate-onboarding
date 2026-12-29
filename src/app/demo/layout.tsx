import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { FLOW_PRODUCT_NAME } from '@/lib/demo-flow/names';

export const metadata: Metadata = { title: FLOW_PRODUCT_NAME, robots: { index: false, follow: false } };

export default function DemoLayout({ children }: { children: ReactNode }) {
  return children;
}
