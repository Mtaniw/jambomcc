import React from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  FileText, 
  Calendar, 
  Truck, 
  AlertTriangle, 
  BarChart3,
  ChevronRight,
  TrendingUp,
  Users,
  Settings,
  MapPin,
  Milk
} from 'lucide-react';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { cn } from '../lib/utils';

export default function Reports() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();

  const reportGroups = [
    {
      title: "Milk Collection Reports",
      description: "Daily, weekly and monthly collection summaries",
      reports: [
        { 
          name: 'Weekly Report', 
          path: '/reports/weekly', 
          icon: FileText, 
          description: 'Summary of milk collection by week',
          roles: ['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer'] 
        },
        { 
          name: 'Monthly Report', 
          path: '/reports/monthly', 
          icon: Calendar, 
          description: 'Detailed monthly collection breakdown',
          roles: ['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer'] 
        },
        { 
          name: 'Supplier Performance', 
          path: '/reports/supplier-performance', 
          icon: TrendingUp, 
          description: 'Monthly performance metrics per supplier',
          roles: ['Super User', 'Admin', 'Supervisor', 'Manager', 'Director', 'Cashier', 'Quality Controller', 'Field Extension Officer'] 
        }
      ]
    },
    {
      title: "Quality & Logistics Reports",
      description: "Rejects and tanker transportation tracking",
      reports: [
        { 
          name: 'Reject Report', 
          path: '/reports/rejects', 
          icon: AlertTriangle, 
          description: 'Summary of rejected milk with reasons',
          roles: ['Super User', 'Admin', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Viewer', 'Cashier', 'Milk Receiving Unit (MRU)', 'Field Extension Officer'] 
        },
        { 
          name: 'Milk Cans Issued Report', 
          path: '/reports/milk-cans-issued', 
          icon: Milk, 
          description: 'Tracking of milk cans issuance and returns',
          roles: ['Super User', 'Admin', 'Cashier', 'Quality Controller', 'Supervisor', 'Manager', 'Director', 'Field Extension Officer', 'Viewer'] 
        },
        { 
          name: 'Tanker Report', 
          path: '/reports/tanker-weekly', 
          icon: Truck, 
          description: 'Weekly tanker dispatch and receipt logs',
          roles: ['Super User', 'Admin', 'Cashier', 'Supervisor', 'Manager', 'Director', 'Milk Receiving Unit (MRU)'] 
        }
      ]
    }
  ];

  const hasAccess = (roles: string[]) => {
    if (!profile) return false;
    const roleAllowed = roles.includes((effectiveRole || profile.role) as string);
    const reportsAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', roleAllowed);
    if (reportsAccess.hasCustomOverride) return reportsAccess.canViewPage;
    return roleAllowed && reportsAccess.canViewPage;
  };

  return (
    <div className="space-y-8 pb-12">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-on-surface tracking-tight">Reports Center</h1>
        <p className="text-sm text-on-surface-variant font-medium mt-1">Central hub for all system reports and analytics</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
        {reportGroups.map((group, groupIdx) => (
          <div key={groupIdx} className="space-y-4">
            <div className="flex items-center gap-3 px-1">
              <div className="w-1 h-8 bg-primary rounded-sm"></div>
              <div>
                <h2 className="text-xl font-bold text-on-surface tracking-tight">{group.title}</h2>
                <p className="text-xs font-medium text-on-surface-variant">{group.description}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-1 gap-3">
              {group.reports.filter(r => hasAccess(r.roles)).map((report, idx) => (
                <button
                  key={idx}
                  onClick={() => navigate(report.path)}
                  className="glass-card flex items-center gap-4 p-4 bg-white/95 border border-primary/15 rounded-xl shadow-sm hover:shadow-md hover:border-primary/40 transition-all group text-left cursor-pointer"
                >
                  <div className="p-3 bg-primary/10 border border-primary/20 rounded-lg text-primary group-hover:bg-primary group-hover:text-white group-hover:border-primary transition-colors">
                    <report.icon size={22} />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-bold text-on-surface group-hover:text-primary transition-colors">{report.name}</h3>
                    <p className="text-xs text-on-surface-variant mt-0.5">{report.description}</p>
                  </div>
                  <ChevronRight size={20} className="text-neutral-400 group-hover:text-primary group-hover:translate-x-1 transition-all" />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Quick Stats Summary */}
      <div className="glass-surface bg-white/95 border border-primary/20 border-t-4 border-t-primary rounded-xl p-6 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-primary text-white rounded-xl shadow-sm">
            <BarChart3 size={22} />
          </div>
          <div>
            <h3 className="font-bold text-on-surface">Data-Driven Insights</h3>
            <p className="text-xs sm:text-sm text-on-surface-variant">Access real-time data to monitor MCC performance and supplier quality.</p>
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-4 w-full md:w-auto">
          <div className="text-center px-4 sm:px-6 sm:border-r border-primary/15">
            <p className="text-2xl font-extrabold text-primary tabular-nums">5+</p>
            <p className="text-xs font-semibold text-on-surface-variant">Report Types</p>
          </div>
          <div className="text-center px-4 sm:px-6">
            <p className="text-2xl font-extrabold text-primary">Real-time</p>
            <p className="text-xs font-semibold text-on-surface-variant">Data Sync</p>
          </div>
        </div>
      </div>
    </div>
  );
}
