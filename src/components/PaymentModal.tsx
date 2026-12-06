import React, { useEffect, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { JobCard, PaymentRecord } from '../types';

interface PaymentModalProps {
  job: JobCard;
  onClose: () => void;
  onSuccess: () => void;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({ job, onClose, onSuccess }) => {
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [provider, setProvider] = useState<'momo' | 'airtel' | 'bank' | 'cash'>('momo');
  const [transactionRef, setTransactionRef] = useState('');
  const [amountRwf, setAmountRwf] = useState(
    job.balance_rwf && job.balance_rwf > 0 ? String(job.balance_rwf) : ''
  );
  const [mode, setMode] = useState<'manual' | 'webhook_test'>('manual');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiRequest<{ payments: PaymentRecord[] }>(`/api/payments/job/${job.id}`)
      .then((res) => setPayments(res.payments))
      .catch(() => {});
  }, [job.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'webhook_test' && (provider === 'momo' || provider === 'airtel')) {
        await apiRequest(`/api/webhooks/${provider}`, {
          method: 'POST',
          body: JSON.stringify({
            jobNumber: job.job_number,
            transactionRef: transactionRef || `${provider.toUpperCase()}-${Date.now().toString().slice(-6)}`,
            amountRwf: Number(amountRwf),
            status: 'SUCCESSFUL',
          }),
        });
      } else {
        await apiRequest('/api/payments/record', {
          method: 'POST',
          body: JSON.stringify({
            jobId: job.id,
            provider,
            transactionRef,
            amountRwf: Number(amountRwf),
          }),
        });
      }
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment recording failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#111315]">
              Payment Verification · {job.job_number}
            </h3>
            <p className="text-xs text-stone-500">
              Agreed: {(job.agreed_price_rwf || 0).toLocaleString()} RWF · Paid:{' '}
              {(job.amount_paid_rwf || 0).toLocaleString()} RWF · Balance:{' '}
              {(job.balance_rwf || 0).toLocaleString()} RWF
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-stone-100 p-1">
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`rounded-md py-1.5 text-xs font-medium cursor-pointer ${
              mode === 'manual' ? 'bg-white text-[#111315] shadow-sm' : 'text-stone-600'
            }`}
          >
            Record Verified Transaction
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('webhook_test');
              if (provider !== 'momo' && provider !== 'airtel') setProvider('momo');
            }}
            className={`rounded-md py-1.5 text-xs font-medium cursor-pointer ${
              mode === 'webhook_test' ? 'bg-white text-[#111315] shadow-sm' : 'text-stone-600'
            }`}
          >
            Test MoMo / Airtel Webhook
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-stone-700">Provider</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as typeof provider)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              >
                <option value="momo">MTN MoMo</option>
                <option value="airtel">Airtel Money</option>
                {mode === 'manual' && <option value="bank">Bank Transfer</option>}
                {mode === 'manual' && <option value="cash">Cash at Desk</option>}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700">Amount (RWF)</label>
              <input
                type="number"
                required
                min={1}
                value={amountRwf}
                onChange={(e) => setAmountRwf(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-stone-700">Transaction ID / Reference</label>
            <input
              type="text"
              required={mode === 'manual'}
              value={transactionRef}
              onChange={(e) => setTransactionRef(e.target.value)}
              placeholder="e.g. MP241205.1120.A9012"
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-emerald-700 py-2.5 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
          >
            {busy
              ? 'Verifying...'
              : mode === 'webhook_test'
              ? 'Trigger MoMo / Airtel Webhook Endpoint'
              : 'Confirm & Apply Payment'}
          </button>
        </form>

        {payments.length > 0 && (
          <div className="mt-5 border-t border-stone-100 pt-4">
            <h4 className="text-xs font-semibold text-stone-700">Verified Payment History</h4>
            <div className="mt-2 max-h-40 space-y-2 overflow-y-auto">
              {payments.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-stone-100 bg-stone-50 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                    <span className="font-medium uppercase">{p.provider}</span>
                    <span className="font-mono text-stone-500">{p.transaction_ref}</span>
                    <span className="text-stone-400">· {p.verification_source}</span>
                  </div>
                  <span className="font-mono font-semibold tabular-nums">
                    {p.amount_rwf.toLocaleString()} RWF
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
