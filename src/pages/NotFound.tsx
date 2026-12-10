import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Home, LayoutDashboard, LogIn, FileQuestion } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useSettings } from '../hooks/useSettings';
import { Logo } from '../components/Logo';

export default function NotFound() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, effectiveRole } = useAuth();
  const { settings } = useSettings();

  const attemptedPath = `${location.pathname}${location.search || ''}`;
  const portalTarget =
    effectiveRole === 'Admin' || effectiveRole === 'Super User' ? '/admin' : '/dashboard';

  return (
    <div className="min-h-dvh bg-white flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg bg-white border border-primary/20 rounded-xl shadow-md overflow-hidden">
        <div className="bg-[#C0171A] px-6 py-5 flex items-center justify-between gap-4">
          {settings.logoWhite || settings.logoUrl ? (
            <Logo variant="white" className="h-9 w-auto object-contain" />
          ) : (
            <span className="text-lg font-black tracking-tight text-white">Jamukaya</span>
          )}
          <span className="px-2.5 py-1 rounded-md bg-white/15 border border-white/20 text-xs font-bold text-white tabular-nums">
            HTTP 404
          </span>
        </div>

        <div className="p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-lg bg-[#C0171A]/10 text-[#C0171A] shrink-0">
              <FileQuestion size={28} />
            </div>
            <div className="min-w-0 space-y-1.5">
              <p className="text-4xl font-black text-neutral-900 tracking-tight tabular-nums leading-none">
                404
              </p>
              <h1 className="text-lg sm:text-xl font-bold text-neutral-900">
                Page Not Found
              </h1>
              <p className="text-sm text-neutral-600 leading-relaxed">
                The page you requested does not exist or may have been moved.
              </p>
            </div>
          </div>

          <div className="px-3.5 py-2.5 rounded-lg bg-primary/[0.04] border border-primary/15 text-xs text-on-surface-variant flex items-center justify-between gap-2">
            <span className="font-semibold text-primary shrink-0">Requested path</span>
            <code className="font-mono font-semibold text-on-surface truncate">{attemptedPath}</code>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-primary/20 bg-white hover:bg-primary/5 text-xs font-bold text-on-surface transition-colors cursor-pointer"
            >
              <ArrowLeft size={15} />
              Go Back
            </button>

            {user ? (
              <Link
                to={portalTarget}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#C0171A] hover:bg-[#98000B] text-xs font-bold text-white transition-colors"
              >
                <LayoutDashboard size={15} />
                Open Workspace
              </Link>
            ) : (
              <Link
                to="/"
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#C0171A] hover:bg-[#98000B] text-xs font-bold text-white transition-colors"
              >
                <Home size={15} />
                Return Home
              </Link>
            )}
          </div>

          <div className="pt-4 border-t border-primary/15 flex flex-wrap items-center justify-between gap-3 text-xs font-semibold text-on-surface-variant">
            <Link to="/" className="hover:text-[#C0171A] transition-colors">
              Public Homepage
            </Link>
            {user ? (
              <div className="flex items-center gap-4">
                <Link to="/daily-register" className="hover:text-[#C0171A] transition-colors">
                  Daily Register
                </Link>
                <Link to="/cooling-monitor" className="hover:text-[#C0171A] transition-colors">
                  Cooling Monitor
                </Link>
              </div>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 text-[#C0171A] hover:underline font-bold"
              >
                <LogIn size={13} />
                Staff Sign In
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
