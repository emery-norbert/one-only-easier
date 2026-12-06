import React, { useEffect, useState } from 'react';
import { Camera, CheckCircle2, Plus, Search, Sparkles, UserPlus, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { StaffMember } from '../types';

interface ClientOption {
  id: string;
  name: string;
  phone: string | null;
}

interface StudioTransactionFormProps {
  defaultDate: string;
  darkMode?: boolean;
  onClose?: () => void;
  onCreated: () => void | Promise<void>;
}

const STUDIO_SERVICE_CHIPS = [
  'Studio Portrait Session',
  'Passport & ID Photos',
  'Family Portrait Session',
  'Commercial Product Shoot',
  'Event / Outdoor Session',
  'Custom Photography Package',
];

const PAYMENT_METHODS: Array<{ id: 'cash' | 'momo' | 'airtel' | 'bank'; label: string }> = [
  { id: 'cash', label: 'Cash' },
  { id: 'momo', label: 'MTN MoMo' },
  { id: 'airtel', label: 'Airtel Money' },
  { id: 'bank', label: 'Bank Transfer' },
];

function getNowKigaliLocal(): string {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' }).slice(0, 16).replace(' ', 'T');
}

function getDefaultExpectedDelivery(): string {
  return new Date(Date.now() + 6 * 3600 * 1000)
    .toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' })
    .slice(0, 16)
    .replace(' ', 'T');
}

export const StudioTransactionForm: React.FC<StudioTransactionFormProps> = ({
  defaultDate,
  darkMode = true,
  onClose,
  onCreated,
}) => {
  const [photographers, setPhotographers] = useState<StaffMember[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [clientSearch, setClientSearch] = useState('');

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [photographerId, setPhotographerId] = useState('');
  const [serviceType, setServiceType] = useState('Studio Portrait Session');
  const [sessionDatetime, setSessionDatetime] = useState(() =>
    defaultDate === getNowKigaliLocal().slice(0, 10) ? getNowKigaliLocal() : `${defaultDate}T09:00`
  );
  const [expectedDeliveryDatetime, setExpectedDeliveryDatetime] = useState(getDefaultExpectedDelivery);
  const [photosCaptured, setPhotosCaptured] = useState('15');
  const [photosToDeliver, setPhotosToDeliver] = useState('10');
  const [agreedPriceRwf, setAgreedPriceRwf] = useState('15000');
  const [amountPaidRwf, setAmountPaidRwf] = useState('15000');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'momo' | 'airtel' | 'bank'>('momo');
  const [paymentReference, setPaymentReference] = useState('');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    // Strictly load active Photographers ONLY (never Graphic Designers)
    apiRequest<{ photographers: StaffMember[] }>('/api/staff/photographers')
      .then((res) => {
        setPhotographers(res.photographers || []);
        if ((res.photographers || []).length === 1 && !photographerId) {
          setPhotographerId(res.photographers[0].id);
        }
      })
      .catch(() => {});

    apiRequest<{ clients: ClientOption[] }>('/api/clients')
      .then((res) => setClients(res.clients || []))
      .catch(() => {});
  }, []);

  const filteredClients = clientSearch.trim()
    ? clients.filter((c) =>
        `${c.name} ${c.phone || ''}`.toLowerCase().includes(clientSearch.trim().toLowerCase())
      )
    : clients;

  const agreedNum = Math.max(0, Math.round(Number(agreedPriceRwf || 0)));
  const paidNum = Math.max(0, Math.round(Number(amountPaidRwf || 0)));
  const balanceNum = Math.max(0, agreedNum - paidNum);
  const paymentStatusLabel = balanceNum === 0 ? 'PAID' : paidNum > 0 ? 'PARTIAL' : 'UNPAID';

  const submitTransaction = async (recordNext: boolean) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!clientId && clientName.trim().length < 2) {
      setErrorMsg('Please select an existing customer or enter the walk-in customer name.');
      return;
    }
    if (!photographerId) {
      setErrorMsg('Please select the Photographer who handled the session.');
      return;
    }
    if (agreedNum <= 0) {
      setErrorMsg('Agreed price must be greater than 0 RWF.');
      return;
    }

    setSaving(true);
    try {
      const txDate = sessionDatetime ? sessionDatetime.slice(0, 10) : defaultDate;
      const res = await apiRequest<{ transaction: { tx_ref: string } }>('/api/studio-transactions', {
        method: 'POST',
        body: JSON.stringify({
          txDate,
          txDatetime: sessionDatetime,
          expectedDeliveryDatetime,
          clientId: clientId || undefined,
          clientName: clientName.trim(),
          clientPhone: clientPhone.trim() || undefined,
          photographerId,
          serviceType: serviceType.trim(),
          photosCaptured: Math.max(0, Math.floor(Number(photosCaptured || 0))),
          photosToDeliver: Math.max(0, Math.floor(Number(photosToDeliver || 0))),
          photosDelivered: 0,
          agreedPriceRwf: agreedNum,
          amountPaidRwf: paidNum,
          paymentMethod,
          paymentReference: paymentReference.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      });

      await onCreated();

      if (recordNext) {
        setClientId('');
        setClientName('');
        setClientPhone('');
        setClientSearch('');
        setPaymentReference('');
        setNotes('');
        setSessionDatetime(getNowKigaliLocal());
        setSuccessMsg(`Saved ${res.transaction.tx_ref} & notified Photographers! Ready for next customer.`);
      } else {
        onClose?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record studio transaction.');
    } finally {
      setSaving(false);
    }
  };

  const containerCls = darkMode
    ? 'rounded-2xl border border-white/15 bg-[#12151C] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-md';
  const inputCls = darkMode
    ? 'w-full rounded-lg border border-white/15 bg-[#0A0C10] px-3 py-2 text-xs text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
    : 'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-[#111315] focus:border-[#0E5D2D] focus:outline-none';
  const labelCls = `block text-[11px] font-semibold uppercase tracking-wide mb-1 ${
    darkMode ? 'text-stone-300' : 'text-stone-600'
  }`;

  return (
    <div className={containerCls}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3 mb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Camera className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-display text-base font-semibold">Studio Photography Cashier Desk</h3>
            <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
              Auto-creates Photo Editing Queue task &amp; notifies all active Photographers.
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
            aria-label="Close Studio Cashier Form"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {errorMsg && (
        <div className="mb-3 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs text-red-400">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="space-y-4">
        {/* Customer Selection & Walk-In */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div>
            <label htmlFor="stx-client-search" className={labelCls}>
              Search Customer Directory
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-400" />
              <input
                id="stx-client-search"
                type="text"
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder="Search name / phone..."
                className={`${inputCls} pl-8`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="stx-client-select" className={labelCls}>
              Customer Account (or Walk-In)
            </label>
            <select
              id="stx-client-select"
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
              <option value="">Walk-In / New Customer</option>
              {filteredClients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${c.phone})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="stx-client-name" className={labelCls}>
              Customer Name *
            </label>
            <input
              id="stx-client-name"
              type="text"
              required
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g. Jean Claude Mugabo"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="stx-client-phone" className={labelCls}>
              Customer Phone (+250...)
            </label>
            <input
              id="stx-client-phone"
              type="tel"
              value={clientPhone}
              onChange={(e) => setClientPhone(e.target.value)}
              placeholder="+250 78..."
              className={inputCls}
            />
          </div>
        </div>

        {/* Service Chips & Photographer */}
        <div className="space-y-2">
          <span className={labelCls}>Quick Studio Services</span>
          <div className="flex flex-wrap gap-1.5">
            {STUDIO_SERVICE_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setServiceType(chip)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                  serviceType === chip
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                    : darkMode
                    ? 'border-white/10 bg-white/[0.04] text-stone-300 hover:border-white/25'
                    : 'border-stone-200 bg-stone-50 text-stone-700'
                }`}
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div>
            <label htmlFor="stx-photographer" className={labelCls}>
              Photographer Only * ({photographers.length})
            </label>
            <select
              id="stx-photographer"
              required
              value={photographerId}
              onChange={(e) => setPhotographerId(e.target.value)}
              className={inputCls}
            >
              <option value="">Select active Photographer...</option>
              {photographers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.is_online ? '• Online' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="stx-service-type" className={labelCls}>
              Photography Service *
            </label>
            <input
              id="stx-service-type"
              type="text"
              required
              value={serviceType}
              onChange={(e) => setServiceType(e.target.value)}
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="stx-photos-taken" className={labelCls}>
              Photos Taken
            </label>
            <input
              id="stx-photos-taken"
              type="number"
              min={0}
              value={photosCaptured}
              onChange={(e) => setPhotosCaptured(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor="stx-photos-deliver" className={labelCls}>
              Photos Expected to Deliver
            </label>
            <input
              id="stx-photos-deliver"
              type="number"
              min={0}
              value={photosToDeliver}
              onChange={(e) => setPhotosToDeliver(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
        </div>

        {/* Kigali Dates & Deadlines */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label htmlFor="stx-session-dt" className={labelCls}>
              Session Date &amp; Time (Africa/Kigali)
            </label>
            <input
              id="stx-session-dt"
              type="datetime-local"
              value={sessionDatetime}
              onChange={(e) => setSessionDatetime(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor="stx-delivery-dt" className={labelCls}>
              Expected Delivery Date &amp; Time (Deadline)
            </label>
            <input
              id="stx-delivery-dt"
              type="datetime-local"
              value={expectedDeliveryDatetime}
              onChange={(e) => setExpectedDeliveryDatetime(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
        </div>

        {/* Pricing, Balance & Payment Method */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div>
            <label htmlFor="stx-agreed" className={labelCls}>
              Agreed Price (RWF) *
            </label>
            <input
              id="stx-agreed"
              type="number"
              min={1}
              required
              value={agreedPriceRwf}
              onChange={(e) => setAgreedPriceRwf(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor="stx-paid" className={labelCls}>
              Amount Paid Now (RWF) *
            </label>
            <input
              id="stx-paid"
              type="number"
              min={0}
              required
              value={amountPaidRwf}
              onChange={(e) => setAmountPaidRwf(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>

          <div>
            <span className={labelCls}>Balance Remaining</span>
            <div
              className={`flex h-[34px] items-center justify-between rounded-lg border px-3 font-mono text-xs tabular-nums ${
                balanceNum > 0
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              <span className="font-bold">{balanceNum.toLocaleString()} RWF</span>
              <span className="text-[10px] font-semibold">{paymentStatusLabel}</span>
            </div>
          </div>

          <div>
            <label htmlFor="stx-pay-ref" className={labelCls}>
              Transaction / MoMo Reference
            </label>
            <input
              id="stx-pay-ref"
              type="text"
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder={paymentMethod === 'cash' ? 'Optional Desk Receipt' : 'Required for MoMo/Bank'}
              className={`${inputCls} font-mono`}
            />
          </div>
        </div>

        <div>
          <span className={labelCls}>Payment Method</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PAYMENT_METHODS.map((pm) => (
              <button
                key={pm.id}
                type="button"
                onClick={() => setPaymentMethod(pm.id)}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer transition-colors ${
                  paymentMethod === pm.id
                    ? 'border-[#2EA5AF] bg-[#2EA5AF]/20 text-[#2EA5AF]'
                    : darkMode
                    ? 'border-white/10 bg-[#0A0C10] text-stone-300 hover:border-white/25'
                    : 'border-stone-200 bg-stone-50 text-stone-700'
                }`}
              >
                {pm.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="stx-notes" className={labelCls}>
            Editing / Pose / Delivery Notes
          </label>
          <input
            id="stx-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Special retouching notes, customer flash drive, framing requests..."
            className={inputCls}
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-white/10 pt-3">
          <button
            type="button"
            disabled={saving}
            onClick={() => submitTransaction(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer disabled:opacity-50"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Save &amp; Record Next Customer
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => submitTransaction(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E5D2D] px-5 py-2 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Studio Transaction'}
          </button>
        </div>
      </div>
    </div>
  );
};
