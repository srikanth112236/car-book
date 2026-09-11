import { Fragment } from 'react';
import { Link, useMatches } from 'react-router-dom';

export function Breadcrumbs() {
  const matches = useMatches();
  const crumbs = matches
    .filter((m) => (m.handle as { crumb?: string } | undefined)?.crumb)
    .map((m) => ({
      label: (m.handle as { crumb: string }).crumb,
      path: m.pathname,
    }));

  if (crumbs.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="px-4 pt-4 md:px-6">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm">
        {crumbs.map((c, i) => (
          <Fragment key={c.path}>
            {i > 0 && (
              <li aria-hidden="true" className="text-ink-mute">
                /
              </li>
            )}
            <li>
              {i === crumbs.length - 1 ? (
                <span aria-current="page" className="font-medium text-ink">
                  {c.label}
                </span>
              ) : (
                <Link to={c.path} className="text-ink-mute hover:text-brand-700 hover:underline">
                  {c.label}
                </Link>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}
