import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Download,
  FileText,
  MessageSquare,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  exportBalanceSummaryPdf,
  exportCustomerBalanceStatementPdf,
  exportPaymentReceiptPdf,
} from '../lib/pdfExport';
import { realtimeClient } from '../lib/ws';
import type { BalanceDueCustomerGroup, BalanceDueItem, BalanceDueSummary, CompanyInfo, UserProfile } from '../types';

interface BalanceDuePanelProps {
  user: UserProfile;
  company: CompanyInfo | null;
  darkMode?: boolean;
  onOpenChat?: (chatId: string) => void;
}

export const BalanceDuePanel: React.FC<BalanceDuePanelProps> = ({
  user,
  company,
  darkMode = true,
  onOpenChat,
}) => {
  const [data, setData] = useState<BalanceDueSummary | null>(null);
  const [deptFilter, setDeptFilter] = useState<'all' | 'studio' | 'design' | 'other'>('all');
  const [search, setSearch] = useState('');
  const [includeSettled, setIncludeSettled] = useState(false);
  const [viewMode, setViewMode] = useState<'customers' | 'items'>('customers');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const [payItem, setPayItem] = useState<BalanceDueItem | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [agreedOverride, setAgreedOverride] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'momo' | 'airtel' | 'bank'>('momo');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canRecord =
    user.role === 'manager' ||
    user.role === 'receptionist' ||
    (user.role === 'agent' && Boolean(user.agent_permissions?.modules?.financial_management?.actions?.record_payment));

  const loadBalances = async () => {
    try {
      const qs = new URLSearchParams({ department: deptFilter });
      if (search.trim()) qs.set('search', search.trim());
      if (includeSettled) qs.set('includeSettled', '1');
      const res = await apiRequest<BalanceDueSummary>(`/api/balances/due?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load balances.');
    }
  };

  useEffect(() => {
    loadBalances().catch(() => {});
  }, [deptFilter, search, includeSettled]);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((evt) => {
      if (evt.type === 'balance:updated') {
        loadBalances().catch(() => {});
      }
    });
    return unsub;
  }, [deptFilter, search, includeSettled]);

  const openRecordModal = (item: BalanceDueItem) => {
    setPayItem(item);
    setAgreedOverride(String(item.agreed_rwf || ''));
    setPayAmount(item.balance_rwf > 0 ? String(item.balance_rwf) : '');
    setPayRef('');
    setPayNotes('');
    setErrorMsg(null);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payItem) return;
    setSaving(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ sourceRef: string; balanceRwf: number }>('/api/customer-payments', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: payItem.source_type,
          sourceId: payItem.source_id,
          amountRwf: Number(payAmount || 0),
          agreedAmountRwf: agreedOverride ? Number(agreedOverride) : undefined,
          paymentMethod: payMethod,
          paymentReference: payRef.trim() || undefined,
          notes: payNotes.trim() || undefined,
        }),
      });
      setPayItem(null);
      setFeedback(
        `Recorded payment on ${res.sourceRef}. Remaining balance: ${res.balanceRwf.toLocaleString()} RWF (dated today without altering historical reports).`
      );
      await loadBalances();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment recording failed.');
    } finally {
      setSaving(false);
    }
  };

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#14161B] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-sm';
  const inputCls = darkMode
    ? 'rounded-lg border border-white/15 bg-[#0A0C10] px-3 py-2 text-xs text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
    : 'rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-[#111315] focus:border-[#0E5D2D] focus:outline-none';

  return (
    <div className="space-y-5">
      {/* Header & Totals */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold">Balance Due Management &amp; Payment Ledger</h2>
              <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
                Unified receivables across Studio, Design/Print &amp; Other Services. Collections post under today&apos;s Africa/Kigali date cleanly.
              </p>
            </div>
          </div>

          {data && (
            <button
              type="button"
              onClick={() =>
                exportBalanceSummaryPdf({
                  companyName: company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD',
                  preparedBy: user.name,
                  totals: data.totals,
                  items: data.items,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E5D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Export Balance Summary PDF
            </button>
          )}
        </div>

        {data && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 mb-4">
            {[
              ['Total Customer Balances Due', `${data.totals.totalDueRwf.toLocaleString()} RWF`, 'text-amber-300'],
              ['Studio Photography Due', `${data.totals.studioDueRwf.toLocaleString()} RWF`, 'text-[#2EA5AF]'],
              ['Design & Print Due', `${data.totals.designDueRwf.toLocaleString()} RWF`, 'text-[#C7A6C7]'],
              ['Other Services Due', `${data.totals.otherDueRwf.toLocaleString()} RWF`, 'text-sky-300'],
              ['Customers / Orders', `${data.totals.customersCount} / ${data.totals.itemsCount}`, 'text-emerald-400'],
            ].map(([label, val, clr]) => (
              <div key={String(label)} className="rounded-xl border border-white/10 bg-black/20 p-3">
                <p className="text-[11px] text-stone-400">{label}</p>
                <p className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${clr}`}>{val}</p>
              </div>
            ))}
          </div>
        )}

        {/* Filters & View Switch */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'studio', 'design', 'other'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDeptFilter(d)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize cursor-pointer ${
                  deptFilter === d
                    ? 'bg-[#2EA5AF] text-[#081214] font-semibold'
                    : 'bg-white/[0.06] text-stone-300 hover:bg-white/10'
                }`}
              >
                {d === 'all' ? 'All Departments' : d}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer, ref, phone..."
                className={`w-full pl-8 pr-3 ${inputCls}`}
              />
            </div>

            <button
              type="button"
              onClick={() => setIncludeSettled((v) => !v)}
              className={`rounded-lg border px-3 py-2 text-xs cursor-pointer ${
                includeSettled ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' : 'border-white/15 text-stone-300'
              }`}
            >
              {includeSettled ? 'Showing Settled + Due' : 'Include Settled / Pending Price'}
            </button>

            <div className="grid grid-cols-2 rounded-lg bg-white/[0.06] p-1 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('customers')}
                className={`rounded px-2.5 py-1 cursor-pointer ${viewMode === 'customers' ? 'bg-[#C7A6C7] text-[#0B0A0E] font-semibold' : 'text-stone-300'}`}
              >
                <Users className="inline h-3 w-3 mr-1" /> By Customer
              </button>
              <button
                type="button"
                onClick={() => setViewMode('items')}
                className={`rounded px-2.5 py-1 cursor-pointer ${viewMode === 'items' ? 'bg-[#C7A6C7] text-[#0B0A0E] font-semibold' : 'text-stone-300'}`}
              >
                <FileText className="inline h-3 w-3 mr-1" /> All Orders
              </button>
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">{errorMsg}</div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
          {feedback}
        </div>
      )}

      {/* Grouped by Customer View */}
      {data && viewMode === 'customers' && (
        <div className="space-y-3">
          {data.customers.length === 0 ? (
            <div className={`${cardCls} text-center py-8 text-xs text-stone-400`}>
              No outstanding customer balances found.
            </div>
          ) : (
            data.customers.map((cg: BalanceDueCustomerGroup) => {
              const isOpen = expandedKey === cg.customer_key;
              return (
                <div key={cg.customer_key} className={cardCls}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold">
                        {cg.client_name}{' '}
                        {cg.client_phone && <span className="font-mono text-xs text-stone-400">· {cg.client_phone}</span>}
                      </h3>
                      <p className="text-xs text-stone-400 font-mono tabular-nums">
                        {cg.items_count} order(s) · Agreed {cg.total_agreed_rwf.toLocaleString()} RWF · Paid{' '}
                        {cg.total_paid_rwf.toLocaleString()} RWF
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1 font-mono text-sm font-bold text-amber-300 tabular-nums">
                        Due: {cg.total_balance_rwf.toLocaleString()} RWF
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          exportCustomerBalanceStatementPdf({
                            companyName: company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD',
                            preparedBy: user.name,
                            customer: cg,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs hover:bg-white/10 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" /> Statement
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedKey(isOpen ? null : cg.customer_key)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs hover:bg-white/15 cursor-pointer"
                      >
                        {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        Orders
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-4 space-y-2.5 border-t border-white/10 pt-3">
                      {cg.items.map((it) => (
                        <div key={`${it.source_type}:${it.source_id}`} className="rounded-xl border border-white/10 bg-black/25 p-3 text-xs space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-mono font-bold text-[#2EA5AF] mr-2">{it.source_ref}</span>
                              <span className="uppercase text-[10px] rounded bg-white/10 px-1.5 py-0.5 mr-2">{it.department}</span>
                              <span className="font-semibold">{it.service_title}</span>
                              {it.is_overdue && (
                                <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] text-red-300">
                                  <AlertTriangle className="h-3 w-3" /> Overdue
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                              <span>Agreed: {it.agreed_rwf.toLocaleString()}</span>
                              <span className="text-emerald-400">Paid: {it.paid_rwf.toLocaleString()}</span>
                              <span className="font-bold text-amber-300">Bal: {it.balance_rwf.toLocaleString()} RWF</span>
                              {it.chat_id && onOpenChat && (
                                <button
                                  type="button"
                                  onClick={() => onOpenChat(it.chat_id!)}
                                  className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-1 text-[11px] text-sky-300 hover:bg-white/10 cursor-pointer"
                                >
                                  <MessageSquare className="h-3 w-3" /> Chat
                                </button>
                              )}
                              {canRecord && (
                                <button
                                  type="button"
                                  onClick={() => openRecordModal(it)}
                                  className="inline-flex items-center gap-1 rounded bg-[#0E5D2D] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#094722] cursor-pointer"
                                >
                                  <CreditCard className="h-3 w-3" /> Record Payment
                                </button>
                              )}
                            </div>
                          </div>

                          {it.payments.length > 0 && (
                            <div className="space-y-1 border-t border-white/10 pt-2">
                              {it.payments.map((p) => (
                                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-300">
                                  <span className="font-mono">
                                    {p.payment_datetime.replace('T', ' ')} · {p.payment_method.toUpperCase()}{' '}
                                    {p.payment_reference ? `(${p.payment_reference})` : ''} · {p.amount_rwf.toLocaleString()} RWF
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      exportPaymentReceiptPdf({
                                        companyName: company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD',
                                        location: company?.location,
                                        phone: company?.fallback_phone,
                                        payment: p,
                                        totalPaidToDateRwf: it.paid_rwf,
                                        remainingBalanceRwf: it.balance_rwf,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-0.5 text-[10px] hover:bg-white/10 cursor-pointer"
                                  >
                                    <Download className="h-3 w-3" /> Receipt PDF
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Flat All Transactions View */}
      {data && viewMode === 'items' && (
        <div className={cardCls}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                <tr>
                  <th className="py-2 pr-3">Ref</th>
                  <th className="py-2 pr-3">Dept</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Service / Job</th>
                  <th className="py-2 pr-3 text-right">Agreed</th>
                  <th className="py-2 pr-3 text-right">Paid</th>
                  <th className="py-2 pr-3 text-right">Balance Due</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {data.items.map((it) => (
                  <tr key={`${it.source_type}:${it.source_id}`}>
                    <td className="py-2.5 pr-3 font-mono font-bold text-[#2EA5AF]">{it.source_ref}</td>
                    <td className="py-2.5 pr-3 uppercase font-mono text-[11px]">{it.department}</td>
                    <td className="py-2.5 pr-3 font-medium">{it.client_name}</td>
                    <td className="py-2.5 pr-3">{it.service_title}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{it.agreed_rwf.toLocaleString()}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-400">
                      {it.paid_rwf.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-bold text-amber-300">
                      {it.balance_rwf.toLocaleString()} RWF
                    </td>
                    <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      {it.chat_id && onOpenChat && (
                        <button
                          type="button"
                          onClick={() => onOpenChat(it.chat_id!)}
                          className="rounded border border-white/15 px-2 py-1 text-[11px] text-sky-300 hover:bg-white/10 cursor-pointer"
                        >
                          Chat
                        </button>
                      )}
                      {canRecord && (
                        <button
                          type="button"
                          onClick={() => openRecordModal(it)}
                          className="rounded bg-[#0E5D2D] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#094722] cursor-pointer"
                        >
                          Record Payment
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {payItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setPayItem(null)}
        >
          <form
            onSubmit={handleRecordPayment}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl border p-5 space-y-4 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-xs text-emerald-400">{payItem.source_ref}</p>
                <h3 className="font-display text-base font-semibold">Record Payment — {payItem.client_name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPayItem(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-white/10 bg-black/25 p-3 text-xs font-mono space-y-1">
              <div className="flex justify-between">
                <span>Current Agreed Price</span>
                <span>{payItem.agreed_rwf.toLocaleString()} RWF</span>
              </div>
              <div className="flex justify-between">
                <span>Paid So Far</span>
                <span className="text-emerald-400">{payItem.paid_rwf.toLocaleString()} RWF</span>
              </div>
              <div className="flex justify-between font-bold text-amber-300">
                <span>Current Balance</span>
                <span>{payItem.balance_rwf.toLocaleString()} RWF</span>
              </div>
            </div>

            {(payItem.payment_status === 'price_pending' || payItem.agreed_rwf === 0 || user.role === 'manager') && (
              <div>
                <label className="block text-xs font-semibold mb-1">Set / Confirm Agreed Total Price (RWF)</label>
                <input
                  type="number"
                  min={0}
                  value={agreedOverride}
                  onChange={(e) => setAgreedOverride(e.target.value)}
                  className={`w-full font-mono ${inputCls}`}
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Payment Amount Collected Today (RWF) *</label>
              <input
                type="number"
                min={0}
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className={`w-full font-mono ${inputCls}`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as 'cash' | 'momo' | 'airtel' | 'bank')}
                  className={`w-full ${inputCls}`}
                >
                  <option value="cash">Cash</option>
                  <option value="momo">MTN MoMo</option>
                  <option value="airtel">Airtel Money</option>
                  <option value="bank">Bank Transfer</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Reference Code</label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="MoMo / Receipt ref"
                  className={`w-full font-mono ${inputCls}`}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Collection Notes</label>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Installment / full settlement..."
                className={`w-full ${inputCls}`}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayItem(null)}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#0E5D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Recording...' : 'Save Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
