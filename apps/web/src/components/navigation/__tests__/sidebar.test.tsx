import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/formulas' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock('../tenant-switcher', () => ({ TenantSwitcher: () => null }));

import { Sidebar } from '../sidebar';

describe('platform sidebar', () => {
  it('links Formula Library from the scrollable management navigation', () => {
    const html = renderToStaticMarkup(<Sidebar />);
    expect(html).toContain('href="/formulas"');
    expect(html).toContain('Formula Library');
    expect(html).toContain('overflow-y-auto');
  });
});
