import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

type PlatformOffer = {
  _id?: string;
  code: string;
  title: string;
  description?: string;
  discountPercent?: number;
  validTill?: string;
};

export function PlatformOffersPage() {
  const toast = useToast();
  const [offers, setOffers] = useState<PlatformOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const rows = await api<PlatformOffer[]>('/platform-offers');
      setOffers(Array.isArray(rows) ? rows : []);
    } catch (err: any) {
      setFailed(true);
      toast(err?.message || 'We could not load the offers right now.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast(`Code ${code} copied. Use it in subscription billing.`, 'ok');
    } catch {
      toast(`Your code is ${code}`, 'info');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <PageHeader
        title="Platform offers"
        description="Special offers from the platform that you can use on your subscription. Codes work in subscription billing."
        actions={
          <Button variant="secondary" loading={loading} onClick={() => void load()}>
            Refresh
          </Button>
        }
      />

      {loading ? (
        <Card><p className="text-sm text-ink-soft">Loading offers…</p></Card>
      ) : failed ? (
        <Card>
          <p className="text-sm text-ink-soft">We could not load offers right now.</p>
          <Button variant="secondary" className="mt-3" onClick={() => void load()}>Try again</Button>
        </Card>
      ) : offers.length === 0 ? (
        <Card>
          <p className="text-sm text-ink-soft">There are no active offers at the moment. Check back later.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {offers.map((offer) => (
            <Card key={offer._id || offer.code} className="flex flex-col justify-between gap-4 p-5">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="text-base font-bold text-ink">{offer.title}</h2>
                  {Number(offer.discountPercent) > 0 && (
                    <Badge tone="ok">{offer.discountPercent}% off</Badge>
                  )}
                </div>
                {offer.description && <p className="mt-2 text-sm text-ink-soft">{offer.description}</p>}
                {offer.validTill && (
                  <p className="mt-2 text-xs text-ink-mute">
                    Valid until {new Date(offer.validTill).toLocaleDateString()}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Offer code</div>
                  <div className="font-mono text-base font-bold text-brand-700">{offer.code}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => void copyCode(offer.code)}>
                    Copy code
                  </Button>
                  <Button size="sm" onClick={() => window.location.assign('/admin/saas-billing')}>
                    Use in billing
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
