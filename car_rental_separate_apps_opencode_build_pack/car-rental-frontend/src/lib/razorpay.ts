declare global {
  interface Window {
    Razorpay?: any;
  }
}

export interface RazorpayPaymentSuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export async function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export async function triggerRazorpayCheckout(options: {
  key: string;
  orderId: string;
  amount: number; // in INR
  name?: string;
  description?: string;
  prefillEmail?: string;
  prefillName?: string;
  prefillContact?: string;
}): Promise<RazorpayPaymentSuccessResponse> {
  // Check if running with dummy / simulated development Razorpay key
  const isSimulatedKey =
    !options.key ||
    options.key === 'rzp_test_dev_key_123' ||
    options.key.includes('dev_key') ||
    options.key.includes('sim');

  if (isSimulatedKey) {
    return showSimulatedRazorpayModal(options);
  }

  const loaded = await loadRazorpayScript();
  if (!loaded || !window.Razorpay) {
    // Phase 3: no silent simulated fallback in production — only an explicit
    // VITE_ALLOW_SIM=true dev flag may show the test modal.
    if (import.meta.env.VITE_ALLOW_SIM === 'true' && import.meta.env.DEV) {
      return showSimulatedRazorpayModal(options);
    }
    throw new Error('Razorpay SDK failed to load. Check your connection and retry — test payments are disabled in this build.');
  }

  return new Promise((resolve, reject) => {
    const rzpOptions = {
      key: options.key,
      amount: Math.round(options.amount * 100), // amount in paise
      currency: 'INR',
      name: options.name || 'WheelHouse Ops — Enterprise SaaS',
      description: options.description || 'Subscription & Activation Fee',
      order_id: options.orderId,
      prefill: {
        name: options.prefillName || '',
        email: options.prefillEmail || '',
        contact: options.prefillContact || '',
      },
      theme: {
        color: '#4f46e5',
      },
      handler: function (response: RazorpayPaymentSuccessResponse) {
        resolve(response);
      },
      modal: {
        ondismiss: function () {
          reject(new Error('Razorpay checkout modal closed without completing payment.'));
        },
      },
    };

    try {
      const rzp = new window.Razorpay(rzpOptions);
      rzp.on('payment.failed', function (resp: any) {
        console.warn('Razorpay live checkout payment failed:', resp);
        reject(new Error(resp?.error?.description || 'Razorpay payment failed.'));
      });
      rzp.open();
    } catch (err: any) {
      if (import.meta.env.VITE_ALLOW_SIM === 'true' && import.meta.env.DEV) {
        showSimulatedRazorpayModal(options).then(resolve).catch(reject);
        return;
      }
      reject(err instanceof Error ? err : new Error('Failed to open Razorpay checkout.'));
    }
  });
}

/**
 * Dev-only simulated Razorpay modal (VITE_ALLOW_SIM=true + DEV only).
 * Phase 3: built with textContent/createElement — never innerHTML — so
 * merchant/payer strings cannot inject markup. The "Simulate Success" action
 * exists ONLY behind the dev flag and is never shipped to production builds.
 */
function showSimulatedRazorpayModal(options: {
  orderId: string;
  amount: number;
  name?: string;
  description?: string;
  prefillEmail?: string;
  prefillName?: string;
}): Promise<RazorpayPaymentSuccessResponse> {
  return new Promise((resolve, reject) => {
    // Hard gate: test modal renders ONLY with the explicit dev flag.
    if (import.meta.env.VITE_ALLOW_SIM !== 'true' || !import.meta.env.DEV) {
      reject(new Error('Simulated payments are disabled in this build (VITE_ALLOW_SIM).'));
      return;
    }

    const merchantName = options.name || 'WheelHouse Ops — Enterprise SaaS';
    const orderDesc = options.description || '7-Day Trial Activation Fee';
    const amountINR = options.amount;
    const userEmail = options.prefillEmail || 'admin@company.com';
    const userName = options.prefillName || 'Tenant Admin';

    const el = (
      tag: string,
      className: string,
      text?: string,
    ): HTMLElement => {
      const n = document.createElement(tag);
      n.className = className;
      if (text !== undefined) n.textContent = text;
      return n;
    };

    const modalContainer = el('div', 'fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4');
    modalContainer.id = 'razorpay-simulated-modal';

    const card = el('div', 'relative w-full max-w-md bg-slate-900 border border-indigo-500/30 rounded-3xl shadow-2xl overflow-hidden text-slate-100');

    const header = el('div', 'bg-slate-950 p-5 border-b border-indigo-500/20 flex items-center justify-between');
    const titleWrap = el('div', 'flex items-center gap-3');
    const badge = el('div', 'w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center font-black text-white text-lg', 'R');
    const titleCol = el('div', '');
    const titleRow = el('div', 'flex items-center gap-2');
    titleRow.appendChild(el('span', 'font-extrabold text-base text-white', 'Razorpay'));
    titleRow.appendChild(el('span', 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-black uppercase px-2 py-0.5 rounded-full', 'Test Gateway'));
    titleCol.appendChild(titleRow);
    titleCol.appendChild(el('p', 'text-[11px] text-slate-400', 'DEV-ONLY simulated payment — no real money moves'));
    titleWrap.appendChild(badge);
    titleWrap.appendChild(titleCol);
    const closeBtn = el('button', 'text-slate-400 hover:text-white text-lg font-bold p-1.5 rounded-xl', 'X');
    header.appendChild(titleWrap);
    header.appendChild(closeBtn);

    const body = el('div', 'p-6 space-y-4');
    const orderBox = el('div', 'bg-slate-950/80 p-4 rounded-2xl border border-slate-800 space-y-2');
    orderBox.appendChild(el('h3', 'text-sm font-bold text-slate-100', merchantName));
    orderBox.appendChild(el('p', 'text-xs text-slate-400', orderDesc));
    const amountRow = el('div', 'flex justify-between items-center pt-1');
    amountRow.appendChild(el('span', 'text-2xl font-black text-emerald-400', `Rs.${Number(amountINR).toLocaleString('en-IN')}`));
    amountRow.appendChild(el('span', 'text-[10px] text-slate-500 font-mono', `Order: ${String(options.orderId).substring(0, 14)}...`));
    orderBox.appendChild(amountRow);

    const payerBox = el('div', 'bg-slate-950/40 p-3 rounded-xl border border-slate-800/60 text-xs space-y-1');
    const emailRow = el('div', 'flex justify-between');
    emailRow.appendChild(el('span', 'text-slate-500', 'Contact Email:'));
    emailRow.appendChild(el('span', 'font-mono text-slate-200', userEmail));
    const nameRow = el('div', 'flex justify-between');
    nameRow.appendChild(el('span', 'text-slate-500', 'Payer Name:'));
    nameRow.appendChild(el('span', 'font-semibold text-slate-200', userName));
    payerBox.appendChild(emailRow);
    payerBox.appendChild(nameRow);

    const notice = el('div', 'bg-emerald-950/40 border border-emerald-800/60 p-3 rounded-xl text-[11px] text-emerald-300', 'DEV Test mode (VITE_ALLOW_SIM=true). No real money will be charged.');

    const actions = el('div', 'space-y-2 pt-2');
    const payBtn = el('button', 'w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black py-3 rounded-xl shadow-lg transition text-sm', 'Simulate Success');
    const cancelBtn = el('button', 'w-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 font-semibold py-2 rounded-xl text-xs transition', 'Cancel Payment');
    actions.appendChild(payBtn);
    actions.appendChild(cancelBtn);

    body.appendChild(orderBox);
    body.appendChild(payerBox);
    body.appendChild(notice);
    body.appendChild(actions);
    card.appendChild(header);
    card.appendChild(body);
    modalContainer.appendChild(card);
    document.body.appendChild(modalContainer);

    const cleanup = () => {
      const node = document.getElementById('razorpay-simulated-modal');
      if (node) node.remove();
    };

    (closeBtn as HTMLButtonElement).onclick = () => {
      cleanup();
      reject(new Error('Razorpay checkout modal closed without completing payment.'));
    };
    (cancelBtn as HTMLButtonElement).onclick = () => {
      cleanup();
      reject(new Error('Payment cancelled by user.'));
    };
    (payBtn as HTMLButtonElement).onclick = () => {
      cleanup();
      resolve({
        razorpay_payment_id: `pay_sim_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        razorpay_order_id: options.orderId,
        razorpay_signature: `sig_sim_${Date.now()}`,
      });
    };
  });
}
