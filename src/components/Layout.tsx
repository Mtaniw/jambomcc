import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { auth } from '../firebase';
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
  ThermometerSnowflake
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { Logo } from './Logo';
import { cn } from '../lib/utils';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useSettings } from '../hooks/useSettings';

const LOGO_URL = "https://lh3.googleusercontent.com/aida/ADBb0uiCdrgZRYj1Imqfwxw4sPIxAsPSjWWx9Pr0aWPDVa5-_Rm1bTwdZ2TLFhW-9ZAB_si9aC0BQ7OWnieEDClcJUNnVYZzCYGEOjCz46Rk3kz9jlvRTOYiGQbxtD6JkkLePDVYyPSa7uVt_Pn-CX089J9DKeBzfM7WtFQYcyTlaKUlN2Wwq8U5CzbopOmTC6RxHGJ2jHxaMWLhsCZWoJszc9TiUnsh8yKObLs_z8gAyDRt_1eCr6CAfRAoctphD9HyqNGn5mbYYfZvzw";

export default function Layout({ children }: { children: React.ReactNode }) {
  const { profile, effectiveRole, permissions } = useAuth();
  const { settings: globalSettings } = useSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showOnlineUsers, setShowOnlineUsers] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<any[]>([]);
  const dropdownRef = React.useRef<HTMLDivElement>(null);
  const mobileTabScrollRef = React.useRef<HTMLDivElement>(null);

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

    // Check custom user permissions first
    if (profile.customPermissions?.pages) {
      const pageName = item.name === 'Admin Panel' ? 'Admin' : item.name;
      const hasCustomPerm = profile.customPermissions.pages[pageName];
      if (hasCustomPerm !== undefined) return hasCustomPerm;
    }

    // Check granular role-based permissions if they exist
    if (permissions && effectiveRole && permissions[effectiveRole]) {
      const hasPerm = permissions[effectiveRole].pages?.[item.name === 'Admin Panel' ? 'Admin' : item.name];
      if (hasPerm !== undefined) return hasPerm;
    }

    return item.roles.includes(effectiveRole as string);
  });

  const normalizedPath = location.pathname === '/' ? '/' : location.pathname.replace(/\/+$/, '');
  const currentPage = navItems.find(item => item.path === normalizedPath) || (normalizedPath.startsWith('/reports/') ? navItems.find(item => item.path === '/reports') : undefined);

  const isNavItemActive = (path: string) =>
    normalizedPath === path || (path === '/reports' && normalizedPath.startsWith('/reports/'));

  const mobileDailyItems = filteredNavItems.filter(item => item.isDaily);
  const visibleMobileTabs =
    filteredNavItems.length <= 4 || mobileDailyItems.length === 0
      ? filteredNavItems
      : mobileDailyItems;
  const secondaryMobileTabs = filteredNavItems.filter(
    item => !visibleMobileTabs.some(tab => tab.path === item.path)
  );
  const isSecondaryRouteActive = secondaryMobileTabs.some(item => isNavItemActive(item.path));

  useEffect(() => {
    const container = mobileTabScrollRef.current;
    if (!container) return;
    const activeTab = container.querySelector('[data-active="true"]') as HTMLElement | null;
    if (activeTab) {
      activeTab.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [normalizedPath, visibleMobileTabs.length]);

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
    if (currentPage) {
      document.title = `${currentPage.name} | ${baseTitle}`;
    }
  }, [currentPage, globalSettings]);

  const userDisplayName = profile?.fullName || profile?.username || 'User';
  const userInitial = userDisplayName.charAt(0).toUpperCase();

  return (
    <div className="min-h-dvh bg-surface flex flex-col md:flex-row font-sans">
      {/* Mobile More Drawer Backdrop */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] md:hidden print:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar - Desktop Sticky Rail & Mobile Secondary Drawer */}
      <aside className={cn(
        "fixed inset-y-0 left-0 z-[55] w-72 max-w-[85vw] md:w-64 lg:w-72 bg-primary text-white transform transition-transform duration-300 ease-in-out md:sticky md:top-0 md:z-30 md:h-dvh md:translate-x-0 overflow-hidden shadow-2xl print:hidden shrink-0",
        isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        <div className="flex flex-col h-full overflow-hidden">
          {/* Sidebar Header */}
          <div className="p-5 pb-4 border-b border-white/10 flex-shrink-0">
            <div className="mb-4 flex items-center justify-between">
              <Logo variant="white" className="h-10 w-auto" />
              <button 
                onClick={() => setIsMobileMenuOpen(false)}
                className="md:hidden p-2 hover:bg-white/10 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <p className="text-[11px] font-black uppercase tracking-tighter leading-none mb-1">{globalSettings?.systemName || 'MCC Management System'}</p>
            <p className="text-[9px] font-bold uppercase tracking-widest opacity-60 text-secondary-container">
              {globalSettings?.companyName || 'Jambo Food Products Ltd'}
            </p>
          </div>

          {/* Navigation */}
          <nav className="flex-1 space-y-1.5 overflow-y-auto custom-scrollbar p-5 pr-3 min-h-0">
            {filteredNavItems.map((item) => {
              const isActive = isNavItemActive(item.path);
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center gap-3 px-4 py-3.5 rounded-xl transition-all duration-200 group relative",
                    isActive
                      ? "bg-white text-primary shadow-lg shadow-black/20" 
                      : "text-white/70 hover:bg-white/10 hover:text-white"
                  )}
                >
                  <item.icon size={20} className={cn(
                    "shrink-0 transition-transform duration-300",
                    isActive ? "scale-110" : "group-hover:scale-110"
                  )} />
                  <span className="font-black text-sm tracking-tight">{item.name}</span>
                  {isActive && (
                    <div className="absolute right-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-primary rounded-l-full"></div>
                  )}
                </Link>
              );
            })}
          </nav>

{/* Sidebar Footer - Removed as requested */}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 bg-surface pb-[calc(3.75rem+env(safe-area-inset-bottom))] md:pb-0">
        {/* Modern Header */}
        <header className="bg-white/85 backdrop-blur-md border-b border-outline-variant/10 px-3 sm:px-4 md:px-6 h-12 md:h-13 flex items-center justify-between gap-2 sticky top-0 z-30 print:hidden">
          <div className="flex items-center gap-2 sm:gap-4 md:gap-6 min-w-0">
            <div className="md:hidden p-1 bg-surface-container-low rounded-lg border border-outline-variant/10 shadow-sm shrink-0">
              <img
                src={LOGO_RED}
                alt="Logo"
                className="h-5 w-auto object-contain opacity-90"
                referrerPolicy="no-referrer"
              />
            </div>
            <div className="hidden md:flex items-center gap-4 min-w-0">
              <div className="p-1 bg-surface-container-low rounded-lg border border-outline-variant/10 shadow-sm shrink-0">
                <img 
                  src={LOGO_RED} 
                  alt="Logo" 
                  className="h-6 w-auto object-contain opacity-80" 
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="h-5 w-px bg-outline-variant/20 mx-1 shrink-0"></div>
              <div className="flex items-center gap-2 text-on-surface min-w-0">
                {currentPage && <currentPage.icon size={16} className="text-primary shrink-0" />}
                <h1 className="text-base font-black tracking-tighter truncate">{currentPage?.name || 'Home'}</h1>
              </div>
            </div>
            <h1 className="text-sm font-black md:hidden truncate tracking-tight text-on-surface">{currentPage?.name || 'Home'}</h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-4 shrink-0">
            <div className="hidden sm:flex flex-col items-end">
              <span className="text-[9px] font-black tracking-tighter text-on-surface leading-none">
                {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
              </span>
              <span className="text-[7px] font-bold uppercase tracking-[0.2em] text-primary mt-0.5 opacity-80">Jambo Network</span>
            </div>

            <div className="h-6 w-px bg-outline-variant/20 hidden sm:block"></div>

            {/* Online Users */}
            <div className="relative" ref={dropdownRef}>
              <button 
                onClick={() => setShowOnlineUsers(!showOnlineUsers)}
                className="flex items-center gap-1.5 sm:gap-2 bg-white px-2 py-1 rounded-lg border border-outline-variant/20 shadow-sm hover:shadow-md hover:border-primary/20 transition-all text-left group"
              >
                <div className="relative">
                  <div className="p-1 bg-primary/5 rounded text-primary group-hover:bg-primary group-hover:text-white transition-colors">
                    <Users size={14} />
                  </div>
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-green-500 rounded-full border border-white"></span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[8px] font-black text-on-surface uppercase tracking-widest leading-none">
                    {filteredOnlineUsers.length} <span className="hidden sm:inline">Online</span>
                  </span>
                </div>
              </button>

              {showOnlineUsers && (
                <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] bg-white rounded-2xl shadow-[0_10px_40px_-10px_rgba(0,0,0,0.1)] border border-outline-variant/10 overflow-hidden z-[60]">
                  <div className="px-4 py-3 bg-surface-container-lowest border-b border-outline-variant/10 flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-on-surface">Online Users</h3>
                      <p className="text-[9px] text-on-surface-variant uppercase tracking-widest font-bold">Active Sessions</p>
                    </div>
                    <span className="text-[10px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                      {filteredOnlineUsers.length} Active
                    </span>
                  </div>
                  
                  <div className="max-h-[320px] overflow-y-auto custom-scrollbar p-1">
                    {filteredOnlineUsers.length > 0 ? (
                      <div className="space-y-0.5">
                        {filteredOnlineUsers.sort((a, b) => (a.fullName || '').localeCompare(b.fullName || '')).map((user, idx) => (
                          <div key={user.uid || idx} className="flex items-center gap-2.5 p-2 hover:bg-surface-container-low rounded-xl transition-colors">
                            <div className="relative flex-shrink-0">
                              <div className="h-8 w-8 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-xs">
                                {(user.fullName || user.username || '?').charAt(0).toUpperCase()}
                              </div>
                              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-green-500 rounded-full border-2 border-white"></span>
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between">
                                <p className="text-[11px] font-bold text-on-surface truncate">
                                  {user.fullName || user.username}
                                </p>
                                {user.uid === profile?.uid && (
                                  <span className="text-[8px] bg-primary text-white px-1 py-0.5 rounded font-bold uppercase tracking-tighter">You</span>
                                )}
                              </div>
                              <p className="text-[9px] text-green-600 font-medium leading-tight">
                                Online now
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-8 text-center">
                        <Users size={20} className="mx-auto text-on-surface-variant opacity-20 mb-2" />
                        <p className="text-[11px] text-on-surface-variant italic">No users online</p>
                      </div>
                    )}
                  </div>
                  <div className="p-2 border-t border-outline-variant/10 bg-surface-container-lowest">
                    <button 
                      onClick={() => setShowOnlineUsers(false)}
                      className="w-full py-2 text-[10px] font-bold text-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low rounded-lg transition-colors"
                    >
                      Close List
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Dropdown/Section */}
            <div className="flex items-center gap-2 pl-2 md:pl-4 border-l border-outline-variant/20">
              <div className="text-right hidden sm:block">
                <p className="text-[11px] font-bold text-on-surface truncate max-w-[120px] leading-none">{userDisplayName}</p>
                <p className="text-[8px] font-bold text-primary uppercase tracking-widest leading-none mt-0.5">{effectiveRole || profile?.role}</p>
              </div>
              <div className="h-8 w-8 rounded-full bg-primary text-white flex items-center justify-center text-xs font-bold shadow-md ring-2 ring-surface flex-shrink-0">
                {userInitial}
              </div>
              <button
                onClick={handleLogout}
                className="flex items-center gap-1.5 px-2 py-1.5 text-on-surface-variant hover:text-error hover:bg-red-50 rounded-lg transition-all group"
                title="Logout"
              >
                <LogOut size={16} className="group-hover:scale-110 transition-transform" />
                <span className="text-[10px] font-bold hidden xl:block">Logout</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-2.5 sm:p-3 md:p-4 overflow-x-clip overflow-y-auto custom-scrollbar-light">
          {children}
        </main>

        {/* Footer */}
        <footer className="bg-surface-dim/20 py-2 px-4 sm:px-6 border-t border-outline-variant/10 print:hidden">
          <div className="text-center text-[9px] text-on-surface-variant font-medium">
            © 2026 Jambo Group | MCC System Developed by Mtani Malima
          </div>
        </footer>
      </div>

      {/* Visible Mobile Bottom Tab Bar for Daily Operations */}
      {visibleMobileTabs.length > 0 && (
        <nav
          aria-label="Daily operations navigation"
          className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-outline-variant/20 shadow-[0_-4px_20px_-4px_rgba(0,0,0,0.08)] pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
        >
          <div className="flex items-center h-14 px-1">
            <div
              ref={mobileTabScrollRef}
              className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {visibleMobileTabs.map((item) => {
                const isActive = isNavItemActive(item.path);
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    data-active={isActive ? 'true' : undefined}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      "relative min-h-[44px] h-12 px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      visibleMobileTabs.length <= 4 ? "flex-1 min-w-0" : "min-w-[64px] shrink-0",
                      isActive
                        ? "text-primary bg-primary/10 font-black"
                        : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/70 font-bold"
                    )}
                  >
                    {isActive && (
                      <span className="absolute top-0.5 inset-x-3 h-0.5 bg-primary rounded-full" aria-hidden="true" />
                    )}
                    <item.icon size={18} strokeWidth={isActive ? 2.4 : 2} className="shrink-0" />
                    <span className="text-[10px] leading-none tracking-tight whitespace-nowrap">
                      {item.mobileLabel}
                    </span>
                  </Link>
                );
              })}
            </div>

            {secondaryMobileTabs.length > 0 && (
              <div className="border-l border-outline-variant/20 pl-1 pr-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(true)}
                  aria-label="More pages (Reports, Admin, Home)"
                  aria-expanded={isMobileMenuOpen}
                  className={cn(
                    "relative min-w-[54px] min-h-[44px] h-12 px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    isSecondaryRouteActive
                      ? "text-primary bg-primary/10 font-black"
                      : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/70 font-bold"
                  )}
                >
                  {isSecondaryRouteActive && (
                    <span className="absolute top-0.5 inset-x-3 h-0.5 bg-primary rounded-full" aria-hidden="true" />
                  )}
                  <MoreHorizontal size={18} strokeWidth={isSecondaryRouteActive ? 2.4 : 2} className="shrink-0" />
                  <span className="text-[10px] leading-none tracking-tight whitespace-nowrap">
                    More
                  </span>
                </button>
              </div>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
