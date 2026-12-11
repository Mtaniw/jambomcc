import React, { Suspense } from 'react';
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, resolvePageAccess, useAuth } from './hooks/useAuth';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import PresenceTracker from './components/PresenceTracker';
import BrandingManager from './components/BrandingManager';
import { lazyWithRetry } from './lib/chunkRetry';
import Home from './pages/Home';
import Login from './pages/Login';
import NotFound from './pages/NotFound';

// Lazy load secondary workspace & report pages with automatic stale-chunk recovery
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'));
const DailyRegister = lazyWithRetry(() => import('./pages/DailyRegister'));
const Expenses = lazyWithRetry(() => import('./pages/Expenses'));
const Funds = lazyWithRetry(() => import('./pages/Funds'));
const Admin = lazyWithRetry(() => import('./pages/Admin'));
const Sellers = lazyWithRetry(() => import('./pages/Sellers'));
const TruckQA = lazyWithRetry(() => import('./pages/TruckQA'));
const CoolingMonitor = lazyWithRetry(() => import('./pages/CoolingMonitor'));
const FactoryIntake = lazyWithRetry(() => import('./pages/FactoryIntake'));
const MilkCans = lazyWithRetry(() => import('./pages/MilkCans'));
const Rejects = lazyWithRetry(() => import('./pages/Rejects'));
const WeeklyReport = lazyWithRetry(() => import('./pages/WeeklyReport'));
const MonthlyReport = lazyWithRetry(() => import('./pages/MonthlyReport'));
const SupplierMonthlyPerformance = lazyWithRetry(() => import('./pages/SupplierMonthlyPerformance'));
const TankerWeeklyReport = lazyWithRetry(() => import('./pages/TankerWeeklyReport'));
const Reports = lazyWithRetry(() => import('./pages/Reports'));
const RejectReport = lazyWithRetry(() => import('./pages/RejectReport'));
const MilkCansIssuedReport = lazyWithRetry(() => import('./pages/MilkCansIssuedReport'));
const CoolingReport = lazyWithRetry(() => import('./pages/CoolingReport'));

if (
  typeof window !== 'undefined' &&
  !window.location.hostname.endsWith('github.io') &&
  window.location.pathname !== '/' &&
  !window.location.pathname.endsWith('/index.html') &&
  !window.location.pathname.startsWith('/__/') &&
  !window.location.hash
) {
  const targetHash = `#${window.location.pathname}${window.location.search || ''}`;
  window.history.replaceState(null, '', `/${targetHash}`);
}

function PrivateRoute({ children, roles, pageName }: { children: React.ReactNode; roles?: string[]; pageName?: string }) {
  const { user, profile, loading, isAuthReady, effectiveRole, permissions } = useAuth();

  if (!isAuthReady || loading) {
    return null;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (profile?.status === 'pending' && profile.email?.toLowerCase() !== 'mtaniwambura@gmail.com') {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-white p-6 text-center">
        <div className="max-w-md glass-surface p-8 rounded-2xl border border-primary/20">
          <h2 className="text-2xl font-bold text-primary mb-4">Account Pending Approval</h2>
          <p className="text-on-surface-variant">Your account is pending approval by an administrator. You will be notified once approved.</p>
        </div>
      </div>
    );
  }

  // Admin and Super User always have access (Fail-safe for primary admin)
  const isPrimaryAdmin = user?.email?.toLowerCase() === 'mtaniwambura@gmail.com';
  if (effectiveRole === 'Admin' || effectiveRole === 'Super User' || isPrimaryAdmin) {
    return <Layout>{children}</Layout>;
  }

  // Always allow Home as the safe landing/fallback route
  if (pageName === 'Home') {
    return <Layout>{children}</Layout>;
  }

  if (pageName) {
    const resolved = resolvePageAccess(profile, effectiveRole, permissions, pageName);
    if (!resolved.canViewPage) {
      return <Navigate to="/" replace />;
    }
    if (resolved.hasCustomOverride) {
      return <Layout>{children}</Layout>;
    }
  }

  if (roles && effectiveRole && !roles.includes(effectiveRole)) {
    return <Navigate to="/" replace />;
  }

  return <Layout>{children}</Layout>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrandingManager />
        <PresenceTracker />
        <Router>
          <Suspense fallback={null}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/" element={<Home />} />
              <Route path="/dashboard" element={<PrivateRoute pageName="Dashboard"><Dashboard /></PrivateRoute>} />
              <Route path="/daily-register" element={<PrivateRoute pageName="Daily Register" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Field Extension Officer', 'Viewer']}><DailyRegister /></PrivateRoute>} />
              <Route path="/expenses" element={<PrivateRoute pageName="Expenses" roles={['Super User', 'Admin', 'Cashier', 'Supervisor', 'Viewer']}><Expenses /></PrivateRoute>} />
              <Route path="/funds" element={<PrivateRoute pageName="Funds" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Viewer']}><Funds /></PrivateRoute>} />
              <Route path="/truck-qa" element={<PrivateRoute pageName="Truck & QA" roles={['Super User', 'Admin', 'Quality Controller', 'Supervisor', 'Cashier', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Manager', 'Director', 'Viewer']}><TruckQA /></PrivateRoute>} />
              <Route path="/cooling-monitor" element={<PrivateRoute pageName="Cooling Monitor" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Viewer']}><CoolingMonitor /></PrivateRoute>} />
              <Route path="/factory-intake" element={<PrivateRoute pageName="Factory Intake" roles={['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Viewer']}><FactoryIntake /></PrivateRoute>} />
              <Route path="/milk-cans" element={<PrivateRoute pageName="Milk Cans" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer']}><MilkCans /></PrivateRoute>} />
              <Route path="/rejects" element={<PrivateRoute pageName="Rejects"><Rejects /></PrivateRoute>} />
              <Route path="/reports" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Viewer', 'Milk Receiving Unit (MRU)', 'Field Extension Officer']}><Reports /></PrivateRoute>} />
              <Route path="/reports/rejects" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Viewer', 'Milk Receiving Unit (MRU)', 'Field Extension Officer']}><RejectReport /></PrivateRoute>} />
              <Route path="/reports/milk-cans-issued" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer']}><MilkCansIssuedReport /></PrivateRoute>} />
              <Route path="/reports/weekly" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer']}><WeeklyReport /></PrivateRoute>} />
              <Route path="/reports/monthly" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer']}><MonthlyReport /></PrivateRoute>} />
              <Route path="/reports/supplier-performance" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Supervisor', 'Manager', 'Director', 'Cashier', 'Quality Controller', 'Field Extension Officer']}><SupplierMonthlyPerformance /></PrivateRoute>} />
              <Route path="/reports/tanker-weekly" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Milk Receiving Unit (MRU)']}><TankerWeeklyReport /></PrivateRoute>} />
              <Route path="/reports/cooling" element={<PrivateRoute pageName="Reports" roles={['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Viewer']}><CoolingReport /></PrivateRoute>} />
              <Route path="/admin" element={<PrivateRoute pageName="Admin" roles={['Super User', 'Admin']}><Admin /></PrivateRoute>} />
              <Route path="/sellers" element={<PrivateRoute pageName="Sellers" roles={['Super User', 'Admin', 'Manager', 'Director', 'Field Extension Officer']}><Sellers /></PrivateRoute>} />
              <Route path="/404" element={<NotFound />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </Router>
      </AuthProvider>
    </ErrorBoundary>
  );
}
