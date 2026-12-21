import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import type { Role } from '@medguard/shared';
import { useAuth, homeFor } from './AuthProvider';
import { BrandMark } from '@/app/shell/BrandMark';

function FullScreenLoader() {
  return (
    <div className="grid min-h-dvh place-items-center bg-ivory" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <BrandMark className="size-11 animate-pulse" />
        <span className="sr-only">MedGuard</span>
      </div>
    </div>
  );
}

export function RequireAuth() {
  const { status } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <Outlet />;
}

/** Renders children only for the listed roles; others are sent to their own home. */
export function RequireRole({ roles, children }: { roles: Role[]; children?: ReactNode }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) return <Navigate to={homeFor(user?.role)} replace />;
  return children ? <>{children}</> : <Outlet />;
}

export function GuestOnly() {
  const { status, user } = useAuth();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'authenticated') return <Navigate to={homeFor(user?.role)} replace />;
  return <Outlet />;
}
