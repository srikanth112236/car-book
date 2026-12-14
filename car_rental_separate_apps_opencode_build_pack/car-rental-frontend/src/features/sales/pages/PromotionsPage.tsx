import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { useToast } from '@/shared/components/feedback/Toast';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { sanitizeCampaignHtml } from '@/lib/sanitize-html';
import {
  Send,
  Users,
  CheckSquare,
  Sparkles,
  Eye,
  Code,
  Calendar,
  Tag,
  AlertCircle,
  Clock,
  CheckCircle2,
  Mail,
  Phone,
  MessageSquare,
  Flame,
} from 'lucide-react';

export function PromotionsPage() {
  const can = useCan();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { activeBranchId, activeBranchName } = useBranchStore();

  // Campaign Form State
  const [targetType, setTargetType] = useState<'all' | 'specific'>('all');
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);
  const [rosterSearch, setRosterSearch] = useState('');
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [discountCode, setDiscountCode] = useState('');
  const [discountType, setDiscountType] = useState<'percentage' | 'flat'>('percentage');
  const [discountValue, setDiscountValue] = useState<number>(15);
  const [validUntil, setValidUntil] = useState('');
  const [channel, setChannel] = useState<'email' | 'whatsapp'>('email');

  // Rich Text Editor State
  const [htmlContent, setHtmlContent] = useState(
    `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">\n  <h2 style="color: #1e293b; margin-bottom: 8px;">Exclusive Offer for You, {{customer_name}}! 🚗</h2>\n  <p style="color: #475569; line-height: 1.6; font-size: 14px;">We appreciate your continued journey with us. Enjoy a special discount on your next luxury car rental booking!</p>\n  <div style="background: #f8fafc; border: 2px dashed #6366f1; border-radius: 8px; padding: 16px; margin: 20px 0; text-align: center;">\n    <span style="font-size: 13px; color: #64748b; font-weight: bold; text-transform: uppercase;">Use Promo Code:</span>\n    <div style="font-size: 24px; font-weight: 900; color: #4338ca; letter-spacing: 2px; margin-top: 4px;">{{discount_code}}</div>\n    <div style="font-size: 14px; color: #16a34a; font-weight: 700; margin-top: 4px;">Get {{discount_value}} OFF • Valid until {{valid_until}}</div>\n  </div>\n  <div style="text-align: center; margin-top: 24px;">\n    <a href="{{booking_link}}" style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 8px; font-weight: bold; text-decoration: none; display: inline-block;">Book Your Ride Now &rarr;</a>\n  </div>\n  <p style="font-size: 11px; color: #94a3b8; margin-top: 30px; text-align: center;">Terms & conditions apply. Valid across all fleet categories.</p>\n</div>`,
  );
  const [activeTab, setActiveTab] = useState<'editor' | 'preview' | 'code'>('editor');
  const editorRef = useRef<HTMLDivElement>(null);

  // Audience Preview Query
  const { data: audienceData, isLoading: loadingAudience, refetch: refetchAudience } = useQuery({
    queryKey: ['promotions', 'audience', targetType, selectedCustomerIds.length, activeBranchId],
    queryFn: () => {
      const params = new URLSearchParams({
        targetType,
        customerIds: selectedCustomerIds.join(','),
        branchId: activeBranchId !== 'all' ? activeBranchId : 'all',
      });
      return api<{ total: number; customers: any[] }>(`/promotions/preview-audience?${params.toString()}`);
    },
  });

  // Customer List for Specific Selection (branch-scoped like preview/dispatch/history)
  const {
    data: allCustomersData,
    isLoading: loadingRoster,
    isError: rosterError,
    refetch: refetchRoster,
  } = useQuery({
    queryKey: ['promotions', 'all-customers', activeBranchId],
    queryFn: () =>
      api<any>(
        `/customers?limit=150${activeBranchId && activeBranchId !== 'all' ? `&branchId=${activeBranchId}` : ''}`,
      ),
  });

  const customerRoster = Array.isArray(allCustomersData)
    ? allCustomersData
    : allCustomersData?.data || allCustomersData?.items || [];

  const rosterQuery = rosterSearch.trim().toLowerCase();
  const filteredRoster = !rosterQuery
    ? customerRoster
    : customerRoster.filter((c: any) =>
        [c.name, c.email, c.phone, c.city, c.customerNumber]
          .filter(Boolean)
          .some((v: any) => String(v).toLowerCase().includes(rosterQuery)),
      );

  // Campaign History Query
  const { data: historyData, refetch: refetchHistory } = useQuery({
    queryKey: ['promotions', 'history', activeBranchId],
    queryFn: () => api<any[]>(`/promotions/history${activeBranchId && activeBranchId !== 'all' ? `?branchId=${activeBranchId}` : ''}`),
  });

  // Dispatch Mutation
  const dispatchMutation = useMutation({
    mutationFn: (body: any) =>
      api<any>('/promotions/dispatch', {
        method: 'POST',
        body,
      }),
    onSuccess: (res) => {
      toast(res.message || 'Campaign processed successfully!', 'ok');
      refetchHistory();
      if (res.status === 'sent') {
        setTitle('');
        setSubject('');
        setDiscountCode('');
      }
    },
    onError: (err: any) => {
      toast(err?.message || 'Failed to dispatch campaign', 'danger');
    },
  });

  // Last known caret inside the template editor — so inserted merge tags land
  // where the user is editing instead of dangling below the email layout.
  const editorCursor = useRef<{ start: number; end: number } | null>(null);
  const trackEditorCursor = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    editorCursor.current = {
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  };

  const handleInsertVariable = (variable: string) => {
    const cur = editorCursor.current;
    if (cur) {
      setHtmlContent((prev) => {
        const s = Math.min(cur.start, prev.length);
        const e = Math.min(cur.end, prev.length);
        return `${prev.slice(0, s)}${variable}${prev.slice(e)}`;
      });
      const next = cur.start + variable.length;
      editorCursor.current = { start: next, end: next };
    } else {
      // No caret yet (e.g. preview tab open): tuck the tag inside the layout
      // before the final closing tag instead of appending below the email.
      setHtmlContent((prev) => {
        const idx = prev.lastIndexOf('</div>');
        if (idx === -1) return `${prev}${variable}`;
        return `${prev.slice(0, idx)}<p>${variable}</p>${prev.slice(idx)}`;
      });
    }
    toast(`Inserted ${variable}`, 'ok');
  };

  const handleToggleCustomer = (id: string) => {
    setSelectedCustomerIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  const handleDispatch = () => {
    if (!title.trim() || !subject.trim() || !discountCode.trim()) {
      toast('Please fill in campaign title, email subject, and discount code', 'danger');
      return;
    }
    if (!audienceData || audienceData.total === 0) {
      toast('No recipient customers found in the selected target audience', 'danger');
      return;
    }

    dispatchMutation.mutate({
      title,
      subject,
      htmlContent,
      discountCode: discountCode.toUpperCase().trim(),
      discountType,
      discountValue: Number(discountValue) || 0,
      validUntil: validUntil || undefined,
      targetType,
      targetCriteria: {
        customerIds: targetType === 'specific' ? selectedCustomerIds : undefined,
      },
      channel,
      branchId: activeBranchId !== 'all' ? activeBranchId : undefined,
    });
  };

  if (!can('offers.manage')) return <AccessDenied permission="offers.manage" />;

  const resolvedPreviewHtml = sanitizeCampaignHtml(
    htmlContent
      .replace(/{{customer_name}}/gi, 'Jane Doe')
      .replace(/{{discount_code}}/gi, discountCode || 'SAVE15')
      .replace(/{{discount_value}}/gi, discountType === 'flat' ? `₹${discountValue}` : `${discountValue}%`)
      .replace(/{{valid_until}}/gi, validUntil ? new Date(validUntil).toLocaleDateString('en-IN') : '30 Sept 2026')
      .replace(/{{booking_link}}/gi, window.location.origin),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Promotions & Marketing Campaigns"
        description={`Broadcast promotional discounts and rich HTML offers to targeted customers — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-indigo-100 text-indigo-900 border border-indigo-300 font-extrabold text-xs rounded-full flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              Campaign Hub
            </span>
          </div>
        }
      />

      {/* Main Grid: Composer (Left) & Audience Targeting (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 Cols: Offer Details & Rich Template Editor */}
        <div className="lg:col-span-7 space-y-6">
          <Card>
            <CardTitle className="text-base flex items-center gap-2">
              <Tag className="w-4 h-4 text-indigo-600" />
              1. Offer & Discount Parameters
            </CardTitle>
            <CardDescription>Define promotional code, discount rates, and validity schedule.</CardDescription>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Campaign Internal Title *</label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Weekend Monsoon Special 2026"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Email Subject Line *</label>
                <Input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. {{customer_name}}, enjoy 15% off your next trip!"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Promo Coupon Code *</label>
                <Input
                  value={discountCode}
                  onChange={(e) => setDiscountCode(e.target.value.toUpperCase())}
                  placeholder="e.g. MONSOON15"
                  className="font-mono font-bold uppercase tracking-wider"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Discount Type</label>
                  <Select
                    value={discountType}
                    onChange={(val) => setDiscountType(val as any)}
                    options={[
                      { value: 'percentage', label: 'Percentage (%)' },
                      { value: 'flat', label: 'Flat Amount (₹)' },
                    ]}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Value *</label>
                  <Input
                    type="number"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(Number(e.target.value))}
                    min={1}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Offer Expiration Date</label>
                <Input
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Dispatch Channel</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setChannel('email')}
                    className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-xs font-bold transition-all ${
                      channel === 'email'
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" /> Email
                  </button>

                  <button
                    type="button"
                    onClick={() => setChannel('whatsapp')}
                    className={`relative flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-xs font-bold transition-all ${
                      channel === 'whatsapp'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> WhatsApp
                    <span className="text-[9px] bg-amber-500 text-white px-1.5 py-0.2 rounded font-extrabold">HOLD</span>
                  </button>
                </div>
              </div>
            </div>

            {channel === 'whatsapp' && (
              <div className="mt-3 p-3 bg-amber-50 border border-amber-300 rounded-xl flex items-start gap-2.5 text-xs text-amber-900">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <strong>WhatsApp Broadcast Status: On Hold</strong>
                  <p className="mt-0.5 text-[11px] text-amber-800">
                    Per regulatory Meta Cloud API template guidelines, WhatsApp promotional broadcasting is currently kept on hold. Dispatched campaigns will be saved in pending state.
                  </p>
                </div>
              </div>
            )}
          </Card>

          {/* Rich HTML Template Editor */}
          <Card>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  2. Rich HTML Email Template Editor
                </CardTitle>
                <CardDescription>Design responsive emails with dynamic merge tags.</CardDescription>
              </div>

              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setActiveTab('editor')}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                    activeTab === 'editor' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Visual
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('preview')}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                    activeTab === 'preview' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Eye className="w-3 h-3 inline mr-1" /> Live Preview
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('code')}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                    activeTab === 'code' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Code className="w-3 h-3 inline mr-1" /> HTML
                </button>
              </div>
            </div>

            {/* Merge Tag Chips */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500 mr-1">Insert Tag:</span>
              {[
                { tag: '{{customer_name}}', label: 'Customer Name' },
                { tag: '{{discount_code}}', label: 'Promo Code' },
                { tag: '{{discount_value}}', label: 'Discount Value' },
                { tag: '{{valid_until}}', label: 'Valid Until' },
                { tag: '{{booking_link}}', label: 'Booking URL' },
              ].map((m) => (
                <button
                  key={m.tag}
                  type="button"
                  onClick={() => handleInsertVariable(m.tag)}
                  className="px-2 py-0.5 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-300 hover:border-indigo-300 rounded text-[11px] font-mono text-slate-700 transition-colors"
                >
                  + {m.label}
                </button>
              ))}
            </div>

            {/* Editor Workspace */}
            <div className="mt-4">
              {activeTab === 'editor' && (
                <div className="space-y-2">
                  <textarea
                    value={htmlContent}
                    onChange={(e) => setHtmlContent(e.target.value)}
                    onSelect={trackEditorCursor}
                    onClick={trackEditorCursor}
                    onKeyUp={trackEditorCursor}
                    rows={12}
                    className="w-full font-mono text-xs p-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-slate-950 text-slate-200"
                    placeholder="Enter HTML template markup here..."
                  />
                  <p className="text-[11px] text-slate-500">
                    Tip: Switch to <strong>Live Preview</strong> above to see how your email renders to customers.
                  </p>
                </div>
              )}

              {activeTab === 'preview' && (
                <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 min-h-[280px]">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2 flex items-center justify-between">
                    <span>Live Customer Email Simulation</span>
                    <span className="text-indigo-600">Jane Doe (Sample)</span>
                  </div>
                  <div
                    dangerouslySetInnerHTML={{ __html: resolvedPreviewHtml }}
                    className="bg-white p-4 rounded-xl shadow-xs border border-slate-200"
                  />
                </div>
              )}

              {activeTab === 'code' && (
                <textarea
                  value={htmlContent}
                  onChange={(e) => setHtmlContent(e.target.value)}
                  onSelect={trackEditorCursor}
                  onClick={trackEditorCursor}
                  onKeyUp={trackEditorCursor}
                  rows={14}
                  className="w-full font-mono text-xs p-3 border border-slate-300 rounded-xl bg-slate-900 text-emerald-400"
                />
              )}
            </div>

            <div className="mt-5 pt-4 border-t border-slate-200 flex justify-end">
              <Button
                onClick={handleDispatch}
                disabled={dispatchMutation.isPending || !audienceData || audienceData.total === 0}
                className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-extrabold px-6 shadow-md flex items-center gap-2"
              >
                <Send className="w-4 h-4" />
                {dispatchMutation.isPending
                  ? 'Dispatching...'
                  : `Launch Campaign (${audienceData?.total || 0} Recipients)`}
              </Button>
            </div>
          </Card>
        </div>

        {/* Right 5 Cols: Audience Segmentation Engine */}
        <div className="lg:col-span-5 space-y-6">
          <Card>
            <CardTitle className="text-base flex items-center gap-2">
              <Users className="w-4 h-4 text-indigo-600" />
              3. Target Audience Segmentation
            </CardTitle>
            <CardDescription>Filter customers from your live database.</CardDescription>

            <div className="space-y-3 mt-4">
              {/* Mode 1: All Customers */}
              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                  targetType === 'all'
                    ? 'border-indigo-600 bg-indigo-50/50 shadow-xs'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="targetType"
                  checked={targetType === 'all'}
                  onChange={() => setTargetType('all')}
                  className="mt-1 text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <div className="font-bold text-xs text-slate-950 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-600" />
                    All Registered Customers
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Broadcast to every active customer on file across your company.
                  </p>
                </div>
              </label>

              {/* Mode 2: Specific Selected Customers */}
              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                  targetType === 'specific'
                    ? 'border-indigo-600 bg-indigo-50/50 shadow-xs'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="targetType"
                  checked={targetType === 'specific'}
                  onChange={() => setTargetType('specific')}
                  className="mt-1 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="flex-1">
                  <div className="font-bold text-xs text-slate-950 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
                      Specific Customers (Handpicked)
                    </span>
                    <span className="text-[11px] bg-slate-200 px-2 py-0.5 rounded-full font-bold">
                      {selectedCustomerIds.length} Selected
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Select individual VIP or target customers manually.
                  </p>

                  {targetType === 'specific' && (
                    <>
                      <div className="mt-3">
                        <Input
                          value={rosterSearch}
                          onChange={(e) => setRosterSearch(e.target.value)}
                          placeholder="Search name, phone, email, city…"
                        />
                      </div>
                      {rosterQuery && !loadingRoster && !rosterError && customerRoster.length > 0 && (
                        <p className="text-[11px] text-slate-500 mt-1.5">
                          Showing <strong>{filteredRoster.length}</strong> of{' '}
                          <strong>{customerRoster.length}</strong> customers
                        </p>
                      )}
                      <div className="mt-2 max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white p-1">
                      {loadingRoster ? (
                        <div className="p-4 text-center text-xs text-slate-400 animate-pulse">
                          Loading customers…
                        </div>
                      ) : rosterError ? (
                        <div className="p-4 text-center text-xs">
                          <p className="font-bold text-rose-600">Could not load customers</p>
                          <p className="text-slate-500 mt-0.5">
                            Your role may be missing the customers.view permission.
                          </p>
                          <button
                            type="button"
                            onClick={() => refetchRoster()}
                            className="mt-2 text-indigo-600 hover:underline font-bold"
                          >
                            Retry
                          </button>
                        </div>
                      ) : customerRoster.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-400">
                          No customers found
                          {activeBranchId !== 'all' ? ` for ${activeBranchName}` : ' in your company'}
                          . Add customers in CRM first.
                        </div>
                      ) : filteredRoster.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-400">
                          No customers match “{rosterSearch.trim()}”. Clear the search to see all.
                        </div>
                      ) : (
                        filteredRoster.map((c: any) => (
                          <div
                            key={c._id}
                            onClick={() => handleToggleCustomer(c._id)}
                            className="flex items-center justify-between p-2 hover:bg-slate-50 cursor-pointer rounded text-xs"
                          >
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={selectedCustomerIds.includes(c._id)}
                                onChange={() => {}}
                                className="rounded text-indigo-600"
                              />
                              <div>
                                <div className="font-bold text-slate-900">{c.name}</div>
                                <div className="text-[10px] text-slate-500">{c.email || c.phone}</div>
                              </div>
                            </div>
                            <span className="text-[10px] text-slate-400 font-mono">{c.city || 'Station'}</span>
                          </div>
                        ))
                      )}
                      </div>
                    </>
                  )}
                </div>
              </label>

            </div>

            {/* Realtime Audience Counter */}
            <div className="mt-5 p-4 bg-slate-900 rounded-2xl text-white">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Audience Reach</span>
                  <div className="text-2xl font-black text-white mt-0.5 flex items-center gap-2">
                    {loadingAudience ? (
                      <span className="text-sm text-slate-400 animate-pulse">Calculating...</span>
                    ) : (
                      <>
                        <span>{audienceData?.total || 0}</span>
                        <span className="text-xs font-normal text-slate-300">Customers Matched</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center text-indigo-300">
                  <Users className="w-5 h-5" />
                </div>
              </div>
            </div>
          </Card>

          {/* Past Dispatched Campaigns Roster */}
          <Card>
            <CardTitle className="text-sm flex items-center justify-between">
              <span>Recent Campaign History</span>
              <button
                type="button"
                onClick={() => refetchHistory()}
                className="text-xs text-indigo-600 hover:underline font-bold"
              >
                Refresh
              </button>
            </CardTitle>

            <div className="mt-3 space-y-2.5 max-h-72 overflow-y-auto">
              {(!historyData || historyData.length === 0) ? (
                <div className="text-center py-6 text-xs text-slate-400">
                  No promotional campaigns launched yet.
                </div>
              ) : (
                historyData.map((cmp: any) => (
                  <div key={cmp._id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
                    <div className="flex items-center justify-between font-bold text-slate-900">
                      <span>{cmp.title}</span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full uppercase font-black ${
                          cmp.status === 'sent'
                            ? 'bg-emerald-100 text-emerald-800'
                            : cmp.status === 'on_hold'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {cmp.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-3">
                      <span>Coupon: <strong>{cmp.discountCode}</strong></span>
                      <span>•</span>
                      <span>{cmp.recipientCount} Recipients</span>
                      <span>•</span>
                      <span>{cmp.channel}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
