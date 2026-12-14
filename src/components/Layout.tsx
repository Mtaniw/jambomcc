import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { normalizePageAccessValue, resolvePageAccess, useAuth } from '../hooks/useAuth';
import { auth, db } from '../firebase';
import { signOut } from 'firebase/auth';
import { 
  Home as HomeIcon,
  LayoutDashboard, 
  ClipboardList, 
  Receipt, 
  Wallet, 
  Settings, 
  LogOut, 
  MoreHorizontal, 
  X,
  User as UserIcon,
  ShieldCheck,
  Truck,
  Milk,
  Users,
  AlertTriangle,
  FileText,
  Calendar,
  ThermometerSnowflake,
  WifiOff,
  CloudUpload,
  TrendingUp
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { Logo } from './Logo';
import { cn } from '../lib/utils';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { getResolvedFooterText, useSettings } from '../hooks/useSettings';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { MotionBadge } from './MicroMotions';

const LOGO_URL = "https://lh3.googleusercontent.com/aida/ADBb0uiCdrgZRYj1Imqfwxw4sPIxAsPSjWWx9Pr0aWPDVa5-_Rm1bTwdZ2TLFhW-9ZAB_si9aC0BQ7OWnieEDClcJUNnVYZzCYGEOjCz46Rk3kz9jlvRTOYiGQbxtD6JkkLePDVYyPSa7uVt_Pn-CX089J9DKeBzfM7WtFQYcyTlaKUlN2Wwq8U5CzbopOmTC6RxHGJ2jHxaMWLhsCZWoJszc9TiUnsh8yKObLs_z8gAyDRt_1eCr6CAfRAoctphD9HyqNGn5mbYYfZvzw";

export default function Layout({
  children,
  hasTopLogoHeader = false,
}: {
  children: React.ReactNode;
  hasTopLogoHeader?: boolean;
}) {
  const { profile, effectiveRole, permissions } = useAuth();
  const { settings: globalSettings } = useSettings();
  const { isOnline, pendingCount, hasPendingWrites } = useOfflineSync();
  const location = useLocation();
  const navigate = useNavigate();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarHovered, setIsSidebarHovered] = useState(false);
  const [showOnlineUsers, setShowOnlineUsers] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<any[]>([]);
  const dropdownRef = React.useRef<HTMLDivElement>(null);
  const isSidebarExpanded = isMobileMenuOpen || isSidebarHovered;
  const showSidebarLogoSection = isSidebarExpanded || !hasTopLogoHeader;

  const LOGO_BASE = globalSettings?.logoUrl || LOGO_URL;
  const LOGO_RED = globalSettings?.logoRed || LOGO_BASE;
  const LOGO_WHITE = globalSettings?.logoWhite || LOGO_BASE;

  useEffect(() => {
    if (!profile) return;
    
    const q = query(collection(db, 'presence'), where('status', '==', 'online'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const users = snapshot.docs.map(doc => doc.data());
      setOnlineUsers(users);
    }, (error) => {
      console.error('Presence snapshot error:', error);
    });
    return () => unsubscribe();
  }, [profile]);

  // Derive filtered online users (only those seen in last 10 minutes)
  const [filteredOnlineUsers, setFilteredOnlineUsers] = useState<any[]>([]);

  useEffect(() => {
    const filterUsers = () => {
      const now = Date.now();
      const tenMinutes = 10 * 60 * 1000;
      
      const filtered = onlineUsers.filter(user => {
        if (!user.lastSeen) return false;
        const lastSeenDate = user.lastSeen?.toDate ? user.lastSeen.toDate() : new Date(user.lastSeen);
        return (now - lastSeenDate.getTime()) < tenMinutes;
      });
      
      setFilteredOnlineUsers(filtered);
    };

    filterUsers();
    const interval = setInterval(filterUsers, 60000); // Re-filter every minute
    return () => clearInterval(interval);
  }, [onlineUsers]);

  const handleLogout = async () => {
    await signOut(auth);
    navigate('/login');
  };

  const navItems = [
    { name: 'Home', mobileLabel: 'Home', isDaily: false, path: '/', icon: HomeIcon, roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Viewer', 'Milk Receiving Unit (MRU)', 'Field Extension Officer'] },
    { name: 'Dashboard', mobileLabel: 'Dashboard', isDaily: true, path: '/dashboard', icon: LayoutDashboard, roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer'] },
    { name: 'Daily Register', mobileLabel: 'Register', isDaily: true, path: '/daily-register', icon: ClipboardList, roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer'] },
    { name: 'Expenses', mobileLabel: 'Expenses', isDaily: true, path: '/expenses', icon: Receipt, roles: ['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director'] },
    { name: 'Funds Received', mobileLabel: 'Funds', isDaily: true, path: '/funds', icon: Wallet, roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director'] },
    { name: 'Truck & QA', mobileLabel: 'Truck QA', isDaily: true, path: '/truck-qa', icon: Truck, roles: ['Super User', 'Admin', 'Quality Controller', 'Supervisor', 'Cashier', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Manager', 'Director'] },
    { name: 'Cooling Monitor', mobileLabel: 'Cooling', isDaily: true, path: '/cooling-monitor', icon: ThermometerSnowflake, roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Viewer'] },
    { name: 'Milk Cans', mobileLabel: 'Cans', isDaily: true, path: '/milk-cans', icon: Milk, roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer'] },
    { name: 'Rejects', mobileLabel: 'Rejects', isDaily: true, path: '/rejects', icon: AlertTriangle, roles: ['Super User', 'Admin', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer'] },
    { name: 'Reports', mobileLabel: 'Reports', isDaily: false, path: '/reports', icon: FileText, roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Viewer', 'Milk Receiving Unit (MRU)', 'Field Extension Officer'] },
    { name: 'Goods Received', mobileLabel: 'MRU', isDaily: true, path: '/factory-intake', icon: Truck, roles: ['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Supervisor', 'Manager', 'Director'] },
    { name: 'Admin Panel', mobileLabel: 'Admin', isDaily: false, path: '/admin', icon: Settings, roles: ['Super User', 'Admin'] },
  ];

  const filteredNavItems = navItems.filter(item => {
    if (!profile) return false;
    
    // Admin and Super User always see everything (Fail-safe for primary admin)
    const isPrimaryAdmin = profile.email?.toLowerCase() === 'mtaniwambura@gmail.com';
    if (effectiveRole === 'Admin' || effectiveRole === 'Super User' || isPrimaryAdmin) return true;

    const pageKey = item.name === 'Admin Panel' ? 'Admin' : item.name === 'Goods Received' ? 'Factory Intake' : item.name === 'Funds Received' ? 'Funds' : item.name;

    // Check granular custom permissions first
    const resolved = resolvePageAccess(profile, effectiveRole, permissions, pageKey);
    if (resolved.hasCustomOverride) return resolved.canViewPage;

    // Check granular role-based permissions if they exist
    if (permissions && effectiveRole && permissions[effectiveRole]?.pages?.[pageKey] !== undefined) {
      return normalizePageAccessValue(permissions[effectiveRole].pages[pageKey]) !== 'none';
    }

    return item.roles.includes(effectiveRole as string);
  });

  const normalizedPath = location.pathname === '/' ? '/' : location.pathname.replace(/\/+$/, '');
  const currentPage = navItems.find(item => item.path === normalizedPath) || (normalizedPath.startsWith('/reports/') ? navItems.find(item => item.path === '/reports') : undefined);

  const pageHeaderMeta = (() => {
    switch (normalizedPath) {
      case '/dashboard':
        return {
          title: 'Dashboard Overview',
          subtitle: globalSettings?.systemName || 'Real-time performance metrics for Jambo MCC',
          icon: LayoutDashboard,
        };
      case '/daily-register':
        return {
          title: 'Daily Register',
          subtitle: 'Daftari la Kila Siku - Milk intake records',
          icon: ClipboardList,
        };
      case '/expenses':
        return {
          title: 'Station Expenses',
          subtitle: 'Matumizi ya Kituo - Track operational costs',
          icon: Receipt,
        };
      case '/funds':
        return {
          title: 'Financial Reconciliation',
          subtitle: 'Full system financial tracking and funds management',
          icon: Wallet,
        };
      case '/truck-qa':
        return {
          title: 'Truck & QA',
          subtitle: 'Tanker dispatch and quality assurance log',
          icon: Truck,
        };
      case '/cooling-monitor':
        return {
          title: 'Cooling Process Monitor',
          subtitle: '1-hour interval bulk tank chilling log (Tank 1 & Tank 2), cooling duration, and breakdown status',
          icon: ThermometerSnowflake,
        };
      case '/milk-cans':
        return {
          title: 'Milk Cans Issued',
          subtitle: 'Track milk containers provided to sellers',
          icon: Milk,
        };
      case '/rejects':
        return {
          title: 'Milk Rejects',
          subtitle: 'Record and track rejected milk quality issues',
          icon: AlertTriangle,
        };
      case '/reports':
        return {
          title: 'Reports Center',
          subtitle: 'Central hub for all system reports and analytics',
          icon: FileText,
        };
      case '/reports/weekly':
        return {
          title: 'Weekly Milk Collection Report',
          subtitle: 'Collection Ledger · Weekly intake & settlement summary',
          icon: Calendar,
        };
      case '/reports/monthly':
        return {
          title: 'Monthly Milk Collection Report',
          subtitle: 'Monthly Summary · Week-over-week collection performance',
          icon: Calendar,
        };
      case '/reports/cooling':
        return {
          title: 'Cooling Process Monitor Report',
          subtitle: 'Cold Chain Audit · Tank temperature & ampere logs',
          icon: ThermometerSnowflake,
        };
      case '/reports/supplier-performance':
        return {
          title: 'Supplier Performance',
          subtitle: 'Supplier Ledger · Monthly volume & payout breakdown',
          icon: TrendingUp,
        };
      case '/reports/tanker-weekly':
        return {
          title: 'Tanker Loading & Delivery Report',
          subtitle: 'Dispatch & QA · MCC vs. factory intake reconciliation',
          icon: Truck,
        };
      case '/reports/rejects':
        return {
          title: 'Reject Report',
          subtitle: 'Quality Control · Milk rejection audit & reason breakdown',
          icon: AlertTriangle,
        };
      case '/reports/milk-cans-issued':
        return {
          title: 'Milk Cans Issued Report',
          subtitle: 'Asset Tracking · Container issuance & returns balance',
          icon: Milk,
        };
      case '/factory-intake':
        return {
          title: 'Goods Received',
          subtitle: 'Record liters received from MCC tankers (Milk Receiving Unit)',
          icon: Truck,
        };
      case '/admin':
        return {
          title: 'Admin Control Panel',
          subtitle: 'Manage users, collection centers, and supplier directory',
          icon: Settings,
        };
      case '/sellers':
        return {
          title: 'Seller Directory',
          subtitle: 'Manage registered milk suppliers',
          icon: Users,
        };
      default:
        return {
          title: currentPage?.name || 'Home',
          subtitle: globalSettings?.companyName || 'Jambo Food Products Ltd',
          icon: currentPage?.icon || HomeIcon,
        };
    }
  })();
  const PageHeaderIcon = pageHeaderMeta.icon;

  const isNavItemActive = (path: string) =>
    normalizedPath === path || (path === '/reports' && normalizedPath.startsWith('/reports/'));

  const mobilePrimaryPaths = ['/daily-register', '/dashboard', '/truck-qa', '/cooling-monitor'];
  const visibleMobileTabs = mobilePrimaryPaths
    .map(path => filteredNavItems.find(item => item.path === path))
    .filter((item): item is (typeof navItems)[number] => Boolean(item));
  const secondaryMobileTabs = filteredNavItems.filter(
    item => !visibleMobileTabs.some(tab => tab.path === item.path)
  );
  const isSecondaryRouteActive = secondaryMobileTabs.some(item => isNavItemActive(item.path));

  // Inactivity logout logic (10 minutes)
  useEffect(() => {
    if (!profile) return;

    let timeoutId: NodeJS.Timeout;

    const resetTimer = () => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        handleLogout();
      }, 10 * 60 * 1000); // 10 minutes
    };

    // Events to listen for
    const events = ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'];
    
    events.forEach(event => {
      document.addEventListener(event, resetTimer);
    });

    resetTimer(); // Initial call

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      events.forEach(event => {
        document.removeEventListener(event, resetTimer);
      });
    };
  }, [profile]);

  // Click outside dropdown logic
  useEffect(() => {
    if (!showOnlineUsers) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowOnlineUsers(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showOnlineUsers]);

  useEffect(() => {
    // BrandingManager handles base title and favicon
    // We only update the title with page prefix here
    const baseTitle = globalSettings?.systemName || 'Jambo MCC Management System';
    document.title = `${pageHeaderMeta.title} | ${baseTitle}`;
  }, [pageHeaderMeta.title, globalSettings]);

  const userDisplayName = profile?.fullName || profile?.username || 'User';
  const userInitial = userDisplayName.charAt(0).toUpperCase();

  return (
    <div className="min-h-dvh bg-white flex flex-col md:flex-row font-sans overflow-x-clip">
      {/* Mobile More Drawer Backdrop */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] md:hidden print:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar - Desktop Auto-Hide Icon Rail (expands on hover) & Mobile Drawer */}
      <aside
        onMouseEnter={() => setIsSidebarHovered(true)}
        onMouseLeave={() => setIsSidebarHovered(false)}
        onFocusCapture={() => setIsSidebarHovered(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsSidebarHovered(false);
          }
        }}
        className={cn(
          "fixed inset-y-0 left-0 z-[55] max-w-[85vw] bg-gradient-to-b from-[#C0171A] via-[#B21215] to-[#98000b] text-white border-r border-primary-container transition-sidebar-rail overflow-hidden print:hidden shrink-0",
          "shadow-[inset_-1px_0_0_rgba(255,255,255,0.16),inset_1px_0_0_rgba(255,255,255,0.2)]",
          isMobileMenuOpen ? "translate-x-0 w-72 shadow-2xl" : "-translate-x-full md:translate-x-0",
          isSidebarExpanded
            ? "md:w-64 lg:w-[272px] md:shadow-[12px_0_32px_-8px_rgba(120,0,8,0.42)]"
            : "md:w-[76px] md:shadow-[4px_0_18px_-6px_rgba(120,0,8,0.24)]"
        )}
      >
        <div className="flex flex-col h-full overflow-hidden">
          {/* Sidebar Company Logo Section (shown when expanded or when page has no top logo header) */}
          {showSidebarLogoSection && (
            <div
              className={cn(
                "border-b border-white/15 flex-shrink-0 transition-[padding] duration-200",
                isSidebarExpanded ? "p-5 pb-4" : "p-5 pb-4 md:px-3 md:py-4"
              )}
            >
              {isSidebarExpanded ? (
                <div className="animate-in fade-in duration-150">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <Logo variant="white" className="h-9 w-auto" />
                    <button
                      onClick={() => setIsMobileMenuOpen(false)}
                      className="md:hidden p-2 text-white/85 hover:bg-white/15 hover:text-white rounded-lg transition-colors"
                      aria-label="Close navigation menu"
                    >
                      <X size={20} />
                    </button>
                  </div>
                  <p className="text-xs font-bold text-white leading-snug whitespace-nowrap truncate">
                    {globalSettings?.systemName || 'MCC Management System'}
                  </p>
                  <p className="text-[11px] font-medium text-white/80 mt-0.5 whitespace-nowrap truncate">
                    {globalSettings?.companyName || 'Jambo Food Products Ltd'}
                  </p>
                </div>
              ) : (
                <div className="flex items-center justify-center py-1">
                  <div
                    title={globalSettings?.systemName || 'MCC Management System'}
                    className="w-10 h-10 rounded-xl bg-white text-primary flex items-center justify-center shadow-[0_6px_14px_-3px_rgba(68,0,4,0.42),inset_0_1px_0_#FFFFFF,inset_0_-2px_0_rgba(192,23,26,0.14)]"
                  >
                    {globalSettings?.favicon ? (
                      <img
                        src={globalSettings.favicon}
                        alt={globalSettings?.companyName || 'Jambo'}
                        className="w-6 h-6 object-contain"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <Milk size={20} strokeWidth={2.3} />
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Navigation */}
          <nav
            className={cn(
              "flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden custom-scrollbar min-h-0 transition-[padding] duration-200",
              isSidebarExpanded ? "p-4" : "p-4 md:px-3 md:py-4"
            )}
          >
            {filteredNavItems.map((item) => {
              const isActive = isNavItemActive(item.path);
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  title={!isSidebarExpanded ? item.name : undefined}
                  aria-label={item.name}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center rounded-xl transition-all duration-200",
                    isSidebarExpanded
                      ? "gap-3 px-3.5 py-2.5"
                      : "gap-3 px-3.5 py-2.5 md:gap-0 md:px-4 md:py-2.5",
                    isActive
                      ? "bg-white text-primary font-bold shadow-[0_6px_14px_-3px_rgba(68,0,4,0.42),inset_0_1px_0_#FFFFFF,inset_0_-2px_0_rgba(192,23,26,0.14)]"
                      : "text-white/90 hover:bg-white/15 hover:text-white font-medium hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_10px_-4px_rgba(65,0,4,0.28)]"
                  )}
                >
                  <item.icon size={18} className="shrink-0" />
                  <span
                    className={cn(
                      "text-sm whitespace-nowrap truncate transition-all duration-200",
                      isSidebarExpanded
                        ? "opacity-100 max-w-[180px]"
                        : "md:opacity-0 md:max-w-0 md:overflow-hidden"
                    )}
                  >
                    {item.name}
                  </span>
                </Link>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Main Content Area (smoothly tracks sidebar width/margin without layout jumps) */}
      <div
        className={cn(
          "flex-1 flex flex-col min-w-0 bg-white pb-[calc(3.75rem+env(safe-area-inset-bottom))] md:pb-0 transition-sidebar-content print:ml-0 print:w-full",
          isSidebarExpanded ? "md:ml-64 lg:ml-[272px]" : "md:ml-[76px]"
        )}
      >
        {/* Clean White Neumorphic Top Bar */}
        <header className="glass-bar border-b border-neutral-200/80 px-3 sm:px-4 md:px-6 min-h-[56px] py-1.5 flex items-center justify-between gap-3 sticky top-0 z-30 print:hidden">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            {!isMobileMenuOpen && (
              <div className="md:hidden p-1 bg-white rounded-lg border border-neutral-200/80 neu-icon-tile shrink-0">
                <img
                  src={LOGO_RED}
                  alt="Logo"
                  className="h-5 w-auto object-contain"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}
            {hasTopLogoHeader && !isSidebarExpanded && (
              <div className="hidden md:flex items-center gap-3 shrink-0">
                <div className="p-1 bg-white rounded-lg border border-neutral-200/80 neu-icon-tile shrink-0">
                  <img
                    src={LOGO_RED}
                    alt="Logo"
                    className="h-6 w-auto object-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div className="h-6 w-px bg-neutral-200 shrink-0" />
              </div>
            )}
            <div className="flex items-center gap-2.5 min-w-0">
              {PageHeaderIcon && (
                <div className="hidden sm:flex p-1.5 rounded-lg bg-primary/10 border border-primary/15 text-primary shrink-0">
                  <PageHeaderIcon size={17} />
                </div>
              )}
              <div className="min-w-0">
                <h1 className="text-base sm:text-xl md:text-2xl font-black tracking-tight text-on-surface truncate leading-tight">
                  {pageHeaderMeta.title}
                </h1>
                {pageHeaderMeta.subtitle && (
                  <p className="hidden sm:block text-on-surface-variant font-medium text-[11px] truncate leading-tight mt-0.5">
                    {pageHeaderMeta.subtitle}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2.5 sm:gap-4 shrink-0">
            <div className="hidden sm:flex flex-col items-end">
              <span className="text-xs font-semibold text-on-surface leading-none tabular-nums">
                {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
              </span>
              <span className="text-[11px] font-medium text-on-surface-variant mt-0.5">Jambo Network</span>
            </div>

            <div className="h-6 w-px bg-primary/15 hidden sm:block"></div>

            {(!isOnline || hasPendingWrites) && (
              <div
                className={cn(
                  'hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border animate-micro-pop',
                  !isOnline
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-neutral-50 border-neutral-200 text-neutral-800'
                )}
              >
                {!isOnline ? <WifiOff size={12} /> : <CloudUpload size={12} className="text-primary" />}
                <span className="tabular-nums">
                  {!isOnline
                    ? `Offline${pendingCount > 0 ? ` · ${pendingCount} queued` : ''}`
                    : `Syncing ${pendingCount}`}
                </span>
              </div>
            )}

            {/* Online Users */}
            <div className="relative" ref={dropdownRef}>
              <button 
                onClick={() => setShowOnlineUsers(!showOnlineUsers)}
                className="flex items-center gap-2 glass-pill px-2.5 py-1.5 rounded-lg hover:border-primary/40 transition-colors text-left group"
              >
                <div className="text-primary">
                  <Users size={15} />
                </div>
                <MotionBadge
                  count={filteredOnlineUsers.length}
                  className="bg-primary text-white"
                />
                <span className="text-xs font-semibold text-on-surface leading-none hidden sm:inline">
                  Online
                </span>
              </button>

              {showOnlineUsers && (
                <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] glass-surface rounded-xl shadow-lg border border-primary/20 overflow-hidden z-[60] animate-in zoom-in-95 duration-150">
                  <div className="px-4 py-3 bg-gradient-to-r from-[#C0171A] to-[#98000b] text-white border-b border-primary-container flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-white">Online Users</h3>
                      <p className="text-[11px] text-white/80 font-medium">Active Sessions</p>
                    </div>
                    <span className="text-xs font-bold text-white bg-white/15 px-2 py-0.5 rounded-md tabular-nums">
                      {filteredOnlineUsers.length} active
                    </span>
                  </div>
                  
                  <div className="max-h-[320px] overflow-y-auto custom-scrollbar-light p-1.5">
                    {filteredOnlineUsers.length > 0 ? (
                      <div className="divide-y divide-primary/10">
                        {filteredOnlineUsers.sort((a, b) => (a.fullName || '').localeCompare(b.fullName || '')).map((user, idx) => (
                          <div key={user.uid || idx} className="flex items-center gap-2.5 p-2 hover:bg-neutral-50 rounded-lg transition-colors">
                            <div className="flex-shrink-0">
                              <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary border border-primary/20 flex items-center justify-center font-bold text-xs">
                                {(user.fullName || user.username || '?').charAt(0).toUpperCase()}
                              </div>
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-semibold text-on-surface truncate">
                                  {user.fullName || user.username}
                                </p>
                                {user.uid === profile?.uid && (
                                  <span className="text-[11px] text-primary font-semibold shrink-0">You</span>
                                )}
                              </div>
                              <p className="text-[11px] text-green-700 font-medium leading-tight">
                                Online now
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-8 text-center">
                        <Users size={20} className="mx-auto text-primary/35 mb-2" />
                        <p className="text-xs text-on-surface-variant">No users online</p>
                      </div>
                    )}
                  </div>
                  <div className="p-2 border-t border-neutral-200 bg-white">
                    <button 
                      onClick={() => setShowOnlineUsers(false)}
                      className="w-full py-1.5 text-xs font-semibold text-center text-on-surface-variant hover:text-primary hover:bg-neutral-50 rounded-lg transition-colors"
                    >
                      Close List
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Section */}
            <div className="flex items-center gap-2.5 pl-2 md:pl-4 border-l border-primary/15">
              <div className="text-right hidden sm:block">
                <p className="text-xs font-semibold text-on-surface truncate max-w-[140px] leading-tight">{userDisplayName}</p>
                <p className="text-[11px] font-medium text-primary leading-tight">{effectiveRole || profile?.role}</p>
              </div>
              <div className="h-8 w-8 rounded-lg bg-primary text-white flex items-center justify-center text-xs font-bold flex-shrink-0 shadow-sm">
                {userInitial}
              </div>
              <button
                onClick={handleLogout}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-neutral-600 hover:text-error hover:bg-red-50 rounded-lg border border-transparent hover:border-red-200 transition-colors"
                title="Logout"
              >
                <LogOut size={16} />
                <span className="text-xs font-semibold hidden xl:block">Logout</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 bg-white p-3 sm:p-4 md:p-5 overflow-x-clip overflow-y-auto custom-scrollbar-light">
          {children}
        </main>

        {/* Footer */}
        <footer className="glass-bar py-2.5 px-4 sm:px-6 border-t border-neutral-200 print:hidden">
          <div className="text-center text-xs text-on-surface-variant font-medium">
            {getResolvedFooterText(globalSettings)}
          </div>
        </footer>
      </div>

      {/* Visible Mobile Bottom Navigation (Register, Dashboard, Truck QA, Cooling + More) */}
      {(visibleMobileTabs.length > 0 || secondaryMobileTabs.length > 0) && (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 inset-x-0 z-40 glass-bar border-t border-neutral-200 shadow-[0_-4px_20px_-4px_rgba(15,23,42,0.08)] pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
        >
          <div className="flex items-center gap-1.5 h-14 px-2">
            {visibleMobileTabs.map((item) => {
              const isActive = isNavItemActive(item.path);
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    "relative flex-1 min-w-0 min-h-[44px] h-11 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-white transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container",
                    isActive
                      ? "bg-primary-container font-black shadow-md shadow-primary/25"
                      : "bg-primary hover:bg-primary-container font-bold shadow-sm shadow-primary/15"
                  )}
                >
                  {isActive && (
                    <span className="absolute top-1 inset-x-3 h-0.5 bg-white rounded-full" aria-hidden="true" />
                  )}
                  <item.icon size={17} strokeWidth={isActive ? 2.4 : 2} className="shrink-0 text-white" />
                  <span className="text-[10px] leading-none tracking-tight text-white whitespace-nowrap">
                    {item.mobileLabel}
                  </span>
                </Link>
              );
            })}

            {secondaryMobileTabs.length > 0 && (
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(true)}
                aria-label="More pages"
                aria-expanded={isMobileMenuOpen}
                className={cn(
                  "relative flex-1 min-w-0 min-h-[44px] h-11 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-white transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container",
                  isSecondaryRouteActive
                    ? "bg-primary-container font-black shadow-md shadow-primary/25"
                    : "bg-primary hover:bg-primary-container font-bold shadow-sm shadow-primary/15"
                )}
              >
                {isSecondaryRouteActive && (
                  <span className="absolute top-1 inset-x-3 h-0.5 bg-white rounded-full" aria-hidden="true" />
                )}
                <MoreHorizontal size={17} strokeWidth={isSecondaryRouteActive ? 2.4 : 2} className="shrink-0 text-white" />
                <span className="text-[10px] leading-none tracking-tight text-white whitespace-nowrap">
                  More
                </span>
              </button>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
