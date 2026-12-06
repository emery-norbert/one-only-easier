import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  Download,
  Edit3,
  FolderKanban,
  History,
  Plus,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { exportContractorHistoryPdf } from '../lib/pdfExport';
import type {
  CompanyInfo,
  Contractor,
  ContractorCategory,
  ContractorPayment,
  OtherServiceTransaction,
  UserProfile,
} from '../types';

interface ContractorsPanelProps {
  user: UserProfile;
  company: CompanyInfo | null;
  darkMode?: boolean;
  canRecordPayment?: boolean;
}

interface ContractorHistoryResponse {
  contractor: Contractor;
  summary: {
    totalTransactions: number;
    totalAgreedFeeRwf: number;
    totalPaidRwf: number;
    totalBalancePayableRwf: number;
    totalCustomerAgreedRwf: number;
    totalCustomerPaidRwf: number;
  };
  transactions: OtherServiceTransaction[];
  payments: ContractorPayment[];
}

export const ContractorsPanel: React.FC<ContractorsPanelProps> = ({
  user,
  company,
  darkMode = true,
  canRecordPayment = true,
}) => {
  const [subTab, setSubTab] = useState<'directory' | 'payables' | 'categories'>('directory');
  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [categories, setCategories] = useState<ContractorCategory[]>([]);
  const [payables, setPayables] = useState<OtherServiceTransaction[]>([]);
  const [totalPayableRwf, setTotalPayableRwf] = useState(0);
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create / Edit Contractor Modal
  const [editingContractor, setEditingContractor] = useState<Contractor | null>(null);
  const [showContractorModal, setShowContractorModal] = useState(false);
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cAltContact, setCAltContact] = useState('');
  const [cCategoryId, setCCategoryId] = useState('');
  const [cSpec, setCSpec] = useState('');
  const [cServices, setCServices] = useState('');
  const [cLocation, setCLocation] = useState('');
  const [cArrangement, setCArrangement] = useState('');
  const [cNotes, setCNotes] = useState('');
  const [savingContractor, setSavingContractor] = useState(false);

  // Contractor History Modal
  const [historyData, setHistoryData] = useState<ContractorHistoryResponse | null>(null);
  const [histStartDate, setHistStartDate] = useState('2020-01-01');
  const [histEndDate, setHistEndDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Pay Contractor Modal
  const [payTarget, setPayTarget] = useState<OtherServiceTransaction | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'momo' | 'airtel' | 'bank'>('momo');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [paying, setPaying] = useState(false);

  // Category Form
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  const loadAll = async () => {
    try {
      const [cRes, catRes, pRes] = await Promise.all([
        apiRequest<{ contractors: Contractor[] }>('/api/contractors'),
        apiRequest<{ categories: ContractorCategory[] }>('/api/contractor-categories'),
        apiRequest<{ payables: OtherServiceTransaction[]; totalPayableRwf: number }>('/api/contractor-payables'),
      ]);
      setContractors(cRes.contractors || []);
      setCategories(catRes.categories || []);
      setPayables(pRes.payables || []);
      setTotalPayableRwf(Number(pRes.totalPayableRwf || 0));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load Contractors data.');
    }
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, []);

  const openNewContractor = () => {
    setEditingContractor(null);
    setCName('');
    setCPhone('');
    setCAltContact('');
    setCCategoryId(categories[0]?.id || '');
    setCSpec('');
    setCServices('');
    setCLocation('');
    setCArrangement('');
    setCNotes('');
    setShowContractorModal(true);
  };

  const openEditContractor = (c: Contractor) => {
    setEditingContractor(c);
    setCName(c.name);
    setCPhone(c.phone);
    setCAltContact(c.alt_contact || '');
    setCCategoryId(c.category_id || '');
    setCSpec(c.specialization);
    setCServices(c.services_provided);
    setCLocation(c.location || '');
    setCArrangement(c.working_arrangements || '');
    setCNotes(c.notes || '');
    setShowContractorModal(true);
  };

  const handleSaveContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingContractor(true);
    setErrorMsg(null);
    try {
      const payload = {
        name: cName.trim(),
        phone: cPhone.trim(),
        altContact: cAltContact.trim() || undefined,
        categoryId: cCategoryId || undefined,
        specialization: cSpec.trim(),
        servicesProvided: cServices.trim(),
        location: cLocation.trim() || undefined,
        workingArrangements: cArrangement.trim() || undefined,
        notes: cNotes.trim() || undefined,
      };
      if (editingContractor) {
        await apiRequest(`/api/contractors/${editingContractor.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setFeedback(`Updated contractor profile: ${cName.trim()}`);
      } else {
        await apiRequest('/api/contractors', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback(`Registered new contractor: ${cName.trim()}`);
      }
      setShowContractorModal(false);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save contractor.');
    } finally {
      setSavingContractor(false);
    }
  };

  const handleToggleActive = async (c: Contractor) => {
    setErrorMsg(null);
    try {
      await apiRequest(`/api/contractors/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: c.is_active !== 1 }),
      });
      setFeedback(`${c.name} is now ${c.is_active === 1 ? 'archived' : 'active'}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update contractor status.');
    }
  };

  const loadHistory = async (contractorId: string, sDate = histStartDate, eDate = histEndDate) => {
    setErrorMsg(null);
    try {
      const res = await apiRequest<ContractorHistoryResponse>(
        `/api/contractors/${contractorId}/history?startDate=${encodeURIComponent(sDate)}&endDate=${encodeURIComponent(eDate)}`
      );
      setHistoryData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load contractor history.');
    }
  };

  const handlePayContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setPaying(true);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/contractor-payables/${payTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          amountRwf: Math.max(1, Math.round(Number(payAmount || 0))),
          paymentMethod: payMethod,
          paymentReference: payRef.trim() || undefined,
          notes: payNotes.trim() || undefined,
        }),
      });
      setFeedback(`Paid ${Number(payAmount || 0).toLocaleString()} RWF to ${payTarget.contractor_name}.`);
      setPayTarget(null);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to process contractor payout.');
    } finally {
      setPaying(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (catName.trim().length < 2) return;
    setSavingCat(true);
    setErrorMsg(null);
    try {
      await apiRequest('/api/contractor-categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName.trim(), description: catDesc.trim() || undefined }),
      });
      setCatName('');
      setCatDesc('');
      setFeedback('Contractor category added.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create category.');
    } finally {
      setSavingCat(false);
    }
  };

  const filteredContractors = search.trim()
    ? contractors.filter((c) =>
        `${c.name} ${c.specialization} ${c.services_provided} ${c.phone} ${c.category_name || ''}`
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      )
    : contractors;

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#14161B] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-sm';
  const subCls = darkMode
    ? 'rounded-xl border border-white/10 bg-[#0D0F13] p-4'
    : 'rounded-xl border border-stone-200 bg-stone-50 p-4';
  const inputCls = darkMode
    ? 'w-full rounded-lg border border-white/15 bg-[#0A0C10] px-3 py-2 text-xs text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
    : 'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-[#111315] focus:border-[#0E5D2D] focus:outline-none';
  const labelCls = `block text-[11px] font-semibold uppercase tracking-wide mb-1 ${
    darkMode ? 'text-stone-300' : 'text-stone-600'
  }`;

  return (
    <div className="space-y-5">
      {/* Header & Sub-tabs */}
      <div className={`flex flex-wrap items-center justify-between gap-4 ${cardCls}`}>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C7A6C7]/15 text-[#C7A6C7]">
            <Briefcase className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold">Contractors &amp; Service Providers</h2>
            <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
              Directory, full work &amp; payout statements, and separate Contractor Payables ledger.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('directory')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              subTab === 'directory' ? 'bg-[#C7A6C7] text-[#0B0A0E]' : 'border border-white/15 text-stone-300'
            }`}
          >
            Directory ({contractors.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('payables')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              subTab === 'payables' ? 'bg-amber-500 text-black' : 'border border-white/15 text-stone-300'
            }`}
          >
            Contractor Payables ({payables.length})
          </button>
          {user.role === 'manager' && (
            <button
              type="button"
              onClick={() => setSubTab('categories')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                subTab === 'categories' ? 'bg-[#2EA5AF] text-[#081214]' : 'border border-white/15 text-stone-300'
              }`}
            >
              Categories ({categories.length})
            </button>
          )}
          {user.role === 'manager' && subTab === 'directory' && (
            <button
              type="button"
              onClick={openNewContractor}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E5D2D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Contractor
            </button>
          )}
        </div>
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

      {/* SUB-TAB 1: CONTRACTORS DIRECTORY */}
      {subTab === 'directory' && (
        <div className={cardCls}>
          <div className="mb-4 relative max-w-md">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contractor name, specialization, phone..."
              className={`${inputCls} pl-8`}
            />
          </div>

          {filteredContractors.length === 0 ? (
            <p className="text-xs text-stone-400">No contractors registered yet.</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredContractors.map((c) => (
                <div key={c.id} className={`${subCls} space-y-2.5`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-sm font-semibold">{c.name}</h3>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            c.is_active === 1
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-stone-600/30 text-stone-400'
                          }`}
                        >
                          {c.is_active === 1 ? 'Active' : 'Archived'}
                        </span>
                      </div>
                      <p className="text-xs text-[#C7A6C7]">
                        {c.specialization} {c.category_name ? `· ${c.category_name}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => loadHistory(c.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] hover:bg-white/10 cursor-pointer"
                      >
                        <History className="h-3 w-3" /> History
                      </button>
                      {user.role === 'manager' && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditContractor(c)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-[11px] hover:bg-white/10 cursor-pointer"
                            title="Edit Contractor"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(c)}
                            className="rounded-lg border border-white/15 px-2 py-1 text-[11px] hover:bg-white/10 cursor-pointer"
                          >
                            {c.is_active === 1 ? 'Archive' : 'Activate'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-stone-400">
                    Services: <span className="text-stone-200">{c.services_provided}</span>
                  </p>
                  <p className="text-xs font-mono text-stone-400">
                    Phone: {c.phone} {c.location ? `· ${c.location}` : ''}
                  </p>

                  <div className="grid grid-cols-4 gap-2 border-t border-white/10 pt-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <span className="text-stone-400 block">Jobs</span>
                      <span className="font-semibold">{c.total_jobs || 0}</span>
                    </div>
                    <div>
                      <span className="text-stone-400 block">Total Fees</span>
                      <span className="font-semibold">{(c.total_fees_rwf || 0).toLocaleString()}</span>
                    </div>
                    <div>
                      <span className="text-stone-400 block">Paid</span>
                      <span className="font-semibold text-emerald-400">{(c.total_paid_rwf || 0).toLocaleString()}</span>
                    </div>
                    <div>
                      <span className="text-stone-400 block">Payable</span>
                      <span className="font-semibold text-amber-400">{(c.total_payable_rwf || 0).toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: CONTRACTOR PAYABLES LEDGER (Strictly Separate from Customer Balances Due) */}
      {subTab === 'payables' && (
        <div className={cardCls}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-amber-400" />
              <div>
                <h3 className="font-display text-base font-semibold">Unpaid Contractor Payables Ledger</h3>
                <p className="text-xs text-stone-400">
                  Amounts owed by the company to external contractors &amp; service providers (kept separate from Customer Balances Due).
                </p>
              </div>
            </div>
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2 text-right">
              <span className="block text-[10px] uppercase text-amber-300">Total Payables Owed</span>
              <span className="font-mono text-base font-bold text-amber-300 tabular-nums">
                {totalPayableRwf.toLocaleString()} RWF
              </span>
            </div>
          </div>

          {payables.length === 0 ? (
            <p className="text-xs text-emerald-400">All contractor fees are currently settled (0 RWF payable).</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                  <tr>
                    <th className="py-2 pr-3">Ref / Date</th>
                    <th className="py-2 pr-3">Contractor</th>
                    <th className="py-2 pr-3">Service Work</th>
                    <th className="py-2 pr-3 text-right">Fee</th>
                    <th className="py-2 pr-3 text-right">Paid</th>
                    <th className="py-2 pr-3 text-right">Balance Payable</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {payables.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 pr-3 font-mono">
                        <p className="font-semibold">{p.tx_ref}</p>
                        <p className="text-[11px] text-stone-400">{p.work_date}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold">{p.contractor_name}</p>
                        <p className="text-[11px] font-mono text-stone-400">{p.contractor_phone || '—'}</p>
                      </td>
                      <td className="py-2.5 pr-3">{p.service_description}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {p.agreed_contractor_fee_rwf.toLocaleString()} RWF
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-emerald-400 tabular-nums">
                        {p.contractor_paid_rwf.toLocaleString()} RWF
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-bold text-amber-400 tabular-nums">
                        {p.contractor_balance_rwf.toLocaleString()} RWF
                      </td>
                      <td className="py-2.5 text-right">
                        {canRecordPayment && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayTarget(p);
                              setPayAmount(String(p.contractor_balance_rwf));
                              setPayMethod('momo');
                              setPayRef('');
                              setPayNotes('');
                            }}
                            className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-black hover:bg-amber-400 cursor-pointer"
                          >
                            Pay Contractor
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: CATEGORIES (MANAGER) */}
      {subTab === 'categories' && user.role === 'manager' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form onSubmit={handleCreateCategory} className={`lg:col-span-5 ${cardCls} space-y-3`}>
            <h3 className="font-display text-sm font-semibold flex items-center gap-2">
              <FolderKanban className="h-4 w-4 text-[#2EA5AF]" /> Add Contractor Category
            </h3>
            <div>
              <label className={labelCls}>Category Name *</label>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="e.g. Framing & Carpentry, Drone Operators"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Description</label>
              <input
                type="text"
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                placeholder="Scope of outsourced services..."
                className={inputCls}
              />
            </div>
            <button
              type="submit"
              disabled={savingCat}
              className="rounded-lg bg-[#2EA5AF] px-4 py-2 text-xs font-semibold text-[#081214] cursor-pointer disabled:opacity-50"
            >
              {savingCat ? 'Adding...' : 'Create Category'}
            </button>
          </form>

          <div className={`lg:col-span-7 ${cardCls}`}>
            <h3 className="font-display text-sm font-semibold mb-3">Registered Contractor Categories</h3>
            <div className="space-y-2">
              {categories.map((cat) => (
                <div key={cat.id} className={`${subCls} flex items-center justify-between gap-3`}>
                  <div>
                    <p className="text-xs font-semibold">{cat.name}</p>
                    {cat.description && <p className="text-[11px] text-stone-400">{cat.description}</p>}
                  </div>
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    {cat.is_active === 1 ? 'Active' : 'Inactive'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Contractor Modal */}
      {showContractorModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setShowContractorModal(false)}
        >
          <form
            onSubmit={handleSaveContractor}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl border p-5 shadow-2xl space-y-3 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <h3 className="font-display text-base font-semibold">
                {editingContractor ? `Edit ${editingContractor.name}` : 'Register New Contractor'}
              </h3>
              <button type="button" onClick={() => setShowContractorModal(false)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Full Name / Business *</label>
                <input type="text" required value={cName} onChange={(e) => setCName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Primary Phone *</label>
                <input type="text" required value={cPhone} onChange={(e) => setCPhone(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Alt Contact / MoMo Name</label>
                <input type="text" value={cAltContact} onChange={(e) => setCAltContact(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Category</label>
                <select value={cCategoryId} onChange={(e) => setCCategoryId(e.target.value)} className={inputCls}>
                  <option value="">Uncategorized</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Specialization *</label>
                <input type="text" required value={cSpec} onChange={(e) => setCSpec(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Location / Workshop</label>
                <input type="text" value={cLocation} onChange={(e) => setCLocation(e.target.value)} className={inputCls} />
              </div>
            </div>

            <div>
              <label className={labelCls}>Services Provided *</label>
              <input type="text" required value={cServices} onChange={(e) => setCServices(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Working Arrangements / Terms</label>
              <input type="text" value={cArrangement} onChange={(e) => setCArrangement(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Notes</label>
              <input type="text" value={cNotes} onChange={(e) => setCNotes(e.target.value)} className={inputCls} />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowContractorModal(false)} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={savingContractor} className="rounded-lg bg-[#0E5D2D] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer">
                {savingContractor ? 'Saving...' : 'Save Contractor'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Pay Contractor Modal */}
      {payTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setPayTarget(null)}
        >
          <form
            onSubmit={handlePayContractor}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-3 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div>
                <p className="font-mono text-xs text-amber-400">{payTarget.tx_ref}</p>
                <h3 className="font-display text-sm font-semibold">Pay Contractor: {payTarget.contractor_name}</h3>
              </div>
              <button type="button" onClick={() => setPayTarget(null)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className={labelCls}>Payout Amount (RWF) *</label>
              <input
                type="number"
                required
                min={1}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>
            <div>
              <label className={labelCls}>Payment Method</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as 'cash' | 'momo' | 'airtel' | 'bank')}
                className={inputCls}
              >
                <option value="cash">Cash</option>
                <option value="momo">MTN MoMo</option>
                <option value="airtel">Airtel Money</option>
                <option value="bank">Bank Transfer</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>MoMo / Receipt Reference</label>
              <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} className={`${inputCls} font-mono`} />
            </div>
            <div>
              <label className={labelCls}>Notes</label>
              <input type="text" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} className={inputCls} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayTarget(null)} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={paying} className="rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-black cursor-pointer">
                {paying ? 'Recording...' : 'Confirm Payout'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Contractor History & PDF Statement Modal */}
      {historyData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setHistoryData(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl border p-5 shadow-2xl space-y-4 ${cardCls}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-base font-semibold">
                  {historyData.contractor.name} — Work &amp; Payout Statement
                </h3>
                <p className="text-xs text-stone-400">
                  {historyData.contractor.specialization} · {historyData.contractor.phone}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={histStartDate}
                  onChange={(e) => {
                    setHistStartDate(e.target.value);
                    loadHistory(historyData.contractor.id, e.target.value, histEndDate);
                  }}
                  className="rounded border border-white/15 bg-[#0A0C10] px-2 py-1 font-mono text-xs text-white"
                />
                <input
                  type="date"
                  value={histEndDate}
                  onChange={(e) => {
                    setHistEndDate(e.target.value);
                    loadHistory(historyData.contractor.id, histStartDate, e.target.value);
                  }}
                  className="rounded border border-white/15 bg-[#0A0C10] px-2 py-1 font-mono text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() =>
                    exportContractorHistoryPdf({
                      companyName: company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD',
                      contractor: historyData.contractor,
                      summary: historyData.summary,
                      transactions: historyData.transactions,
                      payments: historyData.payments,
                      startDate: histStartDate,
                      endDate: histEndDate,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0E5D2D] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Export Statement PDF
                </button>
                <button type="button" onClick={() => setHistoryData(null)} className="cursor-pointer p-1">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className={subCls}>
                <p className="text-[11px] text-stone-400">Jobs Count</p>
                <p className="font-mono text-base font-bold">{historyData.summary.totalTransactions}</p>
              </div>
              <div className={subCls}>
                <p className="text-[11px] text-stone-400">Agreed Contractor Fees</p>
                <p className="font-mono text-base font-bold">{historyData.summary.totalAgreedFeeRwf.toLocaleString()} RWF</p>
              </div>
              <div className={subCls}>
                <p className="text-[11px] text-stone-400">Paid to Date</p>
                <p className="font-mono text-base font-bold text-emerald-400">{historyData.summary.totalPaidRwf.toLocaleString()} RWF</p>
              </div>
              <div className={subCls}>
                <p className="text-[11px] text-stone-400">Payable Balance</p>
                <p className="font-mono text-base font-bold text-amber-400">{historyData.summary.totalBalancePayableRwf.toLocaleString()} RWF</p>
              </div>
            </div>

            <div>
              <h4 className="font-display text-xs font-semibold uppercase text-stone-400 mb-2">
                Subcontracted Services ({historyData.transactions.length})
              </h4>
              <div className="space-y-2">
                {historyData.transactions.map((t) => (
                  <div key={t.id} className={`${subCls} flex flex-wrap justify-between gap-2 text-xs`}>
                    <div>
                      <span className="font-mono font-semibold text-emerald-400 mr-2">{t.tx_ref}</span>
                      <span className="font-mono text-stone-400 mr-2">{t.work_date}</span>
                      <span className="font-medium">{t.service_description}</span>
                    </div>
                    <div className="font-mono tabular-nums">
                      Fee {t.agreed_contractor_fee_rwf.toLocaleString()} · Paid {t.contractor_paid_rwf.toLocaleString()} ·{' '}
                      <span className="text-amber-400">Bal {t.contractor_balance_rwf.toLocaleString()} RWF</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="font-display text-xs font-semibold uppercase text-stone-400 mb-2">
                Payout Ledger ({historyData.payments.length})
              </h4>
              <div className="space-y-1.5">
                {historyData.payments.map((p) => (
                  <div key={p.id} className="flex justify-between rounded-lg border border-white/10 px-3 py-2 text-xs font-mono">
                    <span>
                      {p.payment_datetime.replace('T', ' ')} · {p.tx_ref} · {p.payment_method.toUpperCase()}
                      {p.payment_reference ? ` (${p.payment_reference})` : ''}
                    </span>
                    <span className="font-semibold text-emerald-400">{p.amount_rwf.toLocaleString()} RWF</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
