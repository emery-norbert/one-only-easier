import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CreditCard,
  Download,
  Eye,
  History,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { exportDailyReportPdf } from '../lib/pdfExport';
import { StudioTransactionForm } from './StudioTransactionForm';
import type {
  CompanyInfo,
  DailyReportPayload,
  JobCard,
  SavedDailyReport,
  StaffMember,
  StudioTransaction,
  UserProfile,
} from '../types';

interface ReportsPanelProps {
  user: UserProfile;
  company: CompanyInfo | null;
  workers?: StaffMember[];
  darkMode?: boolean;
  accent?: 'plum' | 'teal';
}

export const ReportsPanel: React.FC<ReportsPanelProps> = ({
  user,
  company,
  workers = [],
  darkMode = false,
  accent = 'plum',
}) => {
  const accentBgCls =
    accent === 'teal'
      ? 'bg-[#2EA5AF] text-[#081214] hover:bg-[#3cb9c4]'
      : 'bg-[#C7A6C7] text-[#0B0A0E] hover:bg-[#d8bdd8]';
  const accentActiveTab =
    accent === 'teal' ? 'bg-[#2EA5AF] text-[#081214]' : 'bg-[#C7A6C7] text-[#0B0A0E]';

  const [department, setDepartment] = useState<'studio' | 'design' | 'other'>('studio');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterPhotographerId, setFilterPhotographerId] = useState('');
  const [filterMethod, setFilterMethod] = useState('');

  const [report, setReport] = useState<DailyReportPayload | null>(null);
  const [history, setHistory] = useState<SavedDailyReport[]>([]);
  const [photographers, setPhotographers] = useState<StaffMember[]>([]);

  const [cashRwf, setCashRwf] = useState('0');
  const [momoRwf, setMomoRwf] = useState('0');
  const [airtelRwf, setAirtelRwf] = useState('0');
  const [bankRwf, setBankRwf] = useState('0');
  const [expensesRwf, setExpensesRwf] = useState('0');
  const [notes, setNotes] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showNewTx, setShowNewTx] = useState(false);

  // Studio Transaction Inspect / Historical Reverse Modal
  const [inspectTx, setInspectTx] = useState<StudioTransaction | null>(null);
  const [revReason, setRevReason] = useState('');

  // Design Job Card Cumulative Payment Modal
  const [payJobTarget, setPayJobTarget] = useState<JobCard | null>(null);
  const [payAgreedInput, setPayAgreedInput] = useState('');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payMethodInput, setPayMethodInput] = useState<'cash' | 'momo' | 'airtel' | 'bank'>('momo');
  const [payRefInput, setPayRefInput] = useState('');
  const [payNotesInput, setPayNotesInput] = useState('');
  const [paySaving, setPaySaving] = useState(false);

  // Load Photographers strictly filtered (never Graphic Designers)
  useEffect(() => {
    const derivePhotographers = (list: StaffMember[]) =>
      list.filter(
        (w) =>
          w.role === 'worker' &&
          w.is_locked === 0 &&
          (w.job_card_template === 'photography' ||
            (w.worker_category_name || '').toLowerCase().includes('photo'))
      );

    if (workers.length > 0) {
      setPhotographers(derivePhotographers(workers));
    } else {
      apiRequest<{ photographers: StaffMember[] }>('/api/staff/photographers')
        .then((res) => setPhotographers(res.photographers || []))
        .catch(() => {});
    }
  }, [workers]);

  const loadReport = async () => {
    const params = new URLSearchParams({ date, department });
    if (endDate && endDate >= date) params.set('endDate', endDate);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    if (filterPhotographerId) params.set('photographerId', filterPhotographerId);
    if (filterMethod) params.set('paymentMethod', filterMethod);

    const [repRes, histRes] = await Promise.all([
      apiRequest<DailyReportPayload>(`/api/reports?${params.toString()}`),
      apiRequest<{ reports: SavedDailyReport[] }>('/api/reports/history'),
    ]);
    setReport(repRes);
    setHistory(histRes.reports);

    if (repRes.savedReport) {
      setCashRwf(String(repRes.savedReport.cash_rwf));
      setMomoRwf(String(repRes.savedReport.momo_rwf));
      setAirtelRwf(String(repRes.savedReport.airtel_rwf));
      setBankRwf(String(repRes.savedReport.bank_rwf));
      setExpensesRwf(String(repRes.savedReport.expenses_rwf));
      setNotes(repRes.savedReport.notes || '');
    } else {
      setCashRwf('0');
      setMomoRwf('0');
      setAirtelRwf('0');
      setAirtelRwf('0');
      setBankRwf('0');
      setExpensesRwf('0');
      setNotes('');
    }
  };

  useEffect(() => {
    loadReport().catch(() => {});
  }, [date, endDate, department, searchQuery, filterPhotographerId, filterMethod]);

  const isLocked = !!report?.isLockedForReceptionist;
  const isHistoricalDate = !!report && report.kigaliToday !== date;

  const grossTotal =
    Number(cashRwf || 0) + Number(momoRwf || 0) + Number(airtelRwf || 0) + Number(bankRwf || 0);
  const netBalance = grossTotal - Number(expensesRwf || 0);
  const verifiedTotal = useMemo(
    () => (report?.verifiedPayments || []).reduce((acc, p) => acc + Number(p.total || 0), 0),
    [report?.verifiedPayments]
  );
  const studioPaid = department === 'studio' ? report?.studioSummary?.receivedRwf || 0 : 0;
  const otherPaid = department === 'other' ? report?.otherSummary?.customerReceivedRwf || 0 : 0;
  const laterCollectionsToday = report?.laterPaymentsTotalTodayRwf || 0;
  const variance = grossTotal - (verifiedTotal + studioPaid + otherPaid + laterCollectionsToday);

  const handleSaveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    if (isLocked) {
      setErrorMsg('Historical dates are locked after the Africa/Kigali business day ended.');
      return;
    }
    if (isHistoricalDate && user.role === 'manager' && correctionReason.trim().length < 5) {
      setErrorMsg('Enter a clear audit reason (min 5 chars) when correcting a past business day.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/reports', {
        method: 'PUT',
        body: JSON.stringify({
          reportDate: date,
          department,
          cashRwf: Number(cashRwf || 0),
          momoRwf: Number(momoRwf || 0),
          airtelRwf: Number(airtelRwf || 0),
          bankRwf: Number(bankRwf || 0),
          expensesRwf: Number(expensesRwf || 0),
          notes,
          correctionReason: isHistoricalDate ? correctionReason.trim() : undefined,
        }),
      });
      setCorrectionReason('');
      setFeedback('Daily reconciliation report saved.');
      await loadReport();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save report.');
    } finally {
      setSaving(false);
    }
  };

  const handleAutoFillFromStudio = () => {
    if (!report?.studioSummary) return;
    setCashRwf(String(report.studioSummary.byMethod.cash));
    setMomoRwf(String(report.studioSummary.byMethod.momo));
    setAirtelRwf(String(report.studioSummary.byMethod.airtel));
    setBankRwf(String(report.studioSummary.byMethod.bank));
    setFeedback('Filled Cash / MoMo / Airtel / Bank fields from active Studio Transactions.');
  };

  const handleExportPdf = async () => {
    if (!report) return;
    exportDailyReportPdf(
      company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD',
      user.name,
      report,
      {
        cashRwf: Number(cashRwf || 0),
        momoRwf: Number(momoRwf || 0),
        airtelRwf: Number(airtelRwf || 0),
        bankRwf: Number(bankRwf || 0),
        expensesRwf: Number(expensesRwf || 0),
        notes,
      }
    );
    if (!isLocked) {
      await apiRequest('/api/reports', {
        method: 'PUT',
        body: JSON.stringify({
          reportDate: date,
          department,
          cashRwf: Number(cashRwf || 0),
          momoRwf: Number(momoRwf || 0),
          airtelRwf: Number(airtelRwf || 0),
          bankRwf: Number(bankRwf || 0),
          expensesRwf: Number(expensesRwf || 0),
          notes,
          markExported: true,
          correctionReason: isHistoricalDate ? correctionReason.trim() || 'Manager PDF archival' : undefined,
        }),
      }).catch(() => {});
    }
  };

  const handleRecordJobPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payJobTarget) return;
    setPaySaving(true);
    setErrorMsg(null);
    try {
      await apiRequest('/api/customer-payments', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'job_card',
          sourceId: payJobTarget.id,
          agreedAmountRwf: payAgreedInput !== '' ? Math.max(0, Math.round(Number(payAgreedInput))) : undefined,
          amountRwf: Math.max(0, Math.round(Number(payAmountInput || 0))),
          paymentMethod: payMethodInput,
          paymentReference: payRefInput.trim() || undefined,
          notes: payNotesInput.trim() || undefined,
        }),
      });
      setFeedback(`Payment recorded on ${payJobTarget.job_number}.`);
      setPayJobTarget(null);
      await loadReport();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record job card payment.');
    } finally {
      setPaySaving(false);
    }
  };

  const handleReverseTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectTx || revReason.trim().length < 5) return;
    setErrorMsg(null);
    try {
      await apiRequest(`/api/studio-transactions/${inspectTx.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          reverseTransaction: true,
          correctionReason: revReason.trim(),
        }),
      });
      setInspectTx(null);
      setRevReason('');
      setFeedback('Transaction reversed with audit trail entry.');
      await loadReport();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reverse transaction.');
    }
  };

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#14161B] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-sm';
  const inputCls = darkMode
    ? 'rounded-lg border border-white/15 bg-[#0D0F13] px-3 py-2 text-sm text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
    : 'rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-[#111315] focus:border-[#0E5D2D] focus:outline-none';
  const subBoxCls = darkMode
    ? 'rounded-xl border border-white/10 bg-[#0D0F13] p-4'
    : 'rounded-xl border border-stone-200 bg-stone-50 p-4';

  return (
    <div className="space-y-6">
      {/* Header Controls & Department Switcher */}
      <div className={`flex flex-wrap items-center justify-between gap-4 ${cardCls}`}>
        <div>
          <h2 className="font-display text-lg font-semibold">Daily Department Reports &amp; Studio Ledger</h2>
          <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
            Active Kigali business day: <span className="font-mono font-semibold">{report?.kigaliToday || date}</span> · Export structured PDF for the Accountant.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className={`grid grid-cols-3 rounded-lg p-1 text-xs ${darkMode ? 'bg-white/[0.06]' : 'bg-stone-100'}`}>
            <button
              type="button"
              onClick={() => setDepartment('studio')}
              className={`rounded-md px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap ${
                department === 'studio'
                  ? darkMode
                    ? `${accentActiveTab} shadow-sm`
                    : 'bg-white text-[#111315] shadow-sm'
                  : darkMode
                  ? 'text-stone-300'
                  : 'text-stone-600'
              }`}
            >
              Studio Photography
            </button>
            <button
              type="button"
              onClick={() => setDepartment('design')}
              className={`rounded-md px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap ${
                department === 'design'
                  ? darkMode
                    ? `${accentActiveTab} shadow-sm`
                    : 'bg-white text-[#111315] shadow-sm'
                  : darkMode
                  ? 'text-stone-300'
                  : 'text-stone-600'
              }`}
            >
              Graphic Design &amp; Print
            </button>
            <button
              type="button"
              onClick={() => setDepartment('other')}
              className={`rounded-md px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap ${
                department === 'other'
                  ? darkMode
                    ? `${accentActiveTab} shadow-sm`
                    : 'bg-white text-[#111315] shadow-sm'
                  : darkMode
                  ? 'text-stone-300'
                  : 'text-stone-600'
              }`}
            >
              Other Services
            </button>
          </div>

          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={`font-mono text-xs ${inputCls}`}
            title="Report Start Date"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className={`font-mono text-xs ${inputCls}`}
            title="Optional Range End Date"
          />

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!report}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              darkMode ? accentBgCls : 'bg-[#0E5D2D] text-white hover:bg-[#094722]'
            }`}
          >
            <Download className="h-3.5 w-3.5" />
            Export Daily PDF
          </button>
        </div>
      </div>

      {/* Lock Banner & Error / Success Alerts */}
      {isLocked && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            Historical Lock Active: Records prior to today ({report?.kigaliToday} Africa/Kigali) are read-only for Receptionists. Contact the System Manager for historical corrections.
          </span>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">
          {errorMsg}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
          {feedback}
        </div>
      )}

      {/* Studio Transactions Section (Studio Photography Report) */}
      {department === 'studio' && report && (
        <div className={cardCls}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Camera className={`h-5 w-5 ${darkMode ? 'text-[#2EA5AF]' : 'text-[#0E5D2D]'}`} />
              <div>
                <h3 className="font-display text-base font-semibold">
                  Studio Photography Transactions ({report.studioTransactions.length})
                </h3>
                <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
                  Log walk-in or scheduled studio sessions assigned strictly to active Photographers.
                </p>
              </div>
            </div>

            {!isLocked && (
              <button
                type="button"
                onClick={() => setShowNewTx((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E5D2D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                New Studio Transaction
              </button>
            )}
          </div>

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 mb-4">
            {[
              ['Customers', String(report.studioSummary.customersServed)],
              ['Sessions', String(report.studioSummary.sessionsCount)],
              ['Photos Cap/Del', `${report.studioSummary.photosCaptured}/${report.studioSummary.photosDelivered}`],
              ['Agreed', `${report.studioSummary.agreedRevenueRwf.toLocaleString()} RWF`],
              ['Received', `${report.studioSummary.receivedRwf.toLocaleString()} RWF`],
              ['Balance', `${report.studioSummary.balanceRwf.toLocaleString()} RWF`],
            ].map(([label, val]) => (
              <div key={label} className={subBoxCls}>
                <p className="text-[11px] text-stone-400">{label}</p>
                <p className="mt-0.5 font-mono text-sm font-bold tabular-nums">{val}</p>
              </div>
            ))}
          </div>

          {/* Payment Method Strip */}
          <div className="mb-4 flex flex-wrap items-center gap-3 text-xs font-mono">
            <span className="text-stone-400">By Method:</span>
            <span>Cash: {report.studioSummary.byMethod.cash.toLocaleString()}</span>
            <span>MoMo: {report.studioSummary.byMethod.momo.toLocaleString()}</span>
            <span>Airtel: {report.studioSummary.byMethod.airtel.toLocaleString()}</span>
            <span>Bank: {report.studioSummary.byMethod.bank.toLocaleString()} RWF</span>
          </div>

          {/* Filter Strip */}
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search STX ref, customer, photographer..."
                className={`w-full pl-8 pr-3 py-1.5 text-xs ${inputCls}`}
              />
            </div>
            <select
              value={filterPhotographerId}
              onChange={(e) => setFilterPhotographerId(e.target.value)}
              className={`py-1.5 text-xs ${inputCls}`}
            >
              <option value="">All Photographers</option>
              {photographers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={filterMethod}
              onChange={(e) => setFilterMethod(e.target.value)}
              className={`py-1.5 text-xs ${inputCls}`}
            >
              <option value="">All Methods</option>
              <option value="cash">Cash</option>
              <option value="momo">MTN MoMo</option>
              <option value="airtel">Airtel Money</option>
              <option value="bank">Bank</option>
            </select>
          </div>

          {/* Upgraded Studio Cashier Form Drawer */}
          {showNewTx && !isLocked && (
            <div className="mb-4">
              <StudioTransactionForm
                defaultDate={date}
                darkMode={darkMode}
                onClose={() => setShowNewTx(false)}
                onCreated={async () => {
                  setFeedback('Studio transaction saved & Photographers notified.');
                  await loadReport();
                }}
              />
            </div>
          )}

          {/* Transactions Table */}
          {report.studioTransactions.length === 0 ? (
            <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
              No studio transactions recorded for {date}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className={`border-b text-[11px] ${darkMode ? 'border-white/10 text-stone-400' : 'border-stone-200 text-stone-500'}`}>
                  <tr>
                    <th className="py-2 pr-3">Ref</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Photographer</th>
                    <th className="py-2 pr-3">Service</th>
                    <th className="py-2 pr-3">Photos</th>
                    <th className="py-2 pr-3">Method</th>
                    <th className="py-2 pr-3 text-right">Paid RWF</th>
                    <th className="py-2 pr-3 text-right">Bal RWF</th>
                    <th className="py-2 text-right">View</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${darkMode ? 'divide-white/5' : 'divide-stone-100'}`}>
                  {report.studioTransactions.map((tx) => (
                    <tr key={tx.id} className={tx.is_reversed === 1 ? 'opacity-50 line-through' : ''}>
                      <td className="py-2 pr-3 font-mono font-semibold">{tx.tx_ref}</td>
                      <td className="py-2 pr-3">{tx.client_name}</td>
                      <td className="py-2 pr-3">{tx.photographer_name}</td>
                      <td className="py-2 pr-3">{tx.service_type}</td>
                      <td className="py-2 pr-3 font-mono">{tx.photos_delivered}/{tx.photos_captured}</td>
                      <td className="py-2 pr-3 uppercase font-mono text-[11px]">{tx.payment_method}</td>
                      <td className="py-2 pr-3 text-right font-mono font-semibold">{tx.amount_paid_rwf.toLocaleString()}</td>
                      <td className="py-2 pr-3 text-right font-mono">{tx.balance_rwf.toLocaleString()}</td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setInspectTx(tx)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-emerald-400 hover:bg-white/10 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" /> Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Other Services Summary & Ledger (3rd Reports Tab) */}
      {department === 'other' && report && (
        <div className={cardCls}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Wrench className="h-5 w-5 text-amber-400" />
              <div>
                <h3 className="font-display text-base font-semibold">
                  Other Services &amp; Contractor Operations ({report.otherServiceTransactions?.length || 0})
                </h3>
                <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
                  Subcontracted customer work, contractor payouts, and operational expenses for this period.
                </p>
              </div>
            </div>
          </div>

          {report.otherSummary && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 mb-4">
              {[
                ['Transactions', String(report.otherSummary.transactionsCount)],
                ['Customer Paid', `${report.otherSummary.customerReceivedRwf.toLocaleString()} RWF`],
                ['Cust. Balance', `${report.otherSummary.customerBalanceRwf.toLocaleString()} RWF`],
                ['Contractor Paid', `${report.otherSummary.contractorPaidRwf.toLocaleString()} RWF`],
                ['Other Exp.', `${report.otherSummary.otherExpensesRwf.toLocaleString()} RWF`],
                ['Net Cash', `${report.otherSummary.netCashContributionRwf.toLocaleString()} RWF`],
              ].map(([label, val]) => (
                <div key={label} className={subBoxCls}>
                  <p className="text-[11px] text-stone-400">{label}</p>
                  <p className="mt-0.5 font-mono text-sm font-bold tabular-nums">{val}</p>
                </div>
              ))}
            </div>
          )}

          {!report.otherServiceTransactions || report.otherServiceTransactions.length === 0 ? (
            <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
              No Other Services transactions logged for {date}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className={`border-b text-[11px] ${darkMode ? 'border-white/10 text-stone-400' : 'border-stone-200 text-stone-500'}`}>
                  <tr>
                    <th className="py-2 pr-3">Ref</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Service</th>
                    <th className="py-2 pr-3">Contractor</th>
                    <th className="py-2 pr-3 text-right">Cust. Paid</th>
                    <th className="py-2 pr-3 text-right">Ctr. Paid</th>
                    <th className="py-2 text-right">Net Cash</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${darkMode ? 'divide-white/5' : 'divide-stone-100'}`}>
                  {report.otherServiceTransactions.map((o) => (
                    <tr key={o.id}>
                      <td className="py-2 pr-3 font-mono font-semibold text-amber-400">{o.tx_ref}</td>
                      <td className="py-2 pr-3">{o.is_expense_only ? 'Internal Expense' : o.client_name || 'Walk-In'}</td>
                      <td className="py-2 pr-3">{o.service_description}</td>
                      <td className="py-2 pr-3">{o.contractor_name}</td>
                      <td className="py-2 pr-3 text-right font-mono">{o.customer_paid_rwf.toLocaleString()}</td>
                      <td className="py-2 pr-3 text-right font-mono">{o.contractor_paid_rwf.toLocaleString()}</td>
                      <td className="py-2 text-right font-mono font-semibold">
                        {(o.customer_paid_rwf - o.contractor_paid_rwf - o.other_expenses_rwf).toLocaleString()} RWF
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Later Balance Payments Collected Today on Prior-Day Orders */}
      {report && report.laterPaymentsCollectedToday && report.laterPaymentsCollectedToday.length > 0 && (
        <div className="rounded-2xl border border-[#2EA5AF]/35 bg-[#2EA5AF]/10 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#2EA5AF]">
                Later Balance Collections Received on {date} ({report.laterPaymentsCollectedToday.length})
              </h3>
              <p className="text-[11px] text-stone-300">
                Dated strictly on payment receipt date so prior-day locked reports are never retroactively modified.
              </p>
            </div>
            <span className="font-mono text-sm font-bold text-[#2EA5AF] tabular-nums">
              +{(report.laterPaymentsTotalTodayRwf || 0).toLocaleString()} RWF
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {report.laterPaymentsCollectedToday.map((lp) => (
              <div key={lp.id} className="flex items-center justify-between rounded-lg border border-white/10 bg-[#0D0F13]/80 px-3 py-2 font-mono">
                <span>
                  {lp.source_ref} · <span className="font-sans">{lp.client_name}</span> ({lp.payment_method.toUpperCase()})
                </span>
                <span className="font-semibold text-emerald-400">+{lp.amount_rwf.toLocaleString()} RWF</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Automatic Job Cards + Financial Reconciliation Grid */}
      {report && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className={`lg:col-span-7 ${cardCls}`}>
            {department === 'other' ? (
              <>
                <h3 className="font-display text-base font-semibold mb-3">
                  Other Services Summary Notes
                </h3>
                <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
                  Daily cash, MoMo, Airtel, Bank, and Contractor payouts reconcile directly against the Other Services ledger above and later collections received today.
                </p>
              </>
            ) : (
              <>
                <h3 className="font-display text-base font-semibold mb-3">
                  Automatic {department === 'studio' ? 'Studio Job Cards' : 'Design & Printing Job Cards'} ({report.jobs.length})
                </h3>
                {report.jobs.length === 0 ? (
                  <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
                    No job cards logged for {date}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {report.jobs.map((j) => {
                      const agreed = Number(j.agreed_price_rwf || 0);
                      const paid = Number(j.amount_paid_rwf || 0);
                      const bal = Number(j.balance_rwf || 0);
                      return (
                        <div
                          key={j.id}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs ${
                            darkMode ? 'border-white/10 bg-[#0D0F13]' : 'border-stone-200 bg-stone-50'
                          }`}
                        >
                          <div>
                            <span className="font-mono font-semibold">{j.job_number}</span>
                            <span className="mx-1.5 text-stone-400">·</span>
                            <span className="font-medium">{j.client_name}</span>
                            <span className="mx-1.5 text-stone-400">·</span>
                            <span>{j.job_title}</span>
                            {j.card_type === 'photography' && (
                              <span className="ml-2 font-mono text-stone-400">({j.photo_count ?? 0} photos)</span>
                            )}
                            {j.size_spec && <span className="ml-2 font-mono text-stone-400">{j.size_spec}</span>}
                            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                              {agreed <= 0 ? (
                                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">Price Pending</span>
                              ) : (
                                <>
                                  <span className="text-stone-400">Agreed: {agreed.toLocaleString()}</span>
                                  <span className="text-emerald-400">Paid: {paid.toLocaleString()}</span>
                                  {bal > 0 && <span className="text-amber-400">Bal: {bal.toLocaleString()} RWF</span>}
                                </>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5 font-mono tabular-nums">
                            <span className="font-semibold text-emerald-400">{j.status}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setPayJobTarget(j);
                                setPayAgreedInput(agreed > 0 ? String(agreed) : '');
                                setPayAmountInput(bal > 0 ? String(bal) : '');
                                setPayMethodInput('momo');
                                setPayRefInput('');
                                setPayNotesInput('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-sans font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                            >
                              <CreditCard className="h-3 w-3" /> Record Payment
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {department === 'studio' && report.fieldEntries.length > 0 && (
                  <div className="mt-5">
                    <h4 className="font-display text-sm font-semibold mb-2">
                      Field Photography Logs ({report.fieldEntries.length})
                    </h4>
                    <div className="space-y-2">
                      {report.fieldEntries.map((f) => (
                        <div
                          key={f.id}
                          className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                            darkMode ? 'border-white/10 bg-[#0D0F13]' : 'border-stone-200 bg-stone-50'
                          }`}
                        >
                          <span>
                            <span className="font-mono text-emerald-400 mr-1.5">{f.report_ref || ''}</span>
                            <strong>{f.worker_name}</strong> · {f.location} ({f.client_or_event})
                          </span>
                          <span className="font-mono tabular-nums">
                            {f.images_captured}P / {f.videos_captured}V
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <form onSubmit={handleSaveReport} className={`lg:col-span-5 ${cardCls} space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold">Financial Reconciliation (RWF)</h3>
              {department === 'studio' && !isLocked && (
                <button
                  type="button"
                  onClick={handleAutoFillFromStudio}
                  className="rounded-lg border border-emerald-500/35 px-2.5 py-1 text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                >
                  Sync Studio Totals
                </button>
              )}
            </div>

            {report.verifiedPayments.length > 0 && (
              <div className={`rounded-lg border p-2.5 text-xs ${darkMode ? 'border-emerald-500/25 bg-emerald-500/10' : 'border-emerald-200 bg-emerald-50'}`}>
                <p className="font-semibold mb-1">System Verified Job Payments:</p>
                <div className="flex flex-wrap gap-3 font-mono tabular-nums">
                  {report.verifiedPayments.map((vp) => (
                    <span key={vp.provider}>
                      {vp.provider.toUpperCase()}: {vp.total.toLocaleString()} RWF
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              {[
                ['Cash Received', cashRwf, setCashRwf],
                ['MTN MoMo Received', momoRwf, setMomoRwf],
                ['Airtel Money Received', airtelRwf, setAirtelRwf],
                ['Bank Transfers', bankRwf, setBankRwf],
              ].map(([label, val, setter]) => (
                <div key={String(label)}>
                  <label className="block text-xs font-medium mb-1 opacity-80">{String(label)}</label>
                  <input
                    type="number"
                    min={0}
                    disabled={isLocked}
                    value={String(val)}
                    onChange={(e) => (setter as React.Dispatch<React.SetStateAction<string>>)(e.target.value)}
                    className={`w-full font-mono tabular-nums ${inputCls} disabled:opacity-60`}
                  />
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Daily Expenses / Petty Cash (RWF)</label>
              <input
                type="number"
                min={0}
                disabled={isLocked}
                value={expensesRwf}
                onChange={(e) => setExpensesRwf(e.target.value)}
                className={`w-full font-mono tabular-nums ${inputCls} disabled:opacity-60`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Reception Notes for Accountant</label>
              <textarea
                rows={2}
                disabled={isLocked}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Material costs, outstanding balances, or handover remarks..."
                className={`w-full ${inputCls} disabled:opacity-60`}
              />
            </div>

            {isHistoricalDate && user.role === 'manager' && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                  <ShieldCheck className="h-3.5 w-3.5" /> Manager Historical Audit Reason *
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="Reason for adjusting closed business day..."
                  className={`w-full text-xs ${inputCls}`}
                />
              </div>
            )}

            <div className={`rounded-xl border p-3 text-xs space-y-1.5 ${darkMode ? 'border-white/10 bg-[#0D0F13]' : 'border-stone-200 bg-stone-50'}`}>
              <div className="flex justify-between font-mono tabular-nums">
                <span>Gross Intake</span>
                <span>{grossTotal.toLocaleString()} RWF</span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span>Reconciliation Variance vs Tracked</span>
                <span className={variance === 0 ? 'text-emerald-400' : 'text-amber-300'}>
                  {variance >= 0 ? '+' : ''}
                  {variance.toLocaleString()} RWF
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums font-bold text-sm border-t border-white/10 pt-1.5">
                <span>NET BALANCE</span>
                <span className="text-emerald-400">{netBalance.toLocaleString()} RWF</span>
              </div>
            </div>

            {!isLocked && (
              <button
                type="submit"
                disabled={saving}
                className={`flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold cursor-pointer ${
                  darkMode ? accentBgCls : 'bg-[#111315] text-white hover:bg-stone-800'
                }`}
              >
                <Save className="h-4 w-4" />
                {saving ? 'Saving Report...' : isHistoricalDate ? 'Authorize Historical Update' : 'Save Daily Reconciliation'}
              </button>
            )}
          </form>
        </div>
      )}

      {/* Historical Correction Audit Trail + Archived Daily Reports */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {report?.correctionLogs && report.correctionLogs.length > 0 && (
          <div className={`lg:col-span-5 ${cardCls}`}>
            <h3 className="font-display text-base font-semibold mb-3 flex items-center gap-2">
              <History className="h-4 w-4 text-amber-400" /> Historical Correction Log ({report.correctionLogs.length})
            </h3>
            <div className="space-y-2 text-xs">
              {report.correctionLogs.map((c) => (
                <div key={c.id} className={subBoxCls}>
                  <p className="font-semibold">
                    {c.authorized_by_name || c.requested_by_name || 'Manager'} ·{' '}
                    <span className="font-mono text-[11px] text-amber-300">{c.target_type}</span>
                  </p>
                  <p className={darkMode ? 'text-stone-300' : 'text-stone-600'}>{c.reason}</p>
                  <p className="mt-1 font-mono text-[10px] text-stone-400">
                    {new Date(c.created_at).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {history.length > 0 && (
          <div className={`${report?.correctionLogs && report.correctionLogs.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} ${cardCls}`}>
            <h3 className="font-display text-base font-semibold mb-3">Saved Daily Reports Archive</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {history.slice(0, 9).map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    setDepartment(h.department);
                    setDate(h.report_date);
                    setEndDate('');
                  }}
                  className={`rounded-xl border p-3 text-left text-xs transition-colors cursor-pointer ${
                    darkMode
                      ? 'border-white/10 bg-[#0D0F13] hover:border-[#2EA5AF]/50'
                      : 'border-stone-200 bg-stone-50 hover:border-stone-400'
                  }`}
                >
                  <div className="flex justify-between font-mono">
                    <span className="font-semibold">{h.report_date}</span>
                    <span className="uppercase">{h.department}</span>
                  </div>
                  <p className="mt-1 font-mono font-semibold text-emerald-400">
                    Net {(h.cash_rwf + h.momo_rwf + h.airtel_rwf + h.bank_rwf - h.expenses_rwf).toLocaleString()} RWF
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Inspect Studio Transaction Modal */}
      {inspectTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setInspectTx(null)}
        >
          <div
            className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl ${cardCls}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-xs text-emerald-400">{inspectTx.tx_ref}</p>
                <h3 className="font-display text-lg font-semibold">Studio Transaction Detail</h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectTx(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-stone-400 block">Customer</span>
                <span className="font-semibold">{inspectTx.client_name}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Photographer</span>
                <span className="font-semibold">{inspectTx.photographer_name}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Service</span>
                <span>{inspectTx.service_type}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Photos Captured / Delivered</span>
                <span className="font-mono">{inspectTx.photos_captured} / {inspectTx.photos_delivered}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Agreed / Paid / Balance</span>
                <span className="font-mono font-semibold">
                  {inspectTx.agreed_price_rwf.toLocaleString()} / {inspectTx.amount_paid_rwf.toLocaleString()} /{' '}
                  {inspectTx.balance_rwf.toLocaleString()} RWF
                </span>
              </div>
              <div>
                <span className="text-stone-400 block">Method &amp; Ref</span>
                <span className="font-mono uppercase">
                  {inspectTx.payment_method} {inspectTx.payment_reference ? `(${inspectTx.payment_reference})` : ''}
                </span>
              </div>
            </div>

            {inspectTx.notes && (
              <p className="mt-3 text-xs text-stone-300">
                <strong>Notes:</strong> {inspectTx.notes}
              </p>
            )}

            {inspectTx.is_reversed === 1 && (
              <div className="mt-3 rounded-lg border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                <AlertTriangle className="inline h-3.5 w-3.5 mr-1" />
                Reversed: {inspectTx.reversed_reason || 'Manager reversal'}
              </div>
            )}

            {inspectTx.is_reversed !== 1 && (!isHistoricalDate || user.role === 'manager') && (
              <form onSubmit={handleReverseTransaction} className="mt-4 border-t border-white/10 pt-4 space-y-2">
                <label className="block text-xs font-semibold text-red-400">
                  Reverse Transaction (Audited Removal from Active Intake)
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={revReason}
                  onChange={(e) => setRevReason(e.target.value)}
                  placeholder="Required reversal reason (min 5 chars)..."
                  className={`w-full text-xs ${inputCls}`}
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Confirm Reversal
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Design Job Card Record Payment Modal */}
      {payJobTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setPayJobTarget(null)}
        >
          <form
            onSubmit={handleRecordJobPayment}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-3 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div>
                <p className="font-mono text-xs text-emerald-400">{payJobTarget.job_number}</p>
                <h3 className="font-display text-sm font-semibold">
                  Record Payment — {payJobTarget.client_name}
                </h3>
              </div>
              <button type="button" onClick={() => setPayJobTarget(null)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase mb-1 opacity-80">
                Agreed Total Price (RWF)
              </label>
              <input
                type="number"
                min={0}
                value={payAgreedInput}
                onChange={(e) => setPayAgreedInput(e.target.value)}
                placeholder="Set agreed price if Price Pending"
                className={`w-full font-mono text-xs ${inputCls}`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase mb-1 opacity-80">
                Payment Amount Received Now (RWF) *
              </label>
              <input
                type="number"
                min={0}
                value={payAmountInput}
                onChange={(e) => setPayAmountInput(e.target.value)}
                className={`w-full font-mono text-xs ${inputCls}`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold uppercase mb-1 opacity-80">
                  Method
                </label>
                <select
                  value={payMethodInput}
                  onChange={(e) => setPayMethodInput(e.target.value as 'cash' | 'momo' | 'airtel' | 'bank')}
                  className={`w-full text-xs ${inputCls}`}
                >
                  <option value="cash">Cash</option>
                  <option value="momo">MTN MoMo</option>
                  <option value="airtel">Airtel Money</option>
                  <option value="bank">Bank Transfer</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase mb-1 opacity-80">
                  Reference
                </label>
                <input
                  type="text"
                  value={payRefInput}
                  onChange={(e) => setPayRefInput(e.target.value)}
                  placeholder="Optional ref..."
                  className={`w-full font-mono text-xs ${inputCls}`}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase mb-1 opacity-80">
                Payment Notes
              </label>
              <input
                type="text"
                value={payNotesInput}
                onChange={(e) => setPayNotesInput(e.target.value)}
                placeholder="Deposit / final installment..."
                className={`w-full text-xs ${inputCls}`}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayJobTarget(null)}
                className="rounded-lg border border-white/15 px-3 py-1.5 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={paySaving}
                className="rounded-lg bg-[#0E5D2D] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {paySaving ? 'Recording...' : 'Save Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
