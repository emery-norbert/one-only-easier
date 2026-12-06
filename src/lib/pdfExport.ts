import { jsPDF } from 'jspdf';
import type {
  BalanceDueCustomerGroup,
  BalanceDueItem,
  Contractor,
  ContractorPayment,
  CustomerPayment,
  DailyReportPayload,
  OtherServiceTransaction,
} from '../types';

export function exportDailyReportPdf(
  companyName: string,
  preparedBy: string,
  report: DailyReportPayload,
  money: {
    cashRwf: number;
    momoRwf: number;
    airtelRwf: number;
    bankRwf: number;
    expensesRwf: number;
    notes: string;
  }
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const deptLabel =
    report.department === 'studio'
      ? 'STUDIO PHOTOGRAPHY & FIELD'
      : report.department === 'other'
      ? 'OTHER SERVICES & CONTRACTORS'
      : 'GRAPHIC DESIGN & PRINTING';
  let y = 48;

  const ensureSpace = (needed: number) => {
    if (y + needed > 780) {
      doc.addPage();
      y = 48;
    }
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(companyName.toUpperCase(), 40, y);
  y += 20;

  doc.setFontSize(11);
  doc.text(`DAILY ${deptLabel} REPORT`, 40, y);
  y += 16;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const rangeText = report.endDate && report.endDate !== report.date ? `${report.date} to ${report.endDate}` : report.date;
  doc.text(`Report Period: ${rangeText}   |   Prepared By: ${preparedBy}   |   Generated: ${new Date().toLocaleString()}`, 40, y);
  y += 14;
  doc.line(40, y, 555, y);
  y += 22;

  let sectionNum = 1;

  // Job Card Activities (Studio & Design)
  if (report.department !== 'other') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`${sectionNum}. Job Card Activities (${report.jobs.length})`, 40, y);
    sectionNum += 1;
    y += 16;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('Job #', 40, y);
    doc.text('Client', 100, y);
    doc.text('Job / Spec', 195, y);
    doc.text('Status', 355, y);
    doc.text('Agreed', 435, y);
    doc.text('Paid', 500, y);
    y += 8;
    doc.line(40, y, 555, y);
    y += 14;

    doc.setFont('helvetica', 'normal');
    if (report.jobs.length === 0) {
      doc.text('No job cards recorded for this date.', 40, y);
      y += 16;
    } else {
      for (const j of report.jobs) {
        ensureSpace(24);
        const specText =
          j.card_type === 'photography'
            ? `${j.job_title} (${j.photo_count ?? 0} photos)`
            : `${j.job_title}${j.size_spec ? ` · ${j.size_spec}` : ''}`;
        doc.text(j.job_number, 40, y);
        doc.text(j.client_name.slice(0, 18), 100, y);
        doc.text(specText.slice(0, 32), 195, y);
        doc.text(j.status.slice(0, 16), 355, y);
        doc.text(`${(j.agreed_price_rwf || 0).toLocaleString()}`, 435, y);
        doc.text(`${(j.amount_paid_rwf || 0).toLocaleString()}`, 500, y);
        y += 15;
      }
    }
  }

  // Studio Transactions (Studio Report)
  if (report.department === 'studio' && report.studioTransactions) {
    y += 12;
    ensureSpace(64);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`${sectionNum}. Studio Photography & Shoot Transactions (${report.studioTransactions.length})`, 40, y);
    sectionNum += 1;
    y += 16;

    doc.setFontSize(8);
    doc.text('Ref', 40, y);
    doc.text('Photographer', 105, y);
    doc.text('Customer / Service', 195, y);
    doc.text('Photos', 345, y);
    doc.text('Method', 390, y);
    doc.text('Paid RWF', 445, y);
    doc.text('Bal RWF', 505, y);
    y += 8;
    doc.line(40, y, 555, y);
    y += 14;

    doc.setFont('helvetica', 'normal');
    if (report.studioTransactions.length === 0) {
      doc.text('No studio transactions logged for this period.', 40, y);
      y += 16;
    } else {
      for (const tx of report.studioTransactions) {
        ensureSpace(22);
        const flag = tx.is_reversed === 1 || tx.status === 'reversed' ? ' [REV]' : '';
        doc.text(tx.tx_ref.slice(0, 14), 40, y);
        doc.text((tx.photographer_name || 'Staff').slice(0, 16), 105, y);
        doc.text(`${tx.client_name} - ${tx.service_type}${flag}`.slice(0, 28), 195, y);
        doc.text(`${tx.photos_delivered}/${tx.photos_captured}`, 345, y);
        doc.text(tx.payment_method.toUpperCase().slice(0, 8), 390, y);
        doc.text(`${tx.amount_paid_rwf.toLocaleString()}`, 445, y);
        doc.text(`${tx.balance_rwf.toLocaleString()}`, 505, y);
        y += 14;
      }
    }

    if (report.studioSummary) {
      ensureSpace(32);
      y += 4;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(
        `Studio Active Totals — Agreed: ${report.studioSummary.agreedRevenueRwf.toLocaleString()} RWF  |  Paid: ${report.studioSummary.receivedRwf.toLocaleString()} RWF  |  Balance: ${report.studioSummary.balanceRwf.toLocaleString()} RWF  |  Photos Captured/Delivered: ${report.studioSummary.photosCaptured}/${report.studioSummary.photosDelivered}`,
        40,
        y
      );
      y += 14;
    }
  }

  // Other Services Transactions
  if (report.department === 'other') {
    const otx = report.otherServiceTransactions || [];
    ensureSpace(64);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`${sectionNum}. Other Services & Subcontracted Operations (${otx.length})`, 40, y);
    sectionNum += 1;
    y += 16;

    doc.setFontSize(8);
    doc.text('Ref', 40, y);
    doc.text('Client / Service', 100, y);
    doc.text('Contractor', 250, y);
    doc.text('Cust Paid', 355, y);
    doc.text('Ctr Paid', 425, y);
    doc.text('Other Exp', 495, y);
    y += 8;
    doc.line(40, y, 555, y);
    y += 14;

    doc.setFont('helvetica', 'normal');
    if (otx.length === 0) {
      doc.text('No Other Services transactions logged for this period.', 40, y);
      y += 16;
    } else {
      for (const o of otx) {
        ensureSpace(22);
        doc.text(o.tx_ref.slice(0, 14), 40, y);
        doc.text(`${o.client_name || 'Internal'} - ${o.service_description}`.slice(0, 30), 100, y);
        doc.text((o.contractor_name || 'External').slice(0, 20), 250, y);
        doc.text(`${(o.customer_paid_rwf || 0).toLocaleString()}`, 355, y);
        doc.text(`${(o.contractor_paid_rwf || 0).toLocaleString()}`, 425, y);
        doc.text(`${(o.other_expenses_rwf || 0).toLocaleString()}`, 495, y);
        y += 14;
      }
    }

    if (report.otherSummary) {
      ensureSpace(34);
      y += 6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(
        `Other Services Summary — Customer Paid: ${report.otherSummary.customerReceivedRwf.toLocaleString()} RWF  |  Contractor Paid: ${report.otherSummary.contractorPaidRwf.toLocaleString()} RWF  |  Payable: ${report.otherSummary.contractorPayableRwf.toLocaleString()} RWF  |  Net Cash: ${report.otherSummary.netCashContributionRwf.toLocaleString()} RWF`,
        40,
        y
      );
      y += 14;
    }
  }

  // Field Work Entries (Studio & Design)
  if (report.department !== 'other') {
    y += 12;
    ensureSpace(64);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`${sectionNum}. Field Work Reports (${report.fieldEntries.length})`, 40, y);
    sectionNum += 1;
    y += 16;

    doc.setFontSize(8);
    doc.text('Ref', 40, y);
    doc.text('Staff Member', 105, y);
    doc.text('Location / Event', 195, y);
    doc.text('Duration', 345, y);
    doc.text('Status', 405, y);
    doc.text('Output', 485, y);
    y += 8;
    doc.line(40, y, 555, y);
    y += 14;

    doc.setFont('helvetica', 'normal');
    if (report.fieldEntries.length === 0) {
      doc.text('No field work entries logged for this period.', 40, y);
      y += 16;
    } else {
      for (const f of report.fieldEntries) {
        ensureSpace(36);
        const durText = f.duration_minutes ? `${Math.floor(f.duration_minutes / 60)}h ${f.duration_minutes % 60}m` : '—';
        const outputText =
          f.department === 'design'
            ? (f.quantity_spec || f.work_type || 'Design task').slice(0, 14)
            : `${f.images_captured}P / ${f.videos_captured}V`;
        doc.text((f.report_ref || f.id.slice(0, 10)).slice(0, 14), 40, y);
        doc.text(`${f.worker_name} (${f.department || 'studio'})`.slice(0, 18), 105, y);
        doc.text(`${f.location} · ${f.client_or_event}`.slice(0, 28), 195, y);
        doc.text(durText, 345, y);
        doc.text((f.field_status || f.status).slice(0, 15), 405, y);
        doc.text(outputText, 485, y);
        y += 13;
        const expText = f.comments_experience || f.notes;
        if (expText) {
          const expLines = doc.splitTextToSize(`Comments & Field Experience: ${expText}`, 495);
          ensureSpace(expLines.length * 10 + 4);
          doc.setFontSize(7.5);
          doc.text(expLines, 50, y);
          y += expLines.length * 10 + 4;
          doc.setFontSize(8);
        }
      }
    }
  }

  // Later Balance Payments Collected Today on Prior-Day Orders
  if (report.laterPaymentsCollectedToday && report.laterPaymentsCollectedToday.length > 0) {
    y += 12;
    ensureSpace(54);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(
      `${sectionNum}. Balance Collections Received Today on Prior Orders (${report.laterPaymentsCollectedToday.length})`,
      40,
      y
    );
    sectionNum += 1;
    y += 15;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const lp of report.laterPaymentsCollectedToday) {
      ensureSpace(16);
      doc.text(
        `${lp.payment_datetime} · ${lp.source_ref} (${lp.client_name}) · ${lp.payment_method.toUpperCase()} · ${lp.amount_rwf.toLocaleString()} RWF`,
        40,
        y
      );
      y += 13;
    }
    doc.setFont('helvetica', 'bold');
    doc.text(`Total Balance Collections Received Today: ${(report.laterPaymentsTotalTodayRwf || 0).toLocaleString()} RWF`, 40, y);
    y += 12;
  }

  // Financial Reconciliation
  y += 14;
  ensureSpace(165);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`${sectionNum}. Financial Summary & Reconciliation (RWF)`, 40, y);
  sectionNum += 1;
  y += 16;

  const grossTotal = money.cashRwf + money.momoRwf + money.airtelRwf + money.bankRwf;
  const netTotal = grossTotal - money.expensesRwf;
  const verifiedTotal = (report.verifiedPayments || []).reduce((acc, p) => acc + Number(p.total || 0), 0);
  const studioPaid = report.department === 'studio' ? (report.studioSummary?.receivedRwf || 0) : 0;
  const otherPaid = report.department === 'other' ? (report.otherSummary?.customerReceivedRwf || 0) : 0;
  const expectedIntake = verifiedTotal + studioPaid + otherPaid + (report.laterPaymentsTotalTodayRwf || 0);
  const variance = grossTotal - expectedIntake;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const rows: Array<[string, string]> = [
    ['Cash Received at Desk', `${money.cashRwf.toLocaleString()} RWF`],
    ['MTN MoMo Received', `${money.momoRwf.toLocaleString()} RWF`],
    ['Airtel Money Received', `${money.airtelRwf.toLocaleString()} RWF`],
    ['Bank Transfers', `${money.bankRwf.toLocaleString()} RWF`],
    ['Gross Daily Intake', `${grossTotal.toLocaleString()} RWF`],
    ['System Tracked Intake (Incl. Collections)', `${expectedIntake.toLocaleString()} RWF`],
    ['Reconciliation Variance', `${variance >= 0 ? '+' : ''}${variance.toLocaleString()} RWF`],
    ['Expenses / Petty Cash', `- ${money.expensesRwf.toLocaleString()} RWF`],
  ];
  for (const [label, val] of rows) {
    doc.text(label, 40, y);
    doc.text(val, 290, y);
    y += 15;
  }

  doc.line(40, y - 4, 390, y - 4);
  doc.setFont('helvetica', 'bold');
  doc.text('NET DAILY BALANCE FOR ACCOUNTANT', 40, y + 8);
  doc.text(`${netTotal.toLocaleString()} RWF`, 290, y + 8);
  y += 28;

  if (money.notes.trim()) {
    ensureSpace(40);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('Reception Notes:', 40, y);
    y += 13;
    doc.setFont('helvetica', 'normal');
    const splitNotes = doc.splitTextToSize(money.notes.trim(), 500);
    doc.text(splitNotes, 40, y);
    y += splitNotes.length * 12 + 10;
  }

  if (report.correctionLogs && report.correctionLogs.length > 0) {
    ensureSpace(45);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`Manager Historical Correction Log (${report.correctionLogs.length})`, 40, y);
    y += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    for (const c of report.correctionLogs) {
      ensureSpace(24);
      const actor = c.authorized_by_name || c.requested_by_name || 'System Manager';
      const line = `${new Date(c.created_at).toLocaleString()} · ${actor} (${c.target_type}): ${c.reason}`;
      const wrapped = doc.splitTextToSize(line, 510);
      doc.text(wrapped, 40, y);
      y += wrapped.length * 10 + 4;
    }
  }

  doc.save(`${companyName.replace(/\s+/g, '_')}_${report.department}_report_${report.date}.pdf`);
}

export function exportPaymentReceiptPdf(params: {
  companyName: string;
  location?: string;
  phone?: string;
  payment: CustomerPayment;
  totalPaidToDateRwf: number;
  remainingBalanceRwf: number;
}): void {
  const { companyName, location, phone, payment, totalPaidToDateRwf, remainingBalanceRwf } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 50;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(companyName.toUpperCase(), 40, y);
  y += 16;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  if (location) {
    doc.text(location, 40, y);
    y += 12;
  }
  if (phone) {
    doc.text(`Tel: ${phone}`, 40, y);
    y += 14;
  }

  doc.setFillColor(240, 249, 244);
  doc.rect(40, y, 515, 36, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('INTERNAL PAYMENT RECEIPT / RECORD (NON-TAX DOCUMENT)', 52, y + 22);
  y += 54;

  const lines: Array<[string, string]> = [
    ['Receipt Record ID', payment.id.toUpperCase()],
    ['Order / Reference #', payment.source_ref],
    ['Department', payment.department.toUpperCase()],
    ['Customer Name', payment.client_name],
    ['Customer Phone', payment.client_phone || '—'],
    ['Payment Date & Time (Kigali)', payment.payment_datetime.replace('T', ' ')],
    ['Payment Method', payment.payment_method.toUpperCase()],
    ['Transaction / MoMo Ref', payment.payment_reference || 'Desk Cash'],
    ['Recorded By', payment.recorded_by_name || 'Reception'],
    ['Agreed Total Price', `${Number(payment.agreed_amount_rwf || 0).toLocaleString()} RWF`],
    ['Amount Paid (This Installment)', `${Number(payment.amount_rwf || 0).toLocaleString()} RWF`],
    ['Total Paid To Date', `${Number(totalPaidToDateRwf || 0).toLocaleString()} RWF`],
    ['Remaining Balance Due', `${Number(remainingBalanceRwf || 0).toLocaleString()} RWF`],
  ];

  doc.setFontSize(10);
  for (const [k, v] of lines) {
    doc.setFont('helvetica', 'bold');
    doc.text(k, 40, y);
    doc.setFont('helvetica', 'normal');
    doc.text(v, 250, y);
    y += 20;
  }

  if (payment.notes) {
    y += 8;
    doc.setFont('helvetica', 'bold');
    doc.text('Notes:', 40, y);
    doc.setFont('helvetica', 'normal');
    const wrapped = doc.splitTextToSize(payment.notes, 300);
    doc.text(wrapped, 250, y);
    y += wrapped.length * 14 + 10;
  }

  y += 14;
  doc.line(40, y, 555, y);
  y += 16;
  doc.setFontSize(8);
  doc.text(
    'Disclaimer: Internal Payment Receipt / Record (Non-Tax Document) issued for customer order reconciliation at ONE AND ONLY DESIGNERS GROUP LTD.',
    40,
    y
  );

  doc.save(`${payment.source_ref}_receipt_${payment.payment_date}.pdf`);
}

export function exportBalanceSummaryPdf(params: {
  companyName: string;
  preparedBy: string;
  totals: { totalDueRwf: number; studioDueRwf: number; designDueRwf: number; otherDueRwf: number };
  items: BalanceDueItem[];
}): void {
  const { companyName, preparedBy, totals, items } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 48;

  const ensureSpace = (needed: number) => {
    if (y + needed > 780) {
      doc.addPage();
      y = 48;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(companyName.toUpperCase(), 40, y);
  y += 18;
  doc.setFontSize(11);
  doc.text('OUTSTANDING CUSTOMER BALANCES DUE REPORT', 40, y);
  y += 15;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Prepared By: ${preparedBy}  |  Generated: ${new Date().toLocaleString()}`, 40, y);
  y += 14;
  doc.line(40, y, 555, y);
  y += 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    `Total Due: ${totals.totalDueRwf.toLocaleString()} RWF   |   Studio: ${totals.studioDueRwf.toLocaleString()}   |   Design: ${totals.designDueRwf.toLocaleString()}   |   Other: ${totals.otherDueRwf.toLocaleString()} RWF`,
    40,
    y
  );
  y += 22;

  doc.setFontSize(8);
  doc.text('Ref', 40, y);
  doc.text('Dept', 108, y);
  doc.text('Customer', 152, y);
  doc.text('Service', 255, y);
  doc.text('Agreed', 385, y);
  doc.text('Paid', 445, y);
  doc.text('Balance Due', 500, y);
  y += 7;
  doc.line(40, y, 555, y);
  y += 14;

  doc.setFont('helvetica', 'normal');
  for (const it of items) {
    ensureSpace(20);
    doc.text(it.source_ref.slice(0, 14), 40, y);
    doc.text(it.department.toUpperCase(), 108, y);
    doc.text(it.client_name.slice(0, 20), 152, y);
    doc.text(it.service_title.slice(0, 24), 255, y);
    doc.text(it.agreed_rwf.toLocaleString(), 385, y);
    doc.text(it.paid_rwf.toLocaleString(), 445, y);
    doc.text(it.balance_rwf.toLocaleString(), 500, y);
    y += 14;
  }

  doc.save(`${companyName.replace(/\s+/g, '_')}_balances_due.pdf`);
}

export function exportCustomerBalanceStatementPdf(params: {
  companyName: string;
  preparedBy: string;
  customer: BalanceDueCustomerGroup;
}): void {
  const { companyName, preparedBy, customer } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 48;

  const ensureSpace = (needed: number) => {
    if (y + needed > 780) {
      doc.addPage();
      y = 48;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(companyName.toUpperCase(), 40, y);
  y += 18;
  doc.setFontSize(11);
  doc.text('CUSTOMER ACCOUNT STATEMENT (INTERNAL NON-TAX RECORD)', 40, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Customer: ${customer.client_name}   |   Phone: ${customer.client_phone || '—'}   |   Prepared By: ${preparedBy}`,
    40,
    y
  );
  y += 14;
  doc.line(40, y, 555, y);
  y += 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    `Agreed Total: ${customer.total_agreed_rwf.toLocaleString()} RWF   |   Paid Total: ${customer.total_paid_rwf.toLocaleString()} RWF   |   Balance Due: ${customer.total_balance_rwf.toLocaleString()} RWF`,
    40,
    y
  );
  y += 22;

  for (const it of customer.items) {
    ensureSpace(40);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(
      `${it.source_ref} (${it.department.toUpperCase()}) · ${it.service_title} · Date: ${it.order_date}`,
      40,
      y
    );
    y += 13;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(
      `Agreed: ${it.agreed_rwf.toLocaleString()} RWF | Paid: ${it.paid_rwf.toLocaleString()} RWF | Balance: ${it.balance_rwf.toLocaleString()} RWF | Status: ${it.payment_status.toUpperCase()}`,
      48,
      y
    );
    y += 14;
    if (it.payments && it.payments.length > 0) {
      for (const p of it.payments) {
        ensureSpace(16);
        doc.setFontSize(8);
        doc.text(
          `- ${p.payment_datetime.replace('T', ' ')}: Paid ${p.amount_rwf.toLocaleString()} RWF via ${p.payment_method.toUpperCase()} ${p.payment_reference ? `(${p.payment_reference})` : ''}`,
          60,
          y
        );
        y += 12;
      }
    }
    y += 6;
  }

  doc.save(`${customer.client_name.replace(/\s+/g, '_')}_statement.pdf`);
}

export function exportContractorHistoryPdf(params: {
  companyName: string;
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
  startDate: string;
  endDate: string;
}): void {
  const { companyName, contractor, summary, transactions, payments, startDate, endDate } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 48;

  const ensureSpace = (needed: number) => {
    if (y + needed > 780) {
      doc.addPage();
      y = 48;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(companyName.toUpperCase(), 40, y);
  y += 18;
  doc.setFontSize(11);
  doc.text(`CONTRACTOR WORK & PAYOUT STATEMENT: ${contractor.name.toUpperCase()}`, 40, y);
  y += 15;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Specialization: ${contractor.specialization}  |  Phone: ${contractor.phone}  |  Period: ${startDate} to ${endDate}`,
    40,
    y
  );
  y += 14;
  doc.line(40, y, 555, y);
  y += 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    `Jobs: ${summary.totalTransactions}  |  Contractor Fees: ${summary.totalAgreedFeeRwf.toLocaleString()} RWF  |  Paid: ${summary.totalPaidRwf.toLocaleString()} RWF  |  Payable Balance: ${summary.totalBalancePayableRwf.toLocaleString()} RWF`,
    40,
    y
  );
  y += 22;

  doc.setFontSize(9.5);
  doc.text(`1. Services Provided (${transactions.length})`, 40, y);
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  for (const t of transactions) {
    ensureSpace(22);
    doc.text(
      `${t.work_date} · ${t.tx_ref} · ${t.service_description.slice(0, 40)} · Fee: ${t.agreed_contractor_fee_rwf.toLocaleString()} | Paid: ${t.contractor_paid_rwf.toLocaleString()} | Bal: ${t.contractor_balance_rwf.toLocaleString()} RWF`,
      40,
      y
    );
    y += 14;
  }

  y += 12;
  ensureSpace(40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`2. Contractor Payout Ledger (${payments.length})`, 40, y);
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  for (const p of payments) {
    ensureSpace(18);
    doc.text(
      `${p.payment_datetime.replace('T', ' ')} · ${p.tx_ref || ''} · ${p.amount_rwf.toLocaleString()} RWF (${p.payment_method.toUpperCase()}) ${p.payment_reference ? `Ref: ${p.payment_reference}` : ''}`,
      40,
      y
    );
    y += 13;
  }

  doc.save(`${contractor.name.replace(/\s+/g, '_')}_history_${endDate}.pdf`);
}
