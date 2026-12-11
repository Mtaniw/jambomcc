import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  Calendar,
  Truck,
  AlertTriangle,
  BarChart3,
  ArrowUpRight,
  TrendingUp,
  Milk,
  ThermometerSnowflake,
  ShieldCheck,
  FileSpreadsheet,
} from 'lucide-react';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';

interface ReportDefinition {
  name: string;
  path: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  description: string;
  scope: string;
  outputs: string;
  roles: string[];
}

interface ReportGroup {
  title: string;
  subtitle: string;
  reports: ReportDefinition[];
}

export default function Reports() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();

  const reportGroups: ReportGroup[] = useMemo(
    () => [
      {
        title: 'Milk Collection & Financial Analytics',
        subtitle: 'Periodic intake volumes, supplier output rankings, and settlement summaries',
        reports: [
          {
            name: 'Weekly Report',
            path: '/reports/weekly',
            icon: FileText,
            description: 'Day-by-day milk intake, active supplier counts, rejects, and paid vs. unpaid TZS totals.',
            scope: 'Daily breakdown',
            outputs: 'PDF · Excel · Print',
            roles: ['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer'],
          },
          {
            name: 'Monthly Report',
            path: '/reports/monthly',
            icon: Calendar,
            description: 'Week-over-week monthly milk collection progression and total payout commitments.',
            scope: 'Monthly summary',
            outputs: 'PDF · Excel · Print',
            roles: ['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer'],
          },
          {
            name: 'Supplier Performance',
            path: '/reports/supplier-performance',
            icon: TrendingUp,
            description: 'Individual supplier delivery rankings, weekly consistency, rejections, and net payments.',
            scope: 'Supplier ledger',
            outputs: 'PDF · Excel · Print',
            roles: ['Super User', 'Admin', 'Supervisor', 'Manager', 'Director', 'Cashier', 'Quality Controller', 'Field Extension Officer'],
          },
        ],
      },
      {
        title: 'Cold Chain, Quality & Logistics Audits',
        subtitle: 'Bulk tank chilling compliance, milk rejections, can circulation, and factory dispatches',
        reports: [
          {
            name: 'Cooling Process Monitor Report',
            path: '/reports/cooling',
            icon: ThermometerSnowflake,
            description: 'Bulk tank chilling curves, ≤ 4.0°C compliance rate, cooling duration, and breakdown audit.',
            scope: '1-hr telemetry',
            outputs: 'PDF · Excel · Print',
            roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Viewer'],
          },
          {
            name: 'Reject Report',
            path: '/reports/rejects',
            icon: AlertTriangle,
            description: 'Rejected milk deliveries categorized by quality reason code, volume lost, and MCC.',
            scope: 'Quality control',
            outputs: 'PDF · Excel · Print',
            roles: ['Super User', 'Admin', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Viewer', 'Cashier', 'Milk Receiving Unit (MRU)', 'Field Extension Officer'],
          },
          {
            name: 'Tanker Report',
            path: '/reports/tanker-weekly',
            icon: Truck,
            description: 'MCC tanker dispatch vs. factory intake reconciliation, transit variance, and lab QA.',
            scope: 'Dispatch & QA',
            outputs: 'PDF · Excel · Print',
            roles: ['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Milk Receiving Unit (MRU)'],
          },
          {
            name: 'Milk Cans Issued Report',
            path: '/reports/milk-cans-issued',
            icon: Milk,
            description: 'Circulation ledger tracking milk cans issued, returned, and pending balances across centers.',
            scope: 'Asset tracking',
            outputs: 'PDF · Excel',
            roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer'],
          },
        ],
      },
    ],
    []
  );

  const hasAccess = (roles: string[]) => {
    if (!profile) return false;
    const roleAllowed = roles.includes((effectiveRole || profile.role) as string);
    const reportsAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', roleAllowed);
    if (reportsAccess.hasCustomOverride) return reportsAccess.canViewPage;
    return roleAllowed && reportsAccess.canViewPage;
  };

  const accessibleGroups = useMemo(
    () =>
      reportGroups
        .map((group) => ({
          ...group,
          reports: group.reports.filter((r) => hasAccess(r.roles)),
        }))
        .filter((group) => group.reports.length > 0),
    [reportGroups, profile, effectiveRole, permissions]
  );

  const accessibleCount = useMemo(
    () => accessibleGroups.reduce((sum, g) => sum + g.reports.length, 0),
    [accessibleGroups]
  );

  return (
    <div className="space-y-8 pb-12">
      {/* Executive Header + Unified Metric Strip */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="px-6 py-6 sm:px-8 sm:py-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
              <BarChart3 size={15} />
              <span>Jambo Analytics Suite</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-on-surface tracking-tight">
              Reports Center
            </h1>
            <p className="text-sm text-on-surface-variant">
              Executive operational reports, cold-chain compliance audits, and exportable ledgers across the MCC network.
            </p>
          </div>

          <div className="grid grid-cols-3 divide-x divide-neutral-200 border border-neutral-200 rounded-xl bg-neutral-50/40 shrink-0">
            <div className="px-4 sm:px-5 py-3">
              <p className="text-[11px] font-semibold text-on-surface-variant">Available</p>
              <p className="text-lg sm:text-xl font-black text-on-surface tabular-nums mt-0.5">
                {accessibleCount} Reports
              </p>
            </div>
            <div className="px-4 sm:px-5 py-3">
              <p className="text-[11px] font-semibold text-on-surface-variant">Data Feed</p>
              <p className="text-lg sm:text-xl font-black text-emerald-700 flex items-center gap-1.5 mt-0.5 whitespace-nowrap">
                <ShieldCheck size={16} className="shrink-0" />
                <span>Live Sync</span>
              </p>
            </div>
            <div className="px-4 sm:px-5 py-3">
              <p className="text-[11px] font-semibold text-on-surface-variant">Exports</p>
              <p className="text-lg sm:text-xl font-black text-primary flex items-center gap-1.5 mt-0.5 whitespace-nowrap">
                <FileSpreadsheet size={16} className="shrink-0" />
                <span>PDF · XLSX</span>
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Category Sections */}
      <div className="space-y-8">
        {accessibleGroups.map((group) => (
          <section key={group.title} className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-3 border-b border-neutral-200">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-on-surface tracking-tight">
                  {group.title}
                </h2>
                <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5">
                  {group.subtitle}
                </p>
              </div>
              <span className="text-xs font-semibold text-on-surface-variant tabular-nums">
                {group.reports.length} {group.reports.length === 1 ? 'report' : 'reports'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {group.reports.map((report) => (
                <button
                  key={report.path}
                  type="button"
                  onClick={() => navigate(report.path)}
                  className="group bg-white rounded-2xl border border-neutral-200 p-5 sm:p-6 shadow-xs hover:shadow-md hover:border-primary/40 transition-all text-left flex flex-col justify-between gap-5 cursor-pointer"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-11 h-11 rounded-xl bg-neutral-50 border border-neutral-200 text-primary group-hover:bg-primary group-hover:text-white group-hover:border-primary flex items-center justify-center transition-colors shrink-0">
                        <report.icon size={20} />
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-on-surface-variant group-hover:text-primary transition-colors whitespace-nowrap">
                        Open
                        <ArrowUpRight
                          size={15}
                          className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                        />
                      </span>
                    </div>

                    <div>
                      <h3 className="text-base font-bold text-on-surface group-hover:text-primary transition-colors">
                        {report.name}
                      </h3>
                      <p className="text-xs sm:text-[13px] leading-relaxed text-on-surface-variant mt-1.5">
                        {report.description}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3.5 border-t border-neutral-100 flex items-center justify-between gap-2 text-[11px] font-semibold text-on-surface-variant">
                    <span>{report.scope}</span>
                    <span>{report.outputs}</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
