import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  CreditCard,
  Plus,
  Search,
  UserCheck,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  Contractor,
  ContractorCategory,
  OtherServiceTransaction,
  UserProfile,
} from '../types';

interface ClientOption {
  id: string;
  name: string;
  phone: string | null;
}

interface OtherServicesPanelProps {
  user: UserProfile;
  darkMode?: boolean;
  canCreate?: boolean;
  canRecordPayment?: boolean;
}

const PAYMENT_METHODS: Array<{ id: 'cash' | 'momo' | 'airtel' | 'bank'; label: string }> = [
  { id: 'cash', label: 'Cash' },
  { id: 'momo', label: 'MTN MoMo' },
  { id: 'airtel', label: 'Airtel Money' },
  { id: 'bank', label: 'Bank Transfer' },
];

export const OtherServicesPanel: React.FC<OtherServicesPanelProps> = ({
  user,
  darkMode = true,
  canCreate = true,
  canRecordPayment = true,
}) => {
  const [transactions, setTransactions] = useState<OtherServiceTransaction[]>([]);
  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [categories, setCategories] = useState<ContractorCategory[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [kigaliToday, setKigaliToday] = useState(() => new Date().toISOString().slice(0, 10));

  const [dateFilter, setDateFilter] = useState('');
  const [contractorFilter, setContractorFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [isExpenseOnly, setIsExpenseOnly] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [serviceDescription, setServiceDescription] = useState('');
  const [contractorType, setContractorType] = useState<'registered' | 'unregistered'>('registered');
  const [contractorId, setContractorId] = useState('');
  const [contractorName, setContractorName] = useState('');
  const [contractorPhone, setContractorPhone] = useState('');
  const [contractorSpecialization, setContractorSpecialization] = useState('');

  const [agreedCustomerRwf, setAgreedCustomerRwf] = useState('0');
  const [customerPaidRwf, setCustomerPaidRwf] = useState('0');
  const [customerPaymentMethod, setCustomerPaymentMethod] = useState<'cash' | 'momo' | 'airtel' | 'bank'>('cash');
  const [customerPaymentRef, setCustomerPaymentRef] = useState('');

  const [agreedContractorFeeRwf, setAgreedContractorFeeRwf] = useState('0');
  const [contractorPaidRwf, setContractorPaidRwf] = useState('0');
  const [contractorPaymentMethod, setContractorPaymentMethod] = useState<'cash' | 'momo' | 'airtel' | 'bank'>('momo');
  const [contractorPaymentRef, setContractorPaymentRef] = useState('');

  const [otherExpensesRwf, setOtherExpensesRwf] = useState('0');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Convert unregistered contractor modal
  const [convertTarget, setConvertTarget] = useState<OtherServiceTransaction | null>(null);
  const [convName, setConvName] = useState('');
  const [convPhone, setConvPhone] = useState('');
  const [convSpec, setConvSpec] = useState('');
  const [convServices, setConvServices] = useState('');
  const [convCategoryId, setConvCategoryId] = useState('');

  // Quick payment modals (Customer payment or Contractor payout)
  const [custPayTarget, setCustPayTarget] = useState<OtherServiceTransaction | null>(null);
  const [ctrPayTarget, setCtrPayTarget] = useState<OtherServiceTransaction | null>(null);
  const [modalAmount, setModalAmount] = useState('');
  const [modalMethod, setModalMethod] = useState<'cash' | 'momo' | 'airtel' | 'bank'>('momo');
  const [modalRef, setModalRef] = useState('');
  const [modalNotes, setModalNotes] = useState('');
  const [modalSaving, setModalSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (dateFilter) qs.set('date', dateFilter);
      if (contractorFilter) qs.set('contractorId', contractorFilter);
      if (searchQuery.trim()) qs.set('search', searchQuery.trim());

      const [txRes, ctrRes, catRes, clRes] = await Promise.all([
        apiRequest<{ transactions: OtherServiceTransaction[]; kigaliToday: string }>(
          `/api/other-services?${qs.toString()}`
        ),
        apiRequest<{ contractors: Contractor[] }>('/api/contractors?activeOnly=1'),
        apiRequest<{ categories: ContractorCategory[] }>('/api/contractor-categories'),
        apiRequest<{ clients: ClientOption[] }>('/api/clients'),
      ]);
      setTransactions(txRes.transactions || []);
      if (txRes.kigaliToday) {
        setKigaliToday(txRes.kigaliToday);
      }
      setContractors(ctrRes.contractors || []);
      setCategories(catRes.categories || []);
      setClients(clRes.clients || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load Other Services ledger.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData().catch(() => {});
  }, [dateFilter, contractorFilter, searchQuery]);

  // Live financial preview calculations
  const custAgreedNum = isExpenseOnly ? 0 : Math.max(0, Math.round(Number(agreedCustomerRwf || 0)));
  const custPaidNum = isExpenseOnly ? 0 : Math.max(0, Math.round(Number(customerPaidRwf || 0)));
  const custBalanceNum = Math.max(0, custAgreedNum - custPaidNum);

  const ctrFeeNum = Math.max(0, Math.round(Number(agreedContractorFeeRwf || 0)));
  const ctrPaidNum = Math.max(0, Math.round(Number(contractorPaidRwf || 0)));
  const ctrBalanceNum = Math.max(0, ctrFeeNum - ctrPaidNum);
  const otherExpNum = Math.max(0, Math.round(Number(otherExpensesRwf || 0)));

  const expectedMarginRwf = custAgreedNum - ctrFeeNum;
  const netCashContributionRwf = custPaidNum - ctrPaidNum - otherExpNum;

  const summary = useMemo(() => {
    const active = transactions.filter((t) => t.is_reversed !== 1);
    return {
      count: active.length,
      custAgreed: active.reduce((s, t) => s + Number(t.agreed_customer_rwf || 0), 0),
      custPaid: active.reduce((s, t) => s + Number(t.customer_paid_rwf || 0), 0),
      custBal: active.reduce((s, t) => s + Number(t.customer_balance_rwf || 0), 0),
      ctrFees: active.reduce((s, t) => s + Number(t.agreed_contractor_fee_rwf || 0), 0),
      ctrPaid: active.reduce((s, t) => s + Number(t.contractor_paid_rwf || 0), 0),
      ctrPayable: active.reduce((s, t) => s + Number(t.contractor_balance_rwf || 0), 0),
      otherExp: active.reduce((s, t) => s + Number(t.other_expenses_rwf || 0), 0),
      netCash: active.reduce((s, t) => s + Number(t.net_cash_contribution_rwf || 0), 0),
    };
  }, [transactions]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);

    if (serviceDescription.trim().length < 2) {
      setErrorMsg('Please enter the service or subcontract description.');
      return;
    }
    if (contractorType === 'registered' && !contractorId) {
      setErrorMsg('Please select a Registered Contractor or switch to Unregistered.');
      return;
    }
    if (contractorType === 'unregistered' && !isExpenseOnly && contractorName.trim().length < 2) {
      setErrorMsg('Please enter the external / unregistered contractor name.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ transaction: OtherServiceTransaction }>('/api/other-services', {
        method: 'POST',
        body: JSON.stringify({
          workDate: workDate || kigaliToday,
          clientId: isExpenseOnly ? undefined : clientId || undefined,
          clientName: isExpenseOnly ? undefined : clientName.trim() || undefined,
          clientPhone: isExpenseOnly ? undefined : clientPhone.trim() || undefined,
          serviceDescription: serviceDescription.trim(),
          isExpenseOnly,
          contractorType,
          contractorId: contractorType === 'registered' ? contractorId : undefined,
          contractorName: contractorType === 'unregistered' ? contractorName.trim() : undefined,
          contractorPhone: contractorType === 'unregistered' ? contractorPhone.trim() || undefined : undefined,
          contractorSpecialization:
            contractorType === 'unregistered' ? contractorSpecialization.trim() || undefined : undefined,
          agreedCustomerRwf: custAgreedNum,
          customerPaidRwf: custPaidNum,
          customerPaymentMethod,
          customerPaymentRef: customerPaymentRef.trim() || undefined,
          agreedContractorFeeRwf: ctrFeeNum,
          contractorPaidRwf: ctrPaidNum,
          contractorPaymentMethod,
          contractorPaymentRef: contractorPaymentRef.trim() || undefined,
          otherExpensesRwf: otherExpNum,
          notes: notes.trim() || undefined,
        }),
      });
      setFeedback(`Recorded ${res.transaction.tx_ref} (${res.transaction.service_description}).`);
      setShowForm(false);
      setServiceDescription('');
      setAgreedCustomerRwf('0');
      setCustomerPaidRwf('0');
      setCustomerPaymentRef('');
      setAgreedContractorFeeRwf('0');
      setContractorPaidRwf('0');
      setContractorPaymentRef('');
      setOtherExpensesRwf('0');
      setNotes('');
      setContractorName('');
      setContractorPhone('');
      setContractorSpecialization('');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save Other Services transaction.');
    } finally {
      setSaving(false);
    }
  };

  const handleConvertContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertTarget) return;
    setModalSaving(true);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/other-services/${convertTarget.id}/convert-contractor`, {
        method: 'POST',
        body: JSON.stringify({
          name: convName.trim(),
          phone: convPhone.trim(),
          specialization: convSpec.trim(),
          servicesProvided: convServices.trim(),
          categoryId: convCategoryId || undefined,
        }),
      });
      setFeedback(`Converted "${convName.trim()}" into a Registered Contractor.`);
      setConvertTarget(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not convert contractor.');
    } finally {
      setModalSaving(false);
    }
  };

  const handleCustomerPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custPayTarget) return;
    setModalSaving(true);
    setErrorMsg(null);
    try {
      await apiRequest('/api/customer-payments', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'other_service',
          sourceId: custPayTarget.id,
          amountRwf: Math.max(0, Math.round(Number(modalAmount || 0))),
          paymentMethod: modalMethod,
          paymentReference: modalRef.trim() || undefined,
          notes: modalNotes.trim() || undefined,
        }),
      });
      setFeedback(`Recorded customer payment on ${custPayTarget.tx_ref}.`);
      setCustPayTarget(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record customer payment.');
    } finally {
      setModalSaving(false);
    }
  };

  const handleContractorPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctrPayTarget) return;
    setModalSaving(true);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/contractor-payables/${ctrPayTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          amountRwf: Math.max(0, Math.round(Number(modalAmount || 0))),
          paymentMethod: modalMethod,
          paymentReference: modalRef.trim() || undefined,
          notes: modalNotes.trim() || undefined,
        }),
      });
      setFeedback(`Recorded contractor payout to ${ctrPayTarget.contractor_name}.`);
      setCtrPayTarget(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record contractor payout.');
    } finally {
      setModalSaving(false);
    }
  };

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#14161B] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-sm';
  const subCls = darkMode
    ? 'rounded-xl border border-white/10 bg-[#0D0F13] p-3.5'
    : 'rounded-xl border border-stone-200 bg-stone-50 p-3.5';
  const inputCls = darkMode
    ? 'w-full rounded-lg border border-white/15 bg-[#0A0C10] px-3 py-2 text-xs text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
    : 'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-[#111315] focus:border-[#0E5D2D] focus:outline-none';
  const labelCls = `block text-[11px] font-semibold uppercase tracking-wide mb-1 ${
    darkMode ? 'text-stone-300' : 'text-stone-600'
  }`;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className={`flex flex-wrap items-center justify-between gap-4 ${cardCls}`}>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Wrench className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold">Other Services &amp; Outsourced Operations</h2>
            <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
              Track subcontracted work, customer fees vs contractor payouts, and operational expenses separately from Studio &amp; Design.
            </p>
          </div>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E5D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            {showForm ? 'Close Form' : 'Record Other Service'}
          </button>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">
          {errorMsg}
        </div>
      )}
      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className={subCls}>
          <p className="text-[11px] text-stone-400">Transactions</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums">{summary.count}</p>
        </div>
        <div className={subCls}>
          <p className="text-[11px] text-stone-400">Customer Paid</p>
          <p className="mt-1 font-mono text-lg font-bold text-emerald-400 tabular-nums">
            {summary.custPaid.toLocaleString()} RWF
          </p>
          <p className="text-[10px] font-mono text-stone-400">
            Bal Due: {summary.custBal.toLocaleString()} RWF
          </p>
        </div>
        <div className={subCls}>
          <p className="text-[11px] text-stone-400">Contractor Fees</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums">
            {summary.ctrFees.toLocaleString()} RWF
          </p>
          <p className="text-[10px] font-mono text-stone-400">
            Paid: {summary.ctrPaid.toLocaleString()} RWF
          </p>
        </div>
        <div className={subCls}>
          <p className="text-[11px] text-stone-400">Contractor Payable</p>
          <p className="mt-1 font-mono text-lg font-bold text-amber-400 tabular-nums">
            {summary.ctrPayable.toLocaleString()} RWF
          </p>
        </div>
        <div className={subCls}>
          <p className="text-[11px] text-stone-400">Other Expenses</p>
          <p className="mt-1 font-mono text-lg font-bold text-rose-400 tabular-nums">
            {summary.otherExp.toLocaleString()} RWF
          </p>
        </div>
        <div className={subCls}>
          <p className="text-[11px] text-stone-400">Net Cash Contribution</p>
          <p
            className={`mt-1 font-mono text-lg font-bold tabular-nums ${
              summary.netCash >= 0 ? 'text-[#2EA5AF]' : 'text-red-400'
            }`}
          >
            {summary.netCash.toLocaleString()} RWF
          </p>
        </div>
      </div>

      {/* Create Form */}
      {showForm && canCreate && (
        <form onSubmit={handleCreate} className={`${cardCls} space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <h3 className="font-display text-base font-semibold">Record Other Service / Subcontract</h3>
            <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={isExpenseOnly}
                onChange={(e) => setIsExpenseOnly(e.target.checked)}
                className="rounded border-stone-500"
              />
              Expense-Only / Internal Subcontract (No Customer Billing)
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label htmlFor="oth-work-date" className={labelCls}>
                Work Date (Africa/Kigali)
              </label>
              <input
                id="oth-work-date"
                type="date"
                value={workDate}
                disabled={user.role === 'receptionist'}
                onChange={(e) => setWorkDate(e.target.value)}
                className={`${inputCls} font-mono disabled:opacity-60`}
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="oth-service-desc" className={labelCls}>
                Service / Work Description *
              </label>
              <input
                id="oth-service-desc"
                type="text"
                required
                value={serviceDescription}
                onChange={(e) => setServiceDescription(e.target.value)}
                placeholder="e.g. Custom wooden framing, metal banner stand welding, drone rental..."
                className={inputCls}
              />
            </div>
          </div>

          {/* Optional Customer Block */}
          {!isExpenseOnly && (
            <div className={`${subCls} space-y-3`}>
              <p className="text-xs font-semibold text-emerald-400">Customer Billing (Optional Walk-In or Account)</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label htmlFor="oth-client-sel" className={labelCls}>
                    Select Customer Account
                  </label>
                  <select
                    id="oth-client-sel"
                    value={clientId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setClientId(cid);
                      const found = clients.find((c) => c.id === cid);
                      if (found) {
                        setClientName(found.name);
                        setClientPhone(found.phone || '');
                      }
                    }}
                    className={inputCls}
                  >
                    <option value="">Walk-In / One-Off Customer</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.phone ? `(${c.phone})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="oth-client-name" className={labelCls}>
                    Customer Name
                  </label>
                  <input
                    id="oth-client-name"
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Customer full name"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="oth-client-phone" className={labelCls}>
                    Customer Phone
                  </label>
                  <input
                    id="oth-client-phone"
                    type="tel"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="+250..."
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
                <div>
                  <label htmlFor="oth-cust-agreed" className={labelCls}>
                    Customer Agreed (RWF)
                  </label>
                  <input
                    id="oth-cust-agreed"
                    type="number"
                    min={0}
                    value={agreedCustomerRwf}
                    onChange={(e) => setAgreedCustomerRwf(e.target.value)}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label htmlFor="oth-cust-paid" className={labelCls}>
                    Customer Paid Now (RWF)
                  </label>
                  <input
                    id="oth-cust-paid"
                    type="number"
                    min={0}
                    value={customerPaidRwf}
                    onChange={(e) => setCustomerPaidRwf(e.target.value)}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <span className={labelCls}>Customer Balance</span>
                  <div className="flex h-[34px] items-center rounded-lg border border-white/10 px-3 font-mono text-xs font-semibold tabular-nums text-amber-300">
                    {custBalanceNum.toLocaleString()} RWF
                  </div>
                </div>
                <div>
                  <label htmlFor="oth-cust-method" className={labelCls}>
                    Customer Pay Method
                  </label>
                  <select
                    id="oth-cust-method"
                    value={customerPaymentMethod}
                    onChange={(e) =>
                      setCustomerPaymentMethod(e.target.value as 'cash' | 'momo' | 'airtel' | 'bank')
                    }
                    className={inputCls}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="oth-cust-ref" className={labelCls}>
                    Customer Pay Ref
                  </label>
                  <input
                    id="oth-cust-ref"
                    type="text"
                    value={customerPaymentRef}
                    onChange={(e) => setCustomerPaymentRef(e.target.value)}
                    placeholder="MoMo / Cash ref"
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Contractor Selection & Payout Block */}
          <div className={`${subCls} space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#C7A6C7]">Contractor / Service Provider</p>
              <div className="flex gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setContractorType('registered')}
                  className={`rounded-lg border px-2.5 py-1 cursor-pointer ${
                    contractorType === 'registered'
                      ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300 font-semibold'
                      : 'border-white/10 text-stone-400'
                  }`}
                >
                  Registered Contractor
                </button>
                <button
                  type="button"
                  onClick={() => setContractorType('unregistered')}
                  className={`rounded-lg border px-2.5 py-1 cursor-pointer ${
                    contractorType === 'unregistered'
                      ? 'border-amber-500 bg-amber-500/20 text-amber-300 font-semibold'
                      : 'border-white/10 text-stone-400'
                  }`}
                >
                  Unregistered / One-Off
                </button>
              </div>
            </div>

            {contractorType === 'registered' ? (
              <div>
                <label htmlFor="oth-reg-ctr" className={labelCls}>
                  Select Active Registered Contractor *
                </label>
                <select
                  id="oth-reg-ctr"
                  value={contractorId}
                  onChange={(e) => setContractorId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select Registered Contractor ({contractors.length})...</option>
                  {contractors.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.specialization} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label htmlFor="oth-unreg-name" className={labelCls}>
                    Contractor / Vendor Name *
                  </label>
                  <input
                    id="oth-unreg-name"
                    type="text"
                    value={contractorName}
                    onChange={(e) => setContractorName(e.target.value)}
                    placeholder="e.g. Jean Paul Carpentry"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="oth-unreg-phone" className={labelCls}>
                    Phone
                  </label>
                  <input
                    id="oth-unreg-phone"
                    type="tel"
                    value={contractorPhone}
                    onChange={(e) => setContractorPhone(e.target.value)}
                    placeholder="+250..."
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="oth-unreg-spec" className={labelCls}>
                    Specialization
                  </label>
                  <input
                    id="oth-unreg-spec"
                    type="text"
                    value={contractorSpecialization}
                    onChange={(e) => setContractorSpecialization(e.target.value)}
                    placeholder="e.g. Welding / Framing"
                    className={inputCls}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
              <div>
                <label htmlFor="oth-ctr-fee" className={labelCls}>
                  Contractor Fee (RWF)
                </label>
                <input
                  id="oth-ctr-fee"
                  type="number"
                  min={0}
                  value={agreedContractorFeeRwf}
                  onChange={(e) => setAgreedContractorFeeRwf(e.target.value)}
                  className={`${inputCls} font-mono tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="oth-ctr-paid" className={labelCls}>
                  Paid to Contractor
                </label>
                <input
                  id="oth-ctr-paid"
                  type="number"
                  min={0}
                  value={contractorPaidRwf}
                  onChange={(e) => setContractorPaidRwf(e.target.value)}
                  className={`${inputCls} font-mono tabular-nums`}
                />
              </div>
              <div>
                <span className={labelCls}>Payable Balance</span>
                <div className="flex h-[34px] items-center rounded-lg border border-white/10 px-3 font-mono text-xs font-semibold tabular-nums text-amber-300">
                  {ctrBalanceNum.toLocaleString()} RWF
                </div>
              </div>
              <div>
                <label htmlFor="oth-ctr-method" className={labelCls}>
                  Payout Method
                </label>
                <select
                  id="oth-ctr-method"
                  value={contractorPaymentMethod}
                  onChange={(e) =>
                    setContractorPaymentMethod(e.target.value as 'cash' | 'momo' | 'airtel' | 'bank')
                  }
                  className={inputCls}
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="oth-ctr-ref" className={labelCls}>
                  Payout Reference
                </label>
                <input
                  id="oth-ctr-ref"
                  type="text"
                  value={contractorPaymentRef}
                  onChange={(e) => setContractorPaymentRef(e.target.value)}
                  placeholder="MoMo / Receipt #"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label htmlFor="oth-other-exp" className={labelCls}>
                  Other Expenses (RWF)
                </label>
                <input
                  id="oth-other-exp"
                  type="number"
                  min={0}
                  value={otherExpensesRwf}
                  onChange={(e) => setOtherExpensesRwf(e.target.value)}
                  className={`${inputCls} font-mono tabular-nums`}
                />
              </div>
            </div>
          </div>

          {/* Live Margin & Cash Contribution Preview */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className={`rounded-xl border p-3.5 ${expectedMarginRwf >= 0 ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-red-500/30 bg-red-500/10'}`}>
              <p className="text-[11px] uppercase tracking-wide text-stone-300">
                Expected Margin Preview (Customer Agreed − Contractor Fee)
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                {expectedMarginRwf.toLocaleString()} RWF
              </p>
            </div>
            <div className={`rounded-xl border p-3.5 ${netCashContributionRwf >= 0 ? 'border-[#2EA5AF]/35 bg-[#2EA5AF]/10' : 'border-rose-500/35 bg-rose-500/10'}`}>
              <p className="text-[11px] uppercase tracking-wide text-stone-300">
                Net Cash Contribution Preview (Customer Paid − Contractor Paid − Other Expenses)
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                {netCashContributionRwf.toLocaleString()} RWF
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-4 items-end">
            <div className="md:col-span-3">
              <label htmlFor="oth-notes" className={labelCls}>
                Internal Notes
              </label>
              <input
                id="oth-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Delivery terms, material specs, or vendor remarks..."
                className={inputCls}
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#0E5D2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Other Service'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar & Ledger Table */}
      <div className={cardCls}>
        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search OTH ref, service, customer, contractor..."
              className={`${inputCls} pl-8`}
            />
          </div>
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="rounded-lg border border-white/15 bg-[#0A0C10] px-2.5 py-2 font-mono text-xs text-white"
            title="Filter by Work Date"
          />
          <select
            value={contractorFilter}
            onChange={(e) => setContractorFilter(e.target.value)}
            className="rounded-lg border border-white/15 bg-[#0A0C10] px-2.5 py-2 text-xs text-white"
          >
            <option value="">All Contractors</option>
            {contractors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {(dateFilter || contractorFilter || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setDateFilter('');
                setContractorFilter('');
                setSearchQuery('');
              }}
              className="rounded-lg border border-white/15 px-3 py-2 text-xs text-stone-300 hover:bg-white/10 cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        {loading && transactions.length === 0 ? (
          <p className="text-xs text-stone-400">Loading Other Services ledger...</p>
        ) : transactions.length === 0 ? (
          <p className="text-xs text-stone-400">No Other Services transactions found for the current filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                <tr>
                  <th className="py-2 pr-3">Ref / Date</th>
                  <th className="py-2 pr-3">Service &amp; Customer</th>
                  <th className="py-2 pr-3">Contractor</th>
                  <th className="py-2 pr-3 text-right">Customer (Paid/Agr)</th>
                  <th className="py-2 pr-3 text-right">Contractor (Paid/Fee)</th>
                  <th className="py-2 pr-3 text-right">Exp / Net Cash</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {transactions.map((t) => (
                  <tr key={t.id} className={t.is_reversed === 1 ? 'opacity-50 line-through' : ''}>
                    <td className="py-2.5 pr-3 align-top">
                      <p className="font-mono font-semibold text-emerald-400">{t.tx_ref}</p>
                      <p className="font-mono text-[11px] text-stone-400">{t.work_date}</p>
                    </td>
                    <td className="py-2.5 pr-3 align-top">
                      <p className="font-medium">{t.service_description}</p>
                      <p className="text-[11px] text-stone-400">
                        {t.is_expense_only === 1
                          ? 'Internal / Expense-Only'
                          : `${t.client_name || 'Walk-In Customer'}${t.client_phone ? ` · ${t.client_phone}` : ''}`}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium">{t.contractor_name}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            t.contractor_type === 'registered'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {t.contractor_type === 'registered' ? 'Registered' : 'One-Off'}
                        </span>
                      </div>
                      {t.contractor_specialization && (
                        <p className="text-[11px] text-stone-400">{t.contractor_specialization}</p>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right align-top font-mono tabular-nums">
                      {t.is_expense_only === 1 ? (
                        <span className="text-stone-500">—</span>
                      ) : (
                        <>
                          <p>
                            {t.customer_paid_rwf.toLocaleString()} / {t.agreed_customer_rwf.toLocaleString()}
                          </p>
                          {t.customer_balance_rwf > 0 && (
                            <p className="text-[11px] text-amber-400">
                              Due: {t.customer_balance_rwf.toLocaleString()} RWF
                            </p>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right align-top font-mono tabular-nums">
                      <p>
                        {t.contractor_paid_rwf.toLocaleString()} / {t.agreed_contractor_fee_rwf.toLocaleString()}
                      </p>
                      {t.contractor_balance_rwf > 0 && (
                        <p className="text-[11px] text-amber-400">
                          Payable: {t.contractor_balance_rwf.toLocaleString()} RWF
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right align-top font-mono tabular-nums">
                      <p className="text-[11px] text-stone-400">Exp: {t.other_expenses_rwf.toLocaleString()}</p>
                      <p className={t.net_cash_contribution_rwf >= 0 ? 'text-[#2EA5AF] font-semibold' : 'text-red-400 font-semibold'}>
                        Net: {t.net_cash_contribution_rwf.toLocaleString()} RWF
                      </p>
                    </td>
                    <td className="py-2.5 text-right align-top">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {canRecordPayment && t.is_expense_only === 0 && t.customer_balance_rwf > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setCustPayTarget(t);
                              setModalAmount(String(t.customer_balance_rwf));
                              setModalMethod('momo');
                              setModalRef('');
                              setModalNotes('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                          >
                            <CreditCard className="h-3 w-3" /> Collect Cust.
                          </button>
                        )}
                        {canRecordPayment && t.contractor_balance_rwf > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setCtrPayTarget(t);
                              setModalAmount(String(t.contractor_balance_rwf));
                              setModalMethod('momo');
                              setModalRef('');
                              setModalNotes('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                          >
                            <Briefcase className="h-3 w-3" /> Pay Ctr.
                          </button>
                        )}
                        {user.role === 'manager' && t.contractor_type === 'unregistered' && !t.contractor_id && (
                          <button
                            type="button"
                            onClick={() => {
                              setConvertTarget(t);
                              setConvName(t.contractor_name);
                              setConvPhone(t.contractor_phone || '');
                              setConvSpec(t.contractor_specialization || 'General Subcontractor');
                              setConvServices(t.service_description);
                              setConvCategoryId(categories[0]?.id || '');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#C7A6C7]/40 bg-[#C7A6C7]/15 px-2 py-1 text-[11px] font-semibold text-[#C7A6C7] hover:bg-[#C7A6C7]/25 cursor-pointer"
                          >
                            <UserPlus className="h-3 w-3" /> Convert
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Convert Unregistered Contractor Modal */}
      {convertTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setConvertTarget(null)}
        >
          <form
            onSubmit={handleConvertContractor}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-3 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#C7A6C7]" />
                <h3 className="font-display text-sm font-semibold">Convert to Registered Contractor</h3>
              </div>
              <button type="button" onClick={() => setConvertTarget(null)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className={labelCls}>Contractor Name *</label>
              <input type="text" required value={convName} onChange={(e) => setConvName(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Phone *</label>
              <input type="text" required value={convPhone} onChange={(e) => setConvPhone(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Category</label>
              <select value={convCategoryId} onChange={(e) => setConvCategoryId(e.target.value)} className={inputCls}>
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Specialization *</label>
              <input type="text" required value={convSpec} onChange={(e) => setConvSpec(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Services Provided *</label>
              <input type="text" required value={convServices} onChange={(e) => setConvServices(e.target.value)} className={inputCls} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setConvertTarget(null)} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={modalSaving} className="rounded-lg bg-[#0E5D2D] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer">
                {modalSaving ? 'Converting...' : 'Save Registered Contractor'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer Payment or Contractor Payout Modal */}
      {(custPayTarget || ctrPayTarget) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            setCustPayTarget(null);
            setCtrPayTarget(null);
          }}
        >
          <form
            onSubmit={custPayTarget ? handleCustomerPayment : handleContractorPayout}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-3 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div>
                <p className="font-mono text-xs text-emerald-400">
                  {(custPayTarget || ctrPayTarget)?.tx_ref}
                </p>
                <h3 className="font-display text-sm font-semibold">
                  {custPayTarget
                    ? `Record Customer Payment (${custPayTarget.client_name || 'Customer'})`
                    : `Pay Contractor (${ctrPayTarget?.contractor_name})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCustPayTarget(null);
                  setCtrPayTarget(null);
                }}
                className="cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className={labelCls}>Amount (RWF) *</label>
              <input
                type="number"
                required
                min={1}
                value={modalAmount}
                onChange={(e) => setModalAmount(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className={labelCls}>Payment Method</label>
              <select
                value={modalMethod}
                onChange={(e) => setModalMethod(e.target.value as 'cash' | 'momo' | 'airtel' | 'bank')}
                className={inputCls}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelCls}>Transaction / MoMo Reference</label>
              <input
                type="text"
                value={modalRef}
                onChange={(e) => setModalRef(e.target.value)}
                placeholder="Optional reference..."
                className={`${inputCls} font-mono`}
              />
            </div>

            <div>
              <label className={labelCls}>Notes</label>
              <input
                type="text"
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="Optional payment note..."
                className={inputCls}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setCustPayTarget(null);
                  setCtrPayTarget(null);
                }}
                className="rounded-lg border border-white/15 px-3 py-1.5 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modalSaving}
                className="rounded-lg bg-[#0E5D2D] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {modalSaving ? 'Saving...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
