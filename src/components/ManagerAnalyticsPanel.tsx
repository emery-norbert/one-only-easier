import React, { useEffect, useState } from 'react';
import { BarChart3, Briefcase, Camera, Eye, Palette, RefreshCw, TrendingUp, Wrench } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { realtimeClient } from '../lib/ws';
import type { DepartmentAnalyticsPayload, StaffMember } from '../types';

interface ManagerAnalyticsPanelProps {
  workers: StaffMember[];
  darkMode?: boolean;
  onInspectWorker: (workerId: string) => void;
}

export const ManagerAnalyticsPanel: React.FC<ManagerAnalyticsPanelProps> = ({
  workers,
  darkMode = true,
  onInspectWorker,
}) => {
  const [deptTab, setDeptTab] = useState<'overview' | 'studio' | 'design' | 'other'>('overview');
  const [period, setPeriod] = useState<string>('month');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [workerId, setWorkerId] = useState('');
  const [data, setData] = useState<DepartmentAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => realtimeClient.getOnlineUserIds());

  useEffect(() => {
    const unsub = realtimeClient.subscribePresence((ids) => setOnlineIds(ids));
    return unsub;
  }, []);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period });
      if (period === 'custom' && startDate && endDate) {
        qs.set('startDate', startDate);
        qs.set('endDate', endDate);
      }
      if (workerId) qs.set('workerId', workerId);
      const res = await apiRequest<DepartmentAnalyticsPayload>(`/api/manager/analytics?${qs.toString()}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (period === 'custom' && (!startDate || !endDate)) return;
    loadAnalytics().catch(() => {});
  }, [period, startDate, endDate, workerId]);

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#141219] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-stone-900 shadow-sm';
  const subCardCls = darkMode
    ? 'rounded-xl border border-white/10 bg-[#0D0C11] p-4'
    : 'rounded-xl border border-stone-200 bg-stone-50 p-4';
  const inputCls = darkMode
    ? 'rounded-lg border border-white/15 bg-[#0D0C11] px-2.5 py-1.5 text-xs text-white focus:border-[#C7A6C7] focus:outline-none'
    : 'rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 focus:outline-none';

  // SVG chart dimensions for Daily Trend
  const trend = data?.dailyTrend || [];
  const maxDaily = Math.max(
    1000,
    ...trend.map((d) => Math.max(d.studioReceivedRwf, d.designReceivedRwf, d.otherReceivedRwf || 0))
  );
  const chartW = 780;
  const chartH = 210;
  const padX = 28;
  const padY = 20;
  const innerW = chartW - padX * 2;
  const innerH = chartH - padY * 2;

  const studioPts = trend.map((d, idx) => ({
    x: trend.length <= 1 ? padX + innerW / 2 : padX + (idx / (trend.length - 1)) * innerW,
    y: padY + innerH - (d.studioReceivedRwf / maxDaily) * innerH,
    d,
  }));
  const designPts = trend.map((d, idx) => ({
    x: trend.length <= 1 ? padX + innerW / 2 : padX + (idx / (trend.length - 1)) * innerW,
    y: padY + innerH - (d.designReceivedRwf / maxDaily) * innerH,
    d,
  }));
  const otherPts = trend.map((d, idx) => ({
    x: trend.length <= 1 ? padX + innerW / 2 : padX + (idx / (trend.length - 1)) * innerW,
    y: padY + innerH - ((d.otherReceivedRwf || 0) / maxDaily) * innerH,
    d,
  }));

  const studioPath = studioPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const designPath = designPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const otherPath = otherPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const activeTrendPt =
    hoverIdx !== null && trend[hoverIdx]
      ? trend[hoverIdx]
      : trend.length > 0
      ? trend[trend.length - 1]
      : null;

  const totalMethodSum = Math.max(
    1,
    ...(data?.paymentMethodBreakdown.map((m) => m.amountRwf) || [1])
  );
  const maxStatusCount = Math.max(
    1,
    ...(data?.jobStatusDistribution.map((s) => s.count) || [1])
  );

  return (
    <div className="space-y-5">
      {/* Toolbar: Department Sub-Tabs & Date/Staff Filters */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-[#C7A6C7]" />
              Department Performance & Financial Analytics
            </h2>
            <p className="text-xs text-stone-400">
              {data ? `${data.startDate} to ${data.endDate}` : 'Loading Kigali period analytics...'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['overview', 'All Overview'],
                ['studio', 'Studio & Cinematography'],
                ['design', 'Design & Printing'],
                ['other', 'Other Services & Contractors'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setDeptTab(k)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  deptTab === k
                    ? 'bg-[#C7A6C7] text-[#0B0A0E]'
                    : darkMode
                    ? 'border border-white/15 bg-[#0D0C11] text-stone-300 hover:text-white'
                    : 'border border-stone-300 bg-stone-100 text-stone-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Presets & Filters */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-white/10 pt-4">
          <select value={period} onChange={(e) => setPeriod(e.target.value)} className={inputCls}>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="week">Last 7 Days</option>
            <option value="last_week">Previous Week</option>
            <option value="month">This Month</option>
            <option value="last_month">Last Month</option>
            <option value="year">This Year</option>
            <option value="all">All Time</option>
            <option value="custom">Custom Range</option>
          </select>

          {period === 'custom' && (
            <>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} />
              <span className="text-xs text-stone-400">to</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={inputCls} />
            </>
          )}

          <select value={workerId} onChange={(e) => setWorkerId(e.target.value)} className={inputCls}>
            <option value="">All Staff Members</option>
            {workers
              .filter((w) => w.role === 'worker')
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.worker_category_name || 'Staff'})
                </option>
              ))}
          </select>

          <button
            type="button"
            onClick={() => loadAnalytics().catch(() => {})}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
              darkMode ? 'border-white/15 bg-white/5 text-white hover:bg-white/10' : 'border-stone-300 bg-white text-stone-800'
            }`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {data && deptTab === 'overview' && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Received Revenue</p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                {data.overview.receivedRevenueRwf.toLocaleString()} RWF
              </p>
              <p className="mt-1 text-[11px] text-stone-400 font-mono">
                Agreed: {data.overview.agreedRevenueRwf.toLocaleString()} RWF
              </p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Outstanding Balance</p>
              <p className="mt-1 font-mono text-2xl font-bold text-amber-400 tabular-nums">
                {data.overview.outstandingBalanceRwf.toLocaleString()} RWF
              </p>
              <p className="mt-1 text-[11px] text-stone-400 font-mono">
                Expenses: {data.overview.expensesRwf.toLocaleString()} RWF
              </p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Net Studio Cashflow</p>
              <p className="mt-1 font-mono text-2xl font-bold text-[#C7A6C7] tabular-nums">
                {data.overview.netIncomeRwf.toLocaleString()} RWF
              </p>
              <p className="mt-1 text-[11px] text-stone-400">After recorded expenses</p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Workload &amp; Payables</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {data.overview.totalCustomersServed} clients
              </p>
              <p className="mt-1 text-[11px] text-stone-400 font-mono">
                {data.overview.totalJobs} jobs · {data.overview.totalStudioTransactions} studio · {data.overview.totalOtherTransactions || 0} other
              </p>
              <p className="mt-0.5 text-[11px] text-amber-400 font-mono">
                Ctr. Payables: {(data.overview.contractorPayablesRwf || 0).toLocaleString()} RWF
              </p>
            </div>
          </div>

          {/* Multi-Department Comparison Chart */}
          <div className={cardCls}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-emerald-400" />
                  Daily Revenue Trend: Studio vs Design vs Other Services
                </h3>
                <div className="mt-1 flex items-center gap-4 text-[11px]">
                  <span className="flex items-center gap-1.5 text-emerald-400">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" /> Studio Photography
                  </span>
                  <span className="flex items-center gap-1.5 text-[#C7A6C7]">
                    <span className="h-2 w-2 rounded-full bg-[#C7A6C7]" /> Design &amp; Printing
                  </span>
                  <span className="flex items-center gap-1.5 text-amber-400">
                    <span className="h-2 w-2 rounded-full bg-amber-400" /> Other Services
                  </span>
                </div>
              </div>
              {activeTrendPt && (
                <div className="rounded-xl border border-white/10 bg-[#0D0C11] px-3 py-1.5 text-xs font-mono">
                  <span className="text-stone-400">{activeTrendPt.date} · </span>
                  <span className="text-emerald-400">{activeTrendPt.studioReceivedRwf.toLocaleString()} Studio</span>
                  <span className="text-stone-500"> | </span>
                  <span className="text-[#C7A6C7]">{activeTrendPt.designReceivedRwf.toLocaleString()} Design</span>
                  <span className="text-stone-500"> | </span>
                  <span className="text-amber-400">{(activeTrendPt.otherReceivedRwf || 0).toLocaleString()} Other</span>
                </div>
              )}
            </div>

            <div className="mt-4 overflow-x-auto">
              <svg viewBox={`0 0 ${chartW} ${chartH}`} className="h-52 w-full min-w-[540px]">
                {[0.25, 0.5, 0.75, 1].map((r) => {
                  const gy = padY + innerH * r;
                  return (
                    <line
                      key={r}
                      x1={padX}
                      y1={gy}
                      x2={chartW - padX}
                      y2={gy}
                      stroke={darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}
                      strokeDasharray="4 4"
                    />
                  );
                })}
                {studioPath && <path d={studioPath} fill="none" stroke="#34D399" strokeWidth="2.5" />}
                {designPath && <path d={designPath} fill="none" stroke="#C7A6C7" strokeWidth="2.5" />}
                {otherPath && <path d={otherPath} fill="none" stroke="#FBBF24" strokeWidth="2" strokeDasharray="5 3" />}
                {studioPts.map((pt, i) => (
                  <g key={pt.d.date} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
                    <circle cx={pt.x} cy={pt.y} r="4" fill="#34D399" />
                    <circle cx={designPts[i].x} cy={designPts[i].y} r="4" fill="#C7A6C7" />
                    <circle cx={otherPts[i].x} cy={otherPts[i].y} r="3.5" fill="#FBBF24" />
                    <circle cx={pt.x} cy={padY + innerH / 2} r="14" fill="transparent" />
                    {(i % Math.max(1, Math.floor(trend.length / 7)) === 0 || i === trend.length - 1) && (
                      <text
                        x={pt.x}
                        y={chartH - 2}
                        textAnchor="middle"
                        fill="#9CA3AF"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {pt.d.label}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Payment Method Breakdown */}
            <div className={cardCls}>
              <h3 className="font-display text-sm font-semibold">Payment Method Distribution</h3>
              <div className="mt-4 space-y-3">
                {data.paymentMethodBreakdown.map((m) => (
                  <div key={m.method}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="uppercase font-medium text-stone-300">{m.method}</span>
                      <span className="font-mono font-semibold">{m.amountRwf.toLocaleString()} RWF</span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#2EA5AF] to-[#C7A6C7]"
                        style={{ width: `${Math.min(100, Math.round((m.amountRwf / totalMethodSum) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Job Card Status Breakdown */}
            <div className={cardCls}>
              <h3 className="font-display text-sm font-semibold">Job Card Status Distribution</h3>
              <div className="mt-4 space-y-2.5">
                {data.jobStatusDistribution.length === 0 ? (
                  <p className="text-xs text-stone-500">No job cards in this date range.</p>
                ) : (
                  data.jobStatusDistribution.map((s) => (
                    <div key={s.status}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="font-medium text-stone-300">{s.status}</span>
                        <span className="font-mono font-semibold">{s.count}</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#C7A6C7]"
                          style={{ width: `${Math.min(100, Math.round((s.count / maxStatusCount) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {data && deptTab === 'studio' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Studio Received</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-400">
                {data.studio.receivedRevenueRwf.toLocaleString()} RWF
              </p>
              <p className="text-[11px] text-stone-400 font-mono">Balance: {data.studio.outstandingBalanceRwf.toLocaleString()} RWF</p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Studio Sessions</p>
              <p className="mt-1 font-mono text-xl font-bold">{data.studio.transactionsCount} sessions</p>
              <p className="text-[11px] text-stone-400 font-mono">
                {data.studio.jobsCount} job cards ({data.studio.completedJobsCount} done)
              </p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Photos Volume</p>
              <p className="mt-1 font-mono text-xl font-bold text-[#2EA5AF]">
                {data.studio.photosCaptured} captured
              </p>
              <p className="text-[11px] text-stone-400 font-mono">{data.studio.photosDelivered} delivered</p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Field Photography Logs</p>
              <p className="mt-1 font-mono text-xl font-bold">{data.studio.fieldEntriesCount} entries</p>
              <p className="text-[11px] text-stone-400 font-mono">
                Expenses: {data.studio.expensesRwf.toLocaleString()} RWF
              </p>
            </div>
          </div>

          <div className={cardCls}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                <Camera className="h-4 w-4 text-emerald-400" />
                Photographer Performance Breakdown
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                  <tr>
                    <th className="py-2 pr-3">Photographer</th>
                    <th className="py-2 px-3">Sessions</th>
                    <th className="py-2 px-3">Captured / Deliv</th>
                    <th className="py-2 px-3">Jobs (Done/All)</th>
                    <th className="py-2 px-3">Field Logs</th>
                    <th className="py-2 px-3 text-right">Received Revenue</th>
                    <th className="py-2 pl-3 text-right">Drilldown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {data.studio.staffBreakdown.map((p) => {
                    const isOnline = p.is_online || onlineIds.has(p.id);
                    return (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-3 font-medium">
                          <span className="inline-flex items-center gap-2">
                            <span className={`h-2 w-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                            {p.name}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono">{p.transactions_count}</td>
                        <td className="py-2.5 px-3 font-mono">
                          {p.photos_captured} / {p.photos_delivered}
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          {p.jobs_completed}/{p.jobs_assigned}
                        </td>
                        <td className="py-2.5 px-3 font-mono">{p.field_entries}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-400">
                          {p.received_rwf.toLocaleString()} RWF
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectWorker(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] hover:bg-white/10 cursor-pointer"
                          >
                            <Eye className="h-3 w-3" /> View Jobs
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {data && deptTab === 'design' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Design & Print Revenue</p>
              <p className="mt-1 font-mono text-xl font-bold text-[#C7A6C7]">
                {data.design.receivedRevenueRwf.toLocaleString()} RWF
              </p>
              <p className="text-[11px] text-stone-400 font-mono">Balance: {data.design.outstandingBalanceRwf.toLocaleString()} RWF</p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Design Jobs</p>
              <p className="mt-1 font-mono text-xl font-bold">{data.design.jobsCount} jobs</p>
              <p className="text-[11px] text-emerald-400 font-mono">{data.design.completedJobsCount} completed</p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Approval Queue</p>
              <p className="mt-1 font-mono text-xl font-bold text-amber-400">
                {data.design.awaitingApprovalCount} awaiting
              </p>
              <p className="text-[11px] text-stone-400 font-mono">{data.design.pendingJobsCount} in production</p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Rejections & Expenses</p>
              <p className="mt-1 font-mono text-xl font-bold text-red-400">{data.design.rejectedCount} rejected</p>
              <p className="text-[11px] text-stone-400 font-mono">Expenses: {data.design.expensesRwf.toLocaleString()} RWF</p>
            </div>
          </div>

          <div className={cardCls}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                <Palette className="h-4 w-4 text-[#C7A6C7]" />
                Graphic Designer Workload & Performance
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                  <tr>
                    <th className="py-2 pr-3">Designer</th>
                    <th className="py-2 px-3">Assigned</th>
                    <th className="py-2 px-3">Completed</th>
                    <th className="py-2 px-3">In Progress</th>
                    <th className="py-2 px-3">Awaiting Approval</th>
                    <th className="py-2 px-3">Field Logs</th>
                    <th className="py-2 pl-3 text-right">Drilldown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {data.design.staffBreakdown.map((d) => {
                    const isOnline = d.is_online || onlineIds.has(d.id);
                    return (
                      <tr key={d.id}>
                        <td className="py-2.5 pr-3 font-medium">
                          <span className="inline-flex items-center gap-2">
                            <span className={`h-2 w-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                            {d.name}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono">{d.jobs_assigned}</td>
                        <td className="py-2.5 px-3 font-mono text-emerald-400">{d.jobs_completed}</td>
                        <td className="py-2.5 px-3 font-mono">{d.jobs_pending}</td>
                        <td className="py-2.5 px-3 font-mono text-amber-400">{d.awaiting_approval}</td>
                        <td className="py-2.5 px-3 font-mono">{d.field_entries}</td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectWorker(d.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] hover:bg-white/10 cursor-pointer"
                          >
                            <Briefcase className="h-3 w-3" /> View Jobs
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {data && deptTab === 'other' && data.other && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Customer Paid (Other Services)</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-400 tabular-nums">
                {data.other.customerReceivedRwf.toLocaleString()} RWF
              </p>
              <p className="text-[11px] text-stone-400 font-mono">
                Bal Due: {data.other.customerBalanceRwf.toLocaleString()} RWF
              </p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Contractor Fees &amp; Payables</p>
              <p className="mt-1 font-mono text-xl font-bold text-amber-400 tabular-nums">
                {data.other.agreedContractorFeeRwf.toLocaleString()} RWF
              </p>
              <p className="text-[11px] text-stone-400 font-mono">
                Payable: {(data.other.totalPayablesOverallRwf ?? data.other.contractorPayableRwf).toLocaleString()} RWF
              </p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Expected Margin</p>
              <p className="mt-1 font-mono text-xl font-bold text-[#C7A6C7] tabular-nums">
                {data.other.expectedMarginRwf.toLocaleString()} RWF
              </p>
              <p className="text-[11px] text-stone-400 font-mono">
                {data.other.transactionsCount} transactions
              </p>
            </div>
            <div className={subCardCls}>
              <p className="text-[11px] text-stone-400">Net Cash Contribution</p>
              <p className="mt-1 font-mono text-xl font-bold text-[#2EA5AF] tabular-nums">
                {data.other.netCashContributionRwf.toLocaleString()} RWF
              </p>
              <p className="text-[11px] text-stone-400 font-mono">
                Other Exp: {data.other.otherExpensesRwf.toLocaleString()} RWF
              </p>
            </div>
          </div>

          <div className={cardCls}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                <Wrench className="h-4 w-4 text-amber-400" />
                Contractor Work &amp; Payout Breakdown
              </h3>
            </div>
            {data.other.contractorBreakdown.length === 0 ? (
              <p className="text-xs text-stone-400">No contractor transactions recorded in this date range.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                    <tr>
                      <th className="py-2 pr-3">Contractor</th>
                      <th className="py-2 px-3">Specialization</th>
                      <th className="py-2 px-3 text-right">Jobs</th>
                      <th className="py-2 px-3 text-right">Agreed Fees</th>
                      <th className="py-2 px-3 text-right">Paid</th>
                      <th className="py-2 pl-3 text-right">Balance Payable</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {data.other.contractorBreakdown.map((cb, idx) => (
                      <tr key={`${cb.contractor_id || cb.contractor_name}_${idx}`}>
                        <td className="py-2.5 pr-3 font-medium">{cb.contractor_name}</td>
                        <td className="py-2.5 px-3 text-stone-400">{cb.specialization || '—'}</td>
                        <td className="py-2.5 px-3 text-right font-mono">{cb.jobs_count}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {cb.agreed_fee_rwf.toLocaleString()} RWF
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-400 tabular-nums">
                          {cb.paid_rwf.toLocaleString()} RWF
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono text-amber-400 tabular-nums">
                          {cb.balance_payable_rwf.toLocaleString()} RWF
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
