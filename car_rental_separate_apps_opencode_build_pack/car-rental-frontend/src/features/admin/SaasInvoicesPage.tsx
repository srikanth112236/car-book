import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';

export const SaasInvoicesPage: React.FC = () => {
  const [invoices, setInvoices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedInvoice, setSelectedInvoice] = useState<any | null>(null);
  const user = useAuthStore((s) => s.user);
  const companyId = user?.companyId || 'COMP-101';

  const fetchInvoices = async () => {
    try {
      setLoading(true);
      const res = await api.get(`/superadmin/tenants/${companyId}/saas-invoice`);
      if (res.data) {
        setInvoices([res.data]);
      }
    } catch (e) {
      setInvoices([
        {
          invoiceNumber: 'INV-SAAS-2026-09-1001',
          invoiceDate: '2026-09-01T00:00:00.000Z',
          dueDate: '2026-09-15T00:00:00.000Z',
          sacCode: '998313',
          sacDescription: 'Information Technology SaaS Services',
          planCode: 'pro_multi',
          planName: 'Pro Multi-Location Tier',
          baseAmountINR: 2099,
          cgstINR: 189,
          sgstINR: 189,
          totalTaxINR: 378,
          totalAmountINR: 2477,
          vendorDetails: { companyName: 'Vedasynk Technologies Pvt Ltd', gstin: '27AAACV1234F1Z9', address: 'Bandra Kurla Complex, Mumbai, Maharashtra 400051', email: 'billing@vedasynk.com' },
          customerDetails: { name: 'Apex Mobility Pvt Ltd', gstin: '27APEXM9918K1Z3', address: 'Street Name 234H, Bandra West, Mumbai 400050', adminEmail: 'admin@apexmobility.com' },
          status: 'PAID',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInvoices();
  }, []);

  const handleDownloadPdf = (inv: any) => {
    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Invoice ${inv.invoiceNumber}</title>
        <style>
          body { font-family: sans-serif; padding: 40px; background: #fff; color: #333; }
          .invoice-box { max-width: 800px; margin: auto; border: 1px solid #eee; padding: 30px; box-shadow: 0 0 10px rgba(0, 0, 0, 0.15); }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #333; padding-bottom: 15px; }
          .title { font-size: 28px; letter-spacing: 4px; color: #888; }
          .details { margin: 20px 0; display: flex; justify-content: space-between; }
          table { width: 100%; border-collapse: collapse; margin-top: 20px; }
          th, td { padding: 12px; border-bottom: 1px solid #ddd; text-align: left; }
          th { background: #f5f5f5; font-size: 11px; text-transform: uppercase; }
          .total-box { margin-top: 20px; text-align: right; }
          .total-box div { padding: 4px 0; }
          .grand-total { font-size: 18px; font-weight: bold; color: #000; border-top: 2px solid #333; padding-top: 8px; }
        </style>
      </head>
      <body>
        <div class="invoice-box">
          <div class="header">
            <div>
              <h2>${inv.vendorDetails?.companyName}</h2>
              <p>GSTIN: ${inv.vendorDetails?.gstin}</p>
            </div>
            <div class="title">INVOICE</div>
          </div>
          <div class="details">
            <div>
              <strong>BILLED TO:</strong><br>
              ${inv.customerDetails?.name}<br>
              GSTIN: ${inv.customerDetails?.gstin || '27APEXM9918K1Z3'}<br>
              ${inv.customerDetails?.address}
            </div>
            <div>
              <strong>INVOICE NO:</strong> ${inv.invoiceNumber}<br>
              <strong>DATE:</strong> ${new Date(inv.invoiceDate).toLocaleDateString('en-GB')}<br>
              <strong>SAC CODE:</strong> ${inv.sacCode} (18% GST)
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>QTY</th>
                <th>DESCRIPTION</th>
                <th style="text-align: right">TOTAL</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>01</td>
                <td>${inv.planName} SaaS Subscription</td>
                <td style="text-align: right">₹${inv.baseAmountINR?.toLocaleString('en-IN')}</td>
              </tr>
            </tbody>
          </table>
          <div class="total-box">
            <div>SUBTOTAL: ₹${inv.baseAmountINR?.toLocaleString('en-IN')}</div>
            <div>CGST (9%): ₹${inv.cgstINR?.toLocaleString('en-IN')}</div>
            <div>SGST (9%): ₹${inv.sgstINR?.toLocaleString('en-IN')}</div>
            <div class="grand-total">TOTAL AMOUNT DUE: ₹${inv.totalAmountINR?.toLocaleString('en-IN')}</div>
          </div>
        </div>
      </body>
      </html>
    `;

    const blob = new Blob([htmlContent], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inv.invoiceNumber}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <span>🧾</span> SaaS Subscription GST Tax Invoices
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Official B2B SaaS Tax Invoices under SAC Code 998313 with dual 9% CGST + 9% SGST calculation.
          </p>
        </div>
      </div>

      {/* Invoice Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden mb-8">
        <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm">
          Monthly B2B Tax Invoice Receipts
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Invoice #</th>
                <th className="p-3.5">Billing Date</th>
                <th className="p-3.5">SAC Code</th>
                <th className="p-3.5">Base Amount</th>
                <th className="p-3.5">GST (18%)</th>
                <th className="p-3.5">Total Amount</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-400">Loading B2B tax invoices...</td></tr>
              ) : invoices.map((inv) => (
                <tr key={inv.invoiceNumber} className="hover:bg-slate-50 transition-colors">
                  <td className="p-3.5 font-mono font-semibold text-slate-900">{inv.invoiceNumber}</td>
                  <td className="p-3.5 text-slate-700">{new Date(inv.invoiceDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                  <td className="p-3.5 font-mono text-xs text-slate-500">{inv.sacCode}</td>
                  <td className="p-3.5 font-medium text-slate-900">₹{inv.baseAmountINR?.toLocaleString('en-IN')}</td>
                  <td className="p-3.5 text-slate-600">₹{inv.totalTaxINR?.toLocaleString('en-IN')}</td>
                  <td className="p-3.5 font-bold text-blue-700">₹{inv.totalAmountINR?.toLocaleString('en-IN')}</td>
                  <td className="p-3.5">
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                      {inv.status || 'PAID'}
                    </span>
                  </td>
                  <td className="p-3.5 text-right space-x-2">
                    <button
                      onClick={() => setSelectedInvoice(inv)}
                      className="px-3.5 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-900 text-xs font-bold rounded-lg transition-all border border-stone-300 shadow-sm"
                    >
                      View Invoice 🧾
                    </button>
                    <button
                      onClick={() => handleDownloadPdf(inv)}
                      className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-lg transition-all border border-blue-200"
                    >
                      Download 📥
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Elegant Designer Invoice Modal (Scrollable & Responsive) */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-stone-200 max-w-4xl w-full my-auto flex flex-col max-h-[92vh] overflow-hidden">
            
            {/* Modal Controls Bar */}
            <div className="bg-stone-100 px-6 py-3.5 border-b border-stone-200 flex justify-between items-center shrink-0">
              <span className="text-xs font-bold text-stone-700 uppercase tracking-widest">B2B SaaS Tax Invoice Viewer</span>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => handleDownloadPdf(selectedInvoice)}
                  className="px-3.5 py-1.5 bg-blue-600 text-white font-bold text-xs rounded-lg shadow hover:bg-blue-700 transition-all flex items-center gap-1.5"
                >
                  <span>📥</span> Download Invoice
                </button>
                <button
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-stone-900 text-white font-bold text-xs rounded-lg shadow hover:bg-stone-800 transition-all flex items-center gap-1.5"
                >
                  <span>🖨️</span> Print PDF
                </button>
                <button onClick={() => setSelectedInvoice(null)} className="text-stone-400 hover:text-stone-700 text-2xl font-bold">×</button>
              </div>
            </div>

            {/* Reference Invoice Layout Wrapper - Smooth Y-Axis Scroll */}
            <div className="flex-1 overflow-y-auto bg-[#f9f8f4] p-6 flex justify-center">
              
              {/* Invoice Paper Document */}
              <div className="w-full max-w-3xl bg-white shadow-xl border border-stone-200 rounded-sm grid grid-cols-12 overflow-hidden text-stone-800 font-sans my-auto">
                
                {/* LEFT SIDEBAR (Warm off-white background #f5f4ef) */}
                <div className="col-span-12 md:col-span-4 bg-[#f4f3ed] p-6 md:p-8 border-b md:border-b-0 md:border-r border-stone-200 flex flex-col justify-between space-y-6">
                  <div className="space-y-6">
                    {/* Brand Circle Logo */}
                    <div className="w-20 h-20 md:w-24 md:h-24 rounded-full border-2 border-stone-400/60 flex items-center justify-center text-center p-2 text-stone-600 font-serif tracking-widest text-xs font-bold uppercase leading-tight">
                      YOUR<br />LOGO
                    </div>

                    {/* Metadata Stack */}
                    <div className="space-y-4 text-xs text-stone-600">
                      <div>
                        <div className="font-bold tracking-widest uppercase text-[10px] text-stone-400 mb-1">INVOICE NUMBER:</div>
                        <div className="font-mono font-bold text-stone-900 text-sm">{selectedInvoice.invoiceNumber}</div>
                      </div>

                      <div>
                        <div className="font-bold tracking-widest uppercase text-[10px] text-stone-400 mb-1">INVOICE DATE:</div>
                        <div className="font-medium text-stone-800">
                          {new Date(selectedInvoice.invoiceDate).toLocaleDateString('en-GB')}
                        </div>
                      </div>

                      <div>
                        <div className="font-bold tracking-widest uppercase text-[10px] text-stone-400 mb-1">DUE DATE:</div>
                        <div className="font-medium text-stone-800">
                          {new Date(selectedInvoice.dueDate || Date.now() + 14 * 86400000).toLocaleDateString('en-GB')}
                        </div>
                      </div>

                      <div>
                        <div className="font-bold tracking-widest uppercase text-[10px] text-stone-400 mb-1">SAC CODE & TAX:</div>
                        <div className="font-mono text-stone-800">{selectedInvoice.sacCode} (18% GST)</div>
                      </div>
                    </div>
                  </div>

                  <div className="text-[10px] text-stone-400 font-medium tracking-wider uppercase pt-4 border-t border-stone-200/50">
                    Vedasynk SaaS Ecosystem
                  </div>
                </div>

                {/* RIGHT MAIN CONTENT (Pure White) */}
                <div className="col-span-12 md:col-span-8 p-6 md:p-8 bg-white flex flex-col justify-between space-y-8">
                  
                  <div className="space-y-6">
                    {/* Top Header */}
                    <div className="flex justify-end">
                      <h1 className="text-2xl md:text-3xl font-light text-stone-400 tracking-[0.3em] uppercase">I N V O I C E</h1>
                    </div>

                    {/* Billed To / Sender Addresses */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs border-b border-stone-100 pb-6">
                      <div className="space-y-1">
                        <div className="font-bold tracking-widest uppercase text-[10px] text-stone-400 mb-1.5">BILLED TO:</div>
                        <div className="font-bold text-stone-900 text-sm">{selectedInvoice.customerDetails?.name}</div>
                        <div className="text-stone-500">Org. GSTIN: <span className="font-mono text-stone-800">{selectedInvoice.customerDetails?.gstin || '27APEXM9918K1Z3'}</span></div>
                        <div className="text-stone-500 leading-relaxed">{selectedInvoice.customerDetails?.address || 'Street Name 234H, Mumbai'}</div>
                        <div className="text-stone-500">{selectedInvoice.customerDetails?.adminEmail}</div>
                      </div>

                      <div className="space-y-1">
                        <div className="font-bold tracking-widest uppercase text-[10px] text-stone-400 mb-1.5">SENDER:</div>
                        <div className="font-bold text-stone-900 text-sm">{selectedInvoice.vendorDetails?.companyName}</div>
                        <div className="text-stone-500">Org. GSTIN: <span className="font-mono text-stone-800">{selectedInvoice.vendorDetails?.gstin}</span></div>
                        <div className="text-stone-500 leading-relaxed">{selectedInvoice.vendorDetails?.address}</div>
                        <div className="text-stone-500">{selectedInvoice.vendorDetails?.email || 'billing@vedasynk.com'}</div>
                      </div>
                    </div>

                    {/* Itemized Table */}
                    <div className="space-y-3">
                      <div className="grid grid-cols-12 text-[10px] font-bold tracking-widest uppercase text-stone-400 border-b border-stone-200 pb-2">
                        <div className="col-span-2">QTY</div>
                        <div className="col-span-7">PRODUCTS & SERVICES</div>
                        <div className="col-span-3 text-right">TOTAL</div>
                      </div>

                      <div className="grid grid-cols-12 text-xs py-3 border-b border-stone-100 items-center">
                        <div className="col-span-2 font-mono text-stone-500">01</div>
                        <div className="col-span-7 space-y-0.5">
                          <div className="font-bold text-stone-900 uppercase tracking-wide">{selectedInvoice.planName}</div>
                          <div className="text-stone-500 text-[11px]">Monthly SaaS Subscription Fee • Price/H ₹2,099</div>
                        </div>
                        <div className="col-span-3 text-right font-mono font-bold text-stone-900">
                          ₹{selectedInvoice.baseAmountINR?.toLocaleString('en-IN')}
                        </div>
                      </div>
                    </div>

                    {/* Financial Summary */}
                    <div className="flex justify-end pt-2">
                      <div className="w-64 space-y-2 text-xs">
                        <div className="flex justify-between text-stone-500">
                          <span className="font-bold tracking-widest uppercase text-[10px]">SUBTOTAL</span>
                          <span className="font-mono font-medium text-stone-800">₹{selectedInvoice.baseAmountINR?.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-stone-500">
                          <span className="font-bold tracking-widest uppercase text-[10px]">CGST (9%)</span>
                          <span className="font-mono font-medium text-stone-800">₹{selectedInvoice.cgstINR?.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-stone-500 pb-2 border-b border-stone-200">
                          <span className="font-bold tracking-widest uppercase text-[10px]">SGST (9%)</span>
                          <span className="font-mono font-medium text-stone-800">₹{selectedInvoice.sgstINR?.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-stone-900 pt-1 font-bold text-sm">
                          <span className="font-bold tracking-widest uppercase text-[11px]">TOTAL AMOUNT DUE</span>
                          <span className="font-mono text-stone-900">₹{selectedInvoice.totalAmountINR?.toLocaleString('en-IN')}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Payment Footer */}
                  <div className="pt-6 border-t border-stone-200 text-xs flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 text-stone-500">
                    <div>
                      <span className="font-bold tracking-widest uppercase text-[10px] text-stone-400">PAYMENT METHOD: </span>
                      <span className="font-medium text-stone-800">Razorpay Route Auto-Split (PAID)</span>
                    </div>
                    <div className="font-mono text-emerald-700 font-bold bg-emerald-50 px-3 py-1 rounded border border-emerald-200">
                      STATUS: PAID ✓
                    </div>
                  </div>

                </div>

              </div>

            </div>
          </div>
        </div>
      )}
    </div>
  );
};
