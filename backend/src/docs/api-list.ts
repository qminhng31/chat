import type { Express, Router } from 'express';

export type ApiMount = readonly [prefix: string, router: Router];
const nestedMounts=new WeakMap<Router,ApiMount[]>();
export function mountNestedApi(parent:Router,prefix:string,child:Router){parent.use(prefix,child);nestedMounts.set(parent,[...(nestedMounts.get(parent)||[]),[prefix,child]]);}
interface RouteLayer {
  route?: { path: string | string[]; methods: Record<string, boolean> };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!);

export function mountApiList(app: Express, mounts: readonly ApiMount[]) {
  app.get('/api-docs', (_req, res) => {
    const endpoints = new Map<string, { method: string; path: string }>();
    const collect = (stack: readonly unknown[], prefix = '') => {
      for (const layer of stack) {
        const { route } = layer as RouteLayer;
        if (!route) continue;
        for (const routePath of [route.path].flat()) {
          const path = prefix + (prefix && routePath === '/' ? '' : routePath);
          if (path === '/api-docs') continue;
          for (const [method, enabled] of Object.entries(route.methods)) {
            if (!enabled) continue;
            const name = method === '_all' ? 'ALL' : method.toUpperCase();
            endpoints.set(`${name} ${path}`, { method: name, path });
          }
        }
      }
    };
    // Read the current route stacks on every page request, including routes added after startup.
    collect(app.router.stack);
    const collectRouter=(router:Router,prefix:string)=>{collect(router.stack,prefix);for(const [childPrefix,child]of nestedMounts.get(router)||[])collectRouter(child,prefix+childPrefix);};
    for (const [prefix, router] of mounts) collectRouter(router, prefix);
    const rows = [...endpoints.values()]
      .sort((left, right) => left.path.localeCompare(right.path) || left.method.localeCompare(right.method))
      .map(({ method, path }) => `<tr><td>${escapeHtml(method)}</td><td>${escapeHtml(path)}</td></tr>`).join('\n');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    res.type('html').send(`<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Danh sách API</title>
  <style>
    body { margin: 24px; color: #202124; background: #fff; font: 14px system-ui, sans-serif; }
    h1 { margin: 0 0 20px; font-size: 22px; font-weight: 600; }
    table { width: 100%; max-width: 960px; border-collapse: collapse; text-align: left; }
    th, td { padding: 9px 12px; border-bottom: 1px solid #e5e7eb; }
    th { font-weight: 600; }
    td { font: 13px ui-monospace, monospace; overflow-wrap: anywhere; }
    td:first-child { width: 80px; font-weight: 600; white-space: nowrap; }
    @media (max-width: 480px) { body { margin: 16px; } th, td { padding: 8px 6px; } }
  </style>
</head>
<body>
  <h1>Danh sách API</h1>
  <table><thead><tr><th>Method</th><th>API</th></tr></thead><tbody>${rows}</tbody></table>
</body>
</html>`);
  });
}
