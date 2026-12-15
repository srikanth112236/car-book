import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { useToast } from '@/shared/components/feedback/Toast';
import { FleetNote, FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { bookingTemplateLabel, humanWords, meterLabel } from '@/features/fleet/fleet-copy';

const LIST_HELP = {
  title: 'Asset classes — what they are',
  intro:
    'An asset class is a group of similar things you rent out: cars, bikes, trucks, buses, cranes and so on. Each class decides which papers are required, who is allowed to operate it, and how bookings are priced.',
  sections: [
    {
      heading: 'Why use classes',
      body: 'A truck needs different papers and a different driver licence from a scooter. Classes keep those rules tidy so staff cannot book the wrong vehicle with the wrong paperwork.',
    },
    {
      heading: 'What you can change',
      body: 'The classes that come with your workspace are ready to use. Categories and features let you go one level deeper and group vehicles the way your customers talk about them.',
    },
    {
      heading: 'Where the rules apply',
      body: 'Required papers appear on every vehicle in the class. Operator rules are checked when you assign a driver. The booking style decides how a trip is charged.',
    },
  ],
};

const FIELD_TYPES: Record<string, string> = {
  string: 'Text',
  number: 'Number',
  integer: 'Whole number',
  boolean: 'Yes / no',
  date: 'Date',
  select: 'Choose one',
  enum: 'Choose one',
  array: 'List',
  object: 'Details',
};

const DOC_WORDS: Record<string, string> = {
  rc: 'Registration certificate',
  registration: 'Registration certificate',
  insurance: 'Insurance',
  fitness: 'Fitness certificate',
  permit: 'Permit',
  puc: 'Pollution certificate',
  pollution: 'Pollution certificate',
  tax: 'Road tax',
  road_tax: 'Road tax',
  invoice: 'Purchase invoice',
};

const QUALIFICATION_WORDS: Record<string, string> = {
  lmvc: 'Light motor vehicle licence',
  hmv: 'Heavy motor vehicle licence',
  hpmv: 'Heavy passenger licence',
  'hazardous-goods': 'Hazardous goods training',
  first_aid: 'First aid certificate',
  police_verification: 'Police verification',
};

const assetDocLabel = (value: string) => DOC_WORDS[String(value).toLowerCase()] ?? humanWords(value);
const qualificationLabel = (value: string) => QUALIFICATION_WORDS[String(value).toLowerCase()] ?? humanWords(value);

function fieldRule(field: any) {
  if (Array.isArray(field?.enum) && field.enum.length) return `Choose from: ${field.enum.map(humanWords).join(', ')}`;
  const rules: string[] = [];
  if (field?.minimum !== undefined) rules.push(`at least ${field.minimum}`);
  if (field?.maximum !== undefined) rules.push(`no more than ${field.maximum}`);
  if (field?.maxLength) rules.push(`up to ${field.maxLength} characters`);
  if (field?.pattern) rules.push('must follow the required format');
  return rules.length ? rules.join(', ') : 'Any value';
}

export function AssetClassesPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['asset-classes'],
    queryFn: () => api<any[]>('/asset-classes'),
  });
  const { data: readiness } = useQuery({
    queryKey: ['asset-class-readiness'],
    queryFn: () => api<any>('/asset-classes/readiness'),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} />;
  const readyMap = new Map<string, any>((readiness?.classes ?? []).map((row: any) => [row.code, row]));

  return (
    <div className="space-y-5">
      <FleetPageHeader
        title="Asset classes"
        description="Groups of similar vehicles with the same paperwork and driver rules."
        help={LIST_HELP}
      />
      <FleetNote>
        New here? Most businesses only need the classes already provided. Use Categories to add your own grouping such as
        “Premium SUV” or “Tempo Traveller”.
      </FleetNote>

      <Card className="p-5">
        <CardTitle>Make the fleet fit your business</CardTitle>
        <p className="mt-1 text-sm text-ink-soft">
          These are yours to edit. Set them up once and every new vehicle picks them up.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ['Vehicle categories', '/admin/categories', 'Group vehicles the way customers ask for them.'],
            ['Vehicle features', '/admin/features', 'AC, GPS, child seats and any other extras.'],
            ['Rate cards', '/admin/rate-cards', 'Your prices for each vehicle type and branch.'],
            ['Project sites', '/admin/project-sites', 'Places equipment is sent to, with a contact.'],
          ].map(([label, to, body]) => (
            <Link key={to} to={to} className="rounded-lg border border-line p-3 transition hover:border-brand-500">
              <div className="text-sm font-bold text-ink">{label}</div>
              <div className="mt-0.5 text-xs text-ink-soft">{body}</div>
              <span className="mt-2 inline-block text-xs font-bold text-brand-700">Open →</span>
            </Link>
          ))}
        </div>
      </Card>
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Setup readiness</CardTitle>
            <p className="mt-1 text-sm text-ink-soft">
              A class is ready when it has a compliance rule, inspection checklist, rate card and driver rule.
            </p>
          </div>
          <div className="flex gap-4 text-center text-sm">
            <div><div className="text-xl font-black text-emerald-700">{readiness?.ready ?? 0}</div><div className="text-[10px] uppercase text-ink-mute">Ready</div></div>
            <div><div className="text-xl font-black text-amber-700">{readiness?.configured ?? 0}</div><div className="text-[10px] uppercase text-ink-mute">Configured</div></div>
            <div><div className="text-xl font-black text-ink">{readiness?.total ?? 0}</div><div className="text-[10px] uppercase text-ink-mute">Classes</div></div>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {(data ?? []).map((assetClass) => (
          <Link key={assetClass.code} to={`/admin/asset-classes/${encodeURIComponent(assetClass.code)}`} className="block">
            <Card className="h-full p-5 transition hover:border-brand-500">
              <div className="flex items-start justify-between gap-2">
                <CardTitle>{assetClass.label}</CardTitle>
                <div className="flex flex-col items-end gap-1">
                  <Badge tone="info">{meterLabel(assetClass.meterType)}</Badge>
                  <Badge tone={readyMap.get(assetClass.code)?.ready ? 'ok' : 'warn'}>
                    {readyMap.get(assetClass.code)?.ready ? 'Ready' : `${readyMap.get(assetClass.code)?.score ?? 0}% set up`}
                  </Badge>
                </div>
              </div>
              <div className="mt-3 space-y-1 text-sm text-ink-soft">
                <div>{Object.keys(assetClass.attrSchema?.properties || {}).length} detail fields on each vehicle</div>
                <div>{assetClass.requiredCompliance?.length || 0} papers required before it can run</div>
                <div>Booked {bookingTemplateLabel(assetClass.bookingTemplate).toLowerCase()}</div>
              </div>
              <span className="mt-3 inline-block text-sm font-bold text-brand-700">View rules →</span>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}

const DETAIL_HELP = {
  title: 'What this class requires',
  intro:
    'These rules apply to every vehicle in this class. They keep your fleet legal and make sure the right driver is sent with the right vehicle.',
  sections: [
    {
      heading: 'Detail fields',
      body: 'Extra information collected for each vehicle, such as tonnage for a truck or battery size for an electric scooter.',
    },
    {
      heading: 'Required papers',
      body: 'A vehicle cannot be dispatched until these papers are on file. The list is checked automatically before a booking is confirmed.',
    },
    {
      heading: 'Operator qualification',
      body: 'Drivers must hold these licences or certificates before they can be assigned to this class.',
    },
  ],
};

export function AssetClassDetailPage() {
  const { code = '' } = useParams<{ code: string }>();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data: assetClass, isLoading, error } = useQuery({
    queryKey: ['asset-class', code],
    queryFn: () => api<any>(`/asset-classes/${encodeURIComponent(code)}`),
    enabled: Boolean(code),
  });
  const { data: vehicles } = useQuery({
    queryKey: ['asset-class-vehicles', code],
    queryFn: () => api<any>(`/vehicles?assetClass=${encodeURIComponent(code)}&limit=100`),
    enabled: Boolean(code),
  });
  const { data: readiness } = useQuery({
    queryKey: ['asset-class-readiness', code],
    queryFn: () => api<any>(`/asset-classes/${encodeURIComponent(code)}/readiness`),
    enabled: Boolean(code),
  });
  const seed = useMutation({
    mutationFn: () => api<any>(`/asset-classes/${encodeURIComponent(code)}/seed`, { method: 'POST' }),
    onSuccess: (result: any) => {
      toast(
        result.seeded?.length
          ? `Added ${result.seeded.join(', ').replace(/_/g, ' ')}${result.requiresRateCard ? '; add a rate card next' : ''}.`
          : 'This class already has its starter rules.',
        'ok',
      );
      void queryClient.invalidateQueries({ queryKey: ['asset-class-readiness'] });
      void queryClient.invalidateQueries({ queryKey: ['asset-class-readiness', code] });
    },
    onError: (err: any) => toast(err?.message || 'Could not seed this class', 'danger'),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error || !assetClass) return <ErrorState error={error || new Error('We could not find this asset class.')} />;
  const fields = Object.entries<any>(assetClass.attrSchema?.properties || {});
  const required = new Set<string>(assetClass.attrSchema?.required || []);
  const list = Array.isArray(vehicles) ? vehicles : vehicles?.data || [];

  return (
    <div className="space-y-5">
      <Link to="/admin/asset-classes" className="text-sm font-bold text-brand-700">← Back to asset classes</Link>
      <FleetPageHeader
        title={assetClass.label}
        description={`Measured by ${meterLabel(assetClass.meterType).toLowerCase()} · booked ${bookingTemplateLabel(assetClass.bookingTemplate).toLowerCase()}`}
        help={DETAIL_HELP}
      />
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Setup readiness</CardTitle>
            <p className="mt-1 text-sm text-ink-soft">
              {readiness
                ? `${readiness.score}% set up · ${readiness.vehicles} vehicle(s) · ${readiness.documentCoverage}% document coverage`
                : 'Checking this class…'}
            </p>
          </div>
          <Button loading={seed.isPending} onClick={() => seed.mutate()}>Seed compliance, checklist & driver rule</Button>
        </div>
        {readiness && (
          <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-5">
            {[
              ['Compliance rule', readiness.checks?.complianceTemplate],
              ['Inspection checklist', readiness.checks?.inspectionTemplate],
              ['Rate card', readiness.checks?.rateCard],
              ['Driver rule', readiness.checks?.driverRule],
              ['Vehicle documents', readiness.checks?.documents],
            ].map(([label, ok]) => (
              <div key={String(label)} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                <span>{label}</span>
                <Badge tone={ok ? 'ok' : 'warn'}>{ok ? 'Ready' : 'Missing'}</Badge>
              </div>
            ))}
          </div>
        )}
        {readiness && !readiness.ready && (
          <p className="mt-3 text-xs text-ink-mute">
            Missing: {(readiness.missing || []).map((item: string) => humanWords(item)).join(', ')}
          </p>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-5">
          <CardTitle>Detail fields collected for each vehicle</CardTitle>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
                <tr>
                  <th className="py-2">Field</th>
                  <th className="py-2">Answer type</th>
                  <th className="py-2">Allowed values</th>
                  <th className="py-2">Needed?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {fields.map(([key, field]) => (
                  <tr key={key}>
                    <td className="py-2 font-semibold text-ink">{field.label || humanWords(key)}</td>
                    <td className="py-2 text-ink-soft">{FIELD_TYPES[field.type] ?? humanWords(field.type)}</td>
                    <td className="py-2 text-ink-soft">{fieldRule(field)}</td>
                    <td className="py-2">
                      {required.has(key) ? <Badge tone="warn">Required</Badge> : <span className="text-ink-mute">Optional</span>}
                    </td>
                  </tr>
                ))}
                {fields.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-ink-mute">
                      No extra details are collected for this class.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="space-y-3 p-5 text-sm">
          <CardTitle>Rules for this class</CardTitle>
          <div>
            <span className="text-ink-mute">Papers required:</span>
            <div className="mt-1 flex flex-wrap gap-1">
              {(assetClass.requiredCompliance || []).length
                ? (assetClass.requiredCompliance || []).map((doc: string) => (
                    <Badge key={doc} tone="neutral">{assetDocLabel(doc)}</Badge>
                  ))
                : <span className="text-ink-mute">No papers required.</span>}
            </div>
          </div>
          <div>
            <span className="text-ink-mute">Driver must hold:</span>
            <div className="mt-1 flex flex-wrap gap-1">
              {(assetClass.operatorQualification || []).length
                ? (assetClass.operatorQualification || []).map((qual: string) => (
                    <Badge key={qual} tone="info">{qualificationLabel(qual)}</Badge>
                  ))
                : <span className="text-ink-mute">Any licenced driver.</span>}
            </div>
          </div>
          <div><span className="text-ink-mute">Charged by:</span> {(assetClass.defaultRateUnits || []).map(humanWords).join(', ') || '—'}</div>
          <div><span className="text-ink-mute">How it is booked:</span> {bookingTemplateLabel(assetClass.bookingTemplate)}</div>
          <div className="border-t border-line pt-3">
            <span className="text-ink-mute">Vehicles in this class:</span> <strong className="text-ink">{list.length}</strong>
            <div className="mt-2 space-y-1">
              {list.slice(0, 8).map((vehicle: any) => (
                <Link
                  key={vehicle._id}
                  to={`/admin/vehicles/${vehicle._id}`}
                  className="flex justify-between rounded border border-line px-2 py-1.5 hover:border-brand-500"
                >
                  <span className="font-semibold text-ink">{vehicle.registrationNumber}</span>
                  <span className="text-ink-soft">{[vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Vehicle'}</span>
                </Link>
              ))}
              {list.length === 0 && <div className="text-ink-mute">No vehicles in this class yet.</div>}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
