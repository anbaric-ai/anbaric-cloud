import './PageLayout.css'
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'

export interface PageLayoutProps extends HTMLAttributes<HTMLDivElement> {
  /** The app's AppNav, which floats as a rail on the left; omit for a page with no nav. */
  nav?: ReactNode
  /** Whether the nav is collapsed to icons, so the content moves over to match. */
  collapsed?: boolean
  /** The widest the content column grows. Defaults to 64rem. */
  width?: string
  children?: ReactNode
}

/**
 * PageLayout — an app's page: the AppNav rail on the left and the content
 * column beside it, clearing the rail at every width. Without a nav the
 * content simply has the page to itself.
 */
export function PageLayout({ nav, collapsed = false, width = '64rem', className, style, children, ...rest }: PageLayoutProps) {
  return (
    <div
      className={['ds-app-layout', nav ? 'ds-app-layout--with-nav' : '', className].filter(Boolean).join(' ')}
      style={{ ['--nav-w']: collapsed ? '4.25rem' : '14rem', ...style } as CSSProperties}
      {...rest}
    >
      {nav}
      <main className="ds-app-layout__main" style={{ maxWidth: width }}>
        {children}
      </main>
    </div>
  )
}
