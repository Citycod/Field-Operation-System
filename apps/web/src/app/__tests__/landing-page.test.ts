import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_SRC_ROOT = join(process.cwd(), 'src');

function readWebFile(relativePath: string): string {
  return readFileSync(join(WEB_SRC_ROOT, relativePath), 'utf8');
}

describe('Navy Landing Page Integration', () => {
  it('renders NavyLandingPage at the root route instead of redirecting to login', () => {
    const pageSource = readWebFile('app/page.tsx');

    expect(pageSource).toContain("import { NavyLandingPage } from '@/components/landing/navy-landing-page'");
    expect(pageSource).toContain('<NavyLandingPage />');
    expect(pageSource).not.toContain("redirect('/login')");
  });

  it('keeps the landing CSS scoped under .lp-navy and namespaced keyframes', () => {
    const cssSource = readWebFile('components/landing/navy-landing.css');

    expect(cssSource).toContain('.lp-navy {');
    expect(cssSource).toContain('--navy: #020a3c');
    expect(cssSource).toContain('--blue: #1d5bf0');
    expect(cssSource).toContain('@keyframes lp-navy-kb');
    expect(cssSource).toContain('@keyframes lp-navy-ri');
    expect(cssSource).toContain('@keyframes lp-navy-sp');
    expect(cssSource).not.toMatch(/^body\s*\{/m);
    expect(cssSource).not.toMatch(/^html\s*\{/m);
  });

  it('wires real Next.js routes, auth-aware CTA paths, Three.js canvases, and mobile menu close control', () => {
    const componentSource = readWebFile('components/landing/navy-landing-page.tsx');

    expect(componentSource).toContain('lp-navy');
    expect(componentSource).toContain("'/business/signup'");
    expect(componentSource).toContain("'/login'");
    expect(componentSource).toContain("'/dashboard'");
    expect(componentSource).toContain('useAuth()');
    expect(componentSource).toContain('id="c1"');
    expect(componentSource).toContain('id="c2"');
    expect(componentSource).toContain('id="c3"');
    expect(componentSource).toContain('className="mn-x"');
  });

  it('allows both unauthenticated and authenticated visitors to view the root landing page in middleware', () => {
    const middlewareSource = readWebFile('lib/supabase/middleware.ts');

    expect(middlewareSource).toContain('if (user && isPublicPage(pathname))');
    expect(middlewareSource).not.toContain("pathname === '/' || isPublicPage(pathname)");
  });
});
